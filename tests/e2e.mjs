#!/usr/bin/env node
/**
 * End-to-end smoke tests for the Grimoire Route Checker UI.
 *
 * Self-contained: starts the tiny static server, launches a headless Chromium
 * via CDP (Node 22 built-in WebSocket; no Playwright dependency), drives the
 * real DOM, and checks results, problems, examples, route building, responsive
 * layout and console cleanliness.
 *
 *   npm run test:e2e
 *
 * Requires a Chromium/Chrome binary. The script looks at CHROME_PATH, the
 * Playwright browser cache, and standard Chrome/Chromium locations.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SERVE_SCRIPT = path.join(ROOT, 'scripts', 'serve.mjs');

const results = [];
let failed = 0;

async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`✓ ${name}`);
  } catch (error) {
    failed += 1;
    results.push({ name, ok: false, error });
    console.error(`✗ ${name}`);
    console.error(`  ${error?.stack ?? error}`);
  }
}

// ---------------------------------------------------------------------------
// Process / port / Chrome helpers
// ---------------------------------------------------------------------------

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForUrl(url, timeoutMs = 15000) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok || r.status === 404) return r;
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastErr}`);
}

function findChrome() {
  const candidates = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);

  const cache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(cache)) {
    for (const dir of fs.readdirSync(cache)) {
      if (dir.startsWith('chromium_headless_shell-')) {
        candidates.push(
          path.join(cache, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
          path.join(cache, dir, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
          path.join(cache, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        );
      }
      if (dir.startsWith('chromium-')) {
        candidates.push(
          path.join(cache, dir, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
          path.join(cache, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
          path.join(cache, dir, 'chrome-linux', 'chrome'),
        );
      }
    }
  }

  candidates.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  );

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // ignore
    }
  }
  throw new Error(
    'No Chrome/Chromium binary found. Set CHROME_PATH to run the E2E suite (e.g. CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome").',
  );
}

function killProcess(child) {
  if (!child || child.exitCode !== null) return;
  try {
    child.kill('SIGKILL');
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Minimal CDP client
// ---------------------------------------------------------------------------

class CdpPage {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ws = null;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = (e) => reject(new Error(`WebSocket error: ${e?.message ?? 'unknown'}`));
    });
    this.ws.onmessage = (msg) => {
      const data = JSON.parse(msg.data);
      if (data.id && this.pending.has(data.id)) {
        const resolve = this.pending.get(data.id);
        this.pending.delete(data.id);
        resolve(data);
      } else if (data.method) {
        this.events.push(data);
      }
    };
    await this.send('Runtime.enable');
    await this.send('Page.enable');
    await this.send('Log.enable');
  }

  send(method, params = {}) {
    return new Promise((resolve) => {
      const id = ++this.id;
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    const result = response.result;
    if (result?.exceptionDetails) {
      throw new Error(
        `Page evaluation failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`,
      );
    }
    return result?.result?.value;
  }

  async click(selector) {
    // Use a real DOM click via JS; the app's delegated click handler runs.
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)}); el.click(); return true; })()`);
  }

  async waitFor(expression, timeoutMs = 5000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await this.eval(expression)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for page condition: ${expression}`);
  }
}

// ---------------------------------------------------------------------------
// Test harness
// ---------------------------------------------------------------------------

let server = null;
let chrome = null;
let page = null;
let appUrl = '';
let cdpPort = 0;
let chromeProfileDir = '';
const consoleProblems = [];

const HELPERS_SOURCE = `(() => {
    window.__t = {
      setValue(sel, value) {
        const el = document.querySelector(sel);
        if (!el) throw new Error('Missing ' + sel);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.value;
      },
      setSelect(sel, value) {
        const el = document.querySelector(sel);
        if (!el) throw new Error('Missing ' + sel);
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.value;
      },
      setCheckbox(sel, checked) {
        const el = document.querySelector(sel);
        if (!el) throw new Error('Missing ' + sel);
        el.checked = checked;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.checked;
      },
      click(sel) {
        const el = document.querySelector(sel);
        if (!el) throw new Error('Missing ' + sel);
        el.click();
        return true;
      },
      selectCell(index) {
        const cells = [...document.querySelectorAll('.route-cell')];
        const cell = cells[index];
        if (!cell) throw new Error('Missing route cell ' + index);
        cell.click();
        return true;
      },
      openAdd() {
        if (!document.querySelector('#route-add-popover')) {
          const button = document.querySelector('#route-toolbar-add');
          if (!button) throw new Error('Toolbar is not open');
          button.click();
        }
        return true;
      },
      addActionAt(type, rowIndex) {
        this.selectCell(rowIndex);
        this.openAdd();
        const bubble = document.querySelector('#add-action-' + type);
        if (!bubble) throw new Error('Missing action bubble ' + type);
        if (bubble.disabled) throw new Error('Disabled action bubble ' + type);
        bubble.click();
        return true;
      },
      addAction(type) {
        const rows = [...document.querySelectorAll('.route-row')];
        let lastWithActions = -1;
        rows.forEach((row, index) => {
          if (row.querySelector('.route-chip')) lastWithActions = index;
        });
        let target = lastWithActions === -1 ? 0 : lastWithActions;
        if (lastWithActions !== -1) {
          const chips = [...rows[lastWithActions].querySelectorAll('.route-chip')];
          const last = chips[chips.length - 1];
          if (last && last.classList.contains('type-cast')) target += 1;
        }
        if (target >= rows.length) {
          rows[rows.length - 1].querySelector('.route-cell').click();
        }
        this.addActionAt(type, target);
        return true;
      },
      setActionField(flatIndex, field, value) {
        const chip = document.getElementById('action-' + flatIndex);
        if (!chip) throw new Error('Missing action ' + flatIndex);
        chip.click();
        const control = document.querySelector('.modify-editor [data-action-field="' + field + '"]');
        if (!control) throw new Error('Missing editor field ' + field);
        control.value = value;
        control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
        return true;
      },
      armTool(tool) {
        const el = document.getElementById('route-toolbar-' + tool);
        if (!el) throw new Error('Missing tool ' + tool);
        if (el.disabled) throw new Error('Disabled tool ' + tool);
        el.click();
        return true;
      },
      clickChip(flatIndex) {
        const chip = document.getElementById('action-' + flatIndex);
        if (!chip) throw new Error('Missing action ' + flatIndex);
        chip.click();
        return true;
      },
      addCookie(type) {
        const el = document.querySelector('[data-click="add-start-cookie"][data-cookie-type="' + type + '"]');
        if (!el) throw new Error('Missing add cookie ' + type);
        el.click();
        return true;
      },
      clearCookies() {
        let guard = 0;
        while (document.querySelector('[data-click="remove-start-cookie"]') && guard++ < 50) {
          document.querySelector('[data-click="remove-start-cookie"]').click();
        }
        return guard;
      },
      check() { document.querySelector('[data-click="check"]').click(); return true; },
      clearRoute() { document.querySelector('[data-click="clear-route"]').click(); return true; },
      route() {
        const rows = [...document.querySelectorAll('.route-row')].map((row) => {
          const cell = row.querySelector('.route-cell');
          return {
            cast: row.querySelector('.cast-count')?.textContent?.trim() ?? null,
            left: row.querySelector('.route-left')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
            badges: [...row.querySelectorAll('.row-badge')].map((el) => el.textContent.trim()),
            chips: [...row.querySelectorAll('.route-chip')].map((el) => ({
              id: el.id,
              text: el.innerText.replace(/\\s+/g, ' ').trim(),
              type: [...el.classList].find((name) => name.startsWith('type-')) ?? null,
              problem: el.classList.contains('has-problem'),
            })),
            predictions: [...row.querySelectorAll('.prediction-row')].map((el) => ({
              label: el.querySelector('.prediction-label')?.textContent?.trim() ?? '',
              outcome: el.querySelector('.outcome-chip')?.textContent?.trim() ?? '',
              current: el.classList.contains('is-current'),
            })),
            warning: row.querySelector('.prediction-warning')?.textContent?.trim() ?? null,
            status: row.querySelector('.cell-status')?.innerText.replace(/\\s+/g, ' ').trim() ?? null,
            selected: cell?.classList.contains('is-selected') ?? false,
            unreached: cell?.classList.contains('is-unreached') ?? false,
            cellId: cell?.id ?? null,
          };
        });
        const toolbar = document.querySelector('.route-toolbar');
        return {
          rows,
          rowCount: rows.length,
          chips: rows.flatMap((row) => row.chips),
          selectedCellId: document.querySelector('.route-cell.is-selected')?.id ?? null,
          toolbarOpen: !!toolbar,
          toolbarText: toolbar?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
          panel: document.querySelector('.toolbar-popover')?.id ?? null,
          addBubbles: [...document.querySelectorAll('.add-bubble')].map((bubble) => ({
            type: bubble.dataset.actionType,
            label: bubble.textContent.replace(/\\s+/g, ' ').trim(),
            disabled: bubble.disabled,
          })),
          pickers: [...document.querySelectorAll('.picker-chip')].map((button) => button.textContent.replace(/\\s+/g, ' ').trim()),
          editor: document.querySelector('.modify-editor')?.innerText.replace(/\\s+/g, ' ').trim() ?? null,
          editorFields: [...document.querySelectorAll('.modify-editor [data-action-field]')].map((el) => el.dataset.actionField),
          removeDisabled: document.querySelector('#remove-last-row')?.disabled ?? null,
          toolbarNotice: document.querySelector('.route-toolbar-note')?.textContent?.trim() ?? null,
          armedDelete: document.getElementById('route-toolbar-delete')?.getAttribute('aria-pressed') ?? null,
          armedLeft: document.getElementById('route-toolbar-swap-left')?.getAttribute('aria-pressed') ?? null,
          armedRight: document.getElementById('route-toolbar-swap-right')?.getAttribute('aria-pressed') ?? null,
          addExpanded: document.getElementById('route-toolbar-add')?.getAttribute('aria-expanded') ?? null,
        };
      },
      result() {
        const badge = document.querySelector('.status-badge')?.textContent?.trim() ?? null;
        const title = document.querySelector('.status-text h2')?.textContent?.trim() ?? null;
        const description = document.querySelector('.status-text p')?.textContent?.trim() ?? null;
        const problems = [...document.querySelectorAll('.problem-item')].map((li) => ({
          where: li.querySelector('.problem-where')?.textContent?.trim() ?? '',
          message: li.querySelector('.problem-message')?.textContent?.trim() ?? '',
          link: li.querySelector('.problem-link')?.getAttribute('data-index') ?? null,
        }));
        const buffRows = [...document.querySelectorAll('.buff-table tbody tr')].map((tr) =>
          [...tr.querySelectorAll('th,td')].map((x) => x.textContent.trim()));
        const steps = [...document.querySelectorAll('.steps-table tbody tr')].map((tr) =>
          [...tr.querySelectorAll('td')].map((x) => x.textContent.trim()));
        const useful = [...document.querySelectorAll('.useful-event')].map((li) =>
          li.textContent.replace(/\\s+/g, ' ').trim());
        const routeChips = document.querySelectorAll('.route-chip').length;
        const problemChips = document.querySelectorAll('.route-chip.has-problem').length;
        const detailsOpen = [...document.querySelectorAll('.subdetails')].map((d) => ({ open: d.open, summary: d.querySelector('summary')?.textContent?.trim() ?? '' }));
        const resultText = document.getElementById('result-region')?.innerText ?? '';
        const fullText = document.getElementById('result-region')?.textContent ?? '';
        const stats = {};
        for (const stat of document.querySelectorAll('.stat')) {
          const label = stat.querySelector('.stat-label')?.textContent?.trim();
          const value = stat.querySelector('.stat-value')?.textContent?.trim();
          if (label) stats[label] = value ?? '';
        }
        return { badge, title, description, problems, buffRows, steps, useful, routeChips, problemChips, detailsOpen, resultText, fullText, stats };
      },
      snapshot() {
        return {
          title: document.title,
          h1: document.querySelector('h1')?.textContent?.trim() ?? null,
          seed: document.getElementById('start-seed')?.value ?? null,
          cast: document.getElementById('start-cast-count')?.value ?? null,
          level: document.getElementById('start-tower-level')?.value ?? null,
          metamax: document.getElementById('start-metamax')?.value ?? null,
          initTowers: document.getElementById('start-initial-towers')?.value ?? null,
          initMagic: document.getElementById('start-initial-magic')?.value ?? null,
          expCf: document.getElementById('expected-cf')?.value ?? null,
          expBs: document.getElementById('expected-bs')?.value ?? null,
          expEf: document.getElementById('expected-ef')?.value ?? null,
          magicHint: document.getElementById('magic-hint')?.textContent?.trim() ?? '',
          expectedTotal: document.getElementById('expected-total')?.textContent?.trim() ?? '',
          rowCount: document.querySelectorAll('.route-row').length,
          routeChips: document.querySelectorAll('.route-chip').length,
          toolbarOpen: !!document.querySelector('.route-toolbar'),
          tableVisible: !!document.querySelector('.route-table'),
          seedNote: document.querySelector('.route-seed-note')?.textContent?.trim() ?? null,
          placeholder: !!document.querySelector('#result-region .result-placeholder'),
          example: document.getElementById('example-select')?.value ?? '',
          cookieRows: document.querySelectorAll('.start-cookie-row').length,
          cookieSummary: [...document.querySelectorAll('.subsection-head .total-chip')].map((e) => e.textContent.trim()),
          uncheckedLabels: [...document.querySelectorAll('input, select')].filter((el) => !(el.labels && el.labels.length)).map((el) => el.id || el.name || el.dataset.startField || el.dataset.actionField || el.tagName),
          duplicateIds: (() => {
            const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
            return ids.filter((id, i) => ids.indexOf(id) !== i);
          })(),
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      },
      async screenshot(name) {
        return name;
      }
    };
    return true;
  })()`;

async function injectHelpers() {
  await page.eval(HELPERS_SOURCE);
}

async function bootstrap() {
  const port = await getFreePort();
  appUrl = `http://127.0.0.1:${port}/`;
  server = spawn(process.execPath, [SERVE_SCRIPT], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d.toString()));
  server.stderr.on('data', (d) => (serverLog += d.toString()));
  try {
    await waitForUrl(appUrl, 15000);
  } catch (e) {
    throw new Error(`Static server failed to start: ${e.message}\n${serverLog}`);
  }

  const chromePath = findChrome();
  cdpPort = await getFreePort();
  chromeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-checker-e2e-'));
  chrome = spawn(
    chromePath,
    [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-crash-reporter',
      '--disable-background-networking',
      '--window-size=1280,1600',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${chromeProfileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] },
  );
  chrome.on('error', (e) => console.error('Chrome spawn error:', e));

  await waitForUrl(`http://127.0.0.1:${cdpPort}/json/version`, 15000);

  const newTarget = await fetch(
    `http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(appUrl)}`,
    { method: 'PUT' },
  );
  if (!newTarget.ok) throw new Error(`Could not create CDP target: HTTP ${newTarget.status}`);
  const target = await newTarget.json();
  page = new CdpPage(target.webSocketDebuggerUrl);
  await page.connect();
  await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('.app-shell')`);

  // Capture runtime exceptions and console error/warning calls.
  page.ws.addEventListener('message', (msg) => {
    const data = JSON.parse(msg.data);
    if (data.method === 'Runtime.exceptionThrown') {
      consoleProblems.push(
        `exception: ${data.params?.exceptionDetails?.exception?.description ?? data.params?.exceptionDetails?.text}`,
      );
    } else if (data.method === 'Runtime.consoleAPICalled') {
      const type = data.params?.type;
      if (type === 'error' || type === 'warning') {
        const text = (data.params.args || [])
          .map((a) => a.value ?? a.description ?? '')
          .join(' ');
        consoleProblems.push(`console.${type}: ${text}`);
      }
    }
  });

  // Inject tiny test helpers.
  await injectHelpers();
}

async function teardown() {
  try {
    page?.ws?.close();
  } catch {
    // ignore
  }
  killProcess(chrome);
  killProcess(server);
  try {
    if (chromeProfileDir && fs.existsSync(chromeProfileDir)) {
      fs.rmSync(chromeProfileDir, { recursive: true, force: true });
    }
  } catch {
    // ignore
  }
}

async function saveScreenshot(fileName, { fullPage = true } = {}) {
  const response = await page.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: fullPage,
    fromSurface: true,
  });
  const dir = path.join(ROOT, '.analysis', 'shots');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, fileName);
  fs.writeFileSync(file, Buffer.from(response.result.data, 'base64'));
  return file;
}

/** Wait for an expression across a page navigation (runtime contexts may be destroyed). */
async function waitForAfterReload(expression, timeoutMs = 10000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      if (await page.eval(expression)) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out after reload waiting for: ${expression}${lastError ? ` (${lastError.message})` : ''}`,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

async function run() {
  await bootstrap();

  const setStart = async ({
    seed = 'abcde',
    cast = '0',
    level = '1',
    metamax = '12',
    towers = '',
    magic = '',
  } = {}) => {
    const fields = [
      ['#start-seed', seed],
      ['#start-cast-count', cast],
      ['#start-tower-level', level],
      ['#start-metamax', metamax],
      ['#start-initial-towers', towers],
      ['#start-initial-magic', magic],
    ];
    for (const [selector, value] of fields) {
      await page.eval(`window.__t.setValue(${JSON.stringify(selector)}, ${JSON.stringify(value)})`);
    }
  };

  const setExpected = async (cf = '0', bs = '0', ef = '0') => {
    for (const [selector, value] of [
      ['#expected-cf', cf],
      ['#expected-bs', bs],
      ['#expected-ef', ef],
    ]) {
      await page.eval(`window.__t.setValue(${JSON.stringify(selector)}, ${JSON.stringify(value)})`);
    }
  };

  await step('initial page loads with title, defaults, planner table and predictions', async () => {
    const s = await page.eval('window.__t.snapshot()');
    assert.equal(s.title, 'Grimoire Route Checker');
    assert.match(s.h1, /Grimoire Route Checker/);
    assert.equal(s.seed, 'abcde');
    assert.equal(s.cast, '0');
    assert.equal(s.level, '1');
    assert.equal(s.metamax, '12');
    assert.equal(s.initTowers, '');
    assert.equal(s.initMagic, '');
    assert.equal(s.expCf, '0');
    assert.equal(s.rowCount, 2);
    assert.equal(s.tableVisible, true);
    assert.equal(s.seedNote, null);
    assert.equal(s.toolbarOpen, false);
    assert.equal(s.placeholder, true);
    assert.match(s.magicHint, /max magic 17/);
    assert.match(s.magicHint, /Initial magic defaults to full \(17\)/);
    assert.equal(s.expectedTotal, '0 total');
    assert.deepEqual(s.uncheckedLabels, []);
    assert.deepEqual(s.duplicateIds, []);
    assert.equal(s.overflow, false);

    const route = await page.eval('window.__t.route()');
    assert.equal(route.rowCount, 2);
    assert.equal(route.rows[0].cast, 'Cast #0');
    assert.equal(route.rows[1].cast, 'Cast #1');
    assert.match(route.rows[0].left, /Magic 17/i);
    assert.match(route.rows[0].left, /Towers 12/i);
    assert.match(route.rows[0].left, /Max magic 17/i);
    assert.equal(route.rows[0].predictions.length, 2);
    assert.equal(route.rows[0].predictions[0].label, 'Default');
    assert.equal(route.rows[0].predictions[1].label, "Valentine's");
    assert.ok(route.rows[0].predictions[0].outcome.length > 0);
    assert.equal(route.rows[0].predictions[0].current, true);
    assert.equal(route.rows[0].predictions[1].current, false);
    assert.match(route.rows[0].warning, /FtHoF costs 20 magic/);
    assert.equal(route.rows[1].unreached, true);
    assert.match(route.rows[1].status, /Not reached/);
    assert.deepEqual(route.rows[1].badges, ['Unreached']);
    assert.equal(route.removeDisabled, false);
    await saveScreenshot('01-initial.png');

    // The table exists only while the seed is non-empty. Clearing it hides the
    // table and offers the seed prompt; restoring a seed brings the rows back.
    await page.eval(`window.__t.setValue('#start-seed', '')`);
    let hidden = await page.eval('window.__t.snapshot()');
    assert.equal(hidden.tableVisible, false);
    assert.equal(hidden.toolbarOpen, false);
    assert.match(hidden.seedNote, /Enter a game seed/);
    await page.eval(`window.__t.setValue('#start-seed', 'abcde')`);
    hidden = await page.eval('window.__t.snapshot()');
    assert.equal(hidden.tableVisible, true);
    assert.equal(hidden.rowCount, 2);
  });

  await step('empty route with zero expected buffs is WORKING', async () => {
    await page.eval('window.__t.check()');
    const r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'WORKING');
    assert.equal(r.title, 'Route is valid');
    assert.equal(r.problems.length, 0);
    assert.equal(r.routeChips, 0);
    assert.equal(r.steps.length, 0);
    assert.equal(r.problemChips, 0);
    assert.deepEqual(r.buffRows[3], ['Total', '0', '0', '✓']);
    assert.match(r.resultText, /No useful buffs were gained/);
    assert.match(r.fullText, /The route has no actions/);
    assert.equal(await page.eval(`!!document.querySelector('#result-region .result-placeholder')`), false);
    assert.equal(await page.eval(`!!document.querySelector('.route-toolbar')`), false);
  });

  await step('selecting cells opens the sticky toolbar; Add stays open, rows grow and remove', async () => {
    await setStart({ cast: '5', metamax: '21' });
    let route = await page.eval('window.__t.route()');
    assert.equal(route.rows[0].cast, 'Cast #5');
    assert.equal(route.rows[0].predictions[0].outcome, 'Click Frenzy');
    assert.equal(route.rows[0].warning, null);

    await page.eval('window.__t.selectCell(0)');
    route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, true);
    assert.equal(route.selectedCellId, 'plan-cell-1');
    assert.equal(route.panel, null);
    assert.equal(route.rowCount, 2);

    // Clicking anywhere outside the toolbar does not close the sticky toolbar.
    await page.eval(`document.querySelector('h1').click()`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, true);

    // Add opens a bubble popover; an outside click closes only the popover.
    await page.eval('window.__t.openAdd()');
    route = await page.eval('window.__t.route()');
    assert.equal(route.panel, 'route-add-popover');
    assert.equal(route.addBubbles.length, 8);
    assert.ok(route.addBubbles.some((bubble) => bubble.type === 'cast' && !bubble.disabled));
    await page.eval(`document.querySelector('h1').click()`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.panel, null);
    assert.equal(route.toolbarOpen, true);

    // The Add popover stays open after adding a bubble.
    await page.eval('window.__t.openAdd()');
    await page.eval(`window.__t.click('#add-action-cast')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.panel, 'route-add-popover');
    assert.equal(route.rows[0].chips.length, 1);
    assert.equal(route.rows[0].predictions.length, 0);
    assert.match(route.rows[0].chips[0].text, /Cast Force the Hand of Fate.*Click Frenzy/);
    assert.equal(route.addBubbles.find((bubble) => bubble.type === 'cast').disabled, true);
    assert.deepEqual(route.rows[0].badges, []);
    assert.deepEqual(route.rows[1].badges, []);
    await page.eval(`document.querySelector('h1').click()`);

    // The bottom row adds one row when its background is pressed; the selected
    // row stays the clicked row and the new row is the look-ahead row below it.
    await page.eval('window.__t.selectCell(1)');
    route = await page.eval('window.__t.route()');
    assert.equal(route.rowCount, 3);
    assert.equal(route.selectedCellId, 'plan-cell-2');

    await page.eval('window.__t.openAdd()');
    await page.eval(`window.__t.click('#add-action-click-onscreen')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.rows[1].chips.length, 1);
    assert.match(route.rows[1].chips[0].text, /Click golden cookie.*Click Frenzy/);
    assert.equal(route.rows[1].unreached, false);
    assert.equal(route.rows[2].unreached, true);
    await saveScreenshot('02-route-table.png');

    // Removing the last row keeps the selected row; removing the selected
    // (now last) row selects the new last row. Remove is disabled at one row.
    await page.eval(`document.querySelector('h1').click()`);
    await page.eval(`window.__t.click('#remove-last-row')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.rowCount, 2);
    assert.equal(route.selectedCellId, 'plan-cell-2');
    assert.equal(route.toolbarOpen, true);

    await page.eval(`window.__t.click('#remove-last-row')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.rowCount, 1);
    assert.equal(route.selectedCellId, 'plan-cell-1');
    assert.equal(route.removeDisabled, true);
    assert.equal(route.toolbarOpen, true);

    // Check route keeps the selected cell and the sticky toolbar open.
    await page.eval('window.__t.check()');
    const r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'WORKING');
    assert.equal(r.steps.length, 1);
    route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, true);
    assert.equal(route.selectedCellId, 'plan-cell-1');

    await page.eval(`window.__t.click('#route-toolbar-close')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, false);
    assert.equal(route.selectedCellId, null);
  });

  await step('Modify actions, insert before casts, arm delete and swap tools', async () => {
    await page.eval('window.__t.clearRoute()');
    await setStart({ cast: '4', metamax: '21' });
    await setExpected();

    await page.eval(`window.__t.addAction('change-season')`);
    await page.eval(`window.__t.addAction('cast')`);
    await page.eval(`window.__t.addAction('click-onscreen')`);
    let route = await page.eval('window.__t.route()');
    assert.equal(route.rows[0].chips.length, 2);
    assert.equal(route.rows[1].chips.length, 1);
    assert.match(route.rows[1].chips[0].text, /Click golden cookie.*Click Frenzy/);

    // Direct chip click opens Modify for that action. Non-FtHoF casts show the
    // spell instead of an FtHoF outcome.
    await page.eval(`window.__t.setActionField(2, 'spell', 'hc')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.rowCount, 3);
    assert.equal(route.rows[0].chips[1].text, "Cast Haggler's Charm");
    assert.match(route.rows[1].chips[0].text, /No matching cookie/);
    await page.eval(`window.__t.setActionField(2, 'spell', 'fthof')`);
    route = await page.eval('window.__t.route()');
    assert.match(route.rows[0].chips[1].text, /Click Frenzy/);

    // Live season editing changes both the cast outcome and the following
    // row's outcome. Cast 4 is Lucky by default and Click Frenzy in Valentine's.
    await page.eval(`window.__t.setActionField(1, 'season', 'none')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.rows[0].chips[0].text, 'Change season to No season / Christmas');
    assert.match(route.rows[0].chips[1].text, /Lucky/);
    assert.match(route.rows[1].chips[0].text, /Lucky/);
    await page.eval(`window.__t.setActionField(1, 'season', 'valentines')`);
    route = await page.eval('window.__t.route()');
    assert.match(route.rows[1].chips[0].text, /Click Frenzy/);

    // The toolbar's Modify button shows the ordered picker before an action is
    // chosen, then opens its parameter editor.
    await page.eval(`document.querySelector('h1').click()`);
    await page.eval('window.__t.selectCell(1)');
    await page.eval(`window.__t.click('#route-toolbar-modify')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.panel, 'route-modify-popover');
    assert.equal(route.editor, null);
    assert.equal(route.pickers.length, 1);
    await page.eval(`document.querySelector('.picker-chip').click()`);
    route = await page.eval('window.__t.route()');
    assert.ok(route.editor);
    assert.ok(route.editorFields.includes('cookieType'));
    await saveScreenshot('03-modify.png');

    // Add non-cast bubbles before an existing cast, keeping it last.
    await page.eval('window.__t.selectCell(0)');
    await page.eval('window.__t.openAdd()');
    await page.eval(`window.__t.click('#add-action-change-towers')`);
    await page.eval(`window.__t.click('#add-action-change-auras')`);
    route = await page.eval('window.__t.route()');
    assert.deepEqual(
      route.rows[0].chips.map((chip) => chip.text),
      [
        "Change season to Valentine's Day",
        'Change towers to 12',
        'Change auras to Supreme Intellect + Reality Bending',
        'Cast Force the Hand of Fate → Click Frenzy',
      ],
    );
    assert.equal(route.addBubbles.find((bubble) => bubble.type === 'cast').disabled, true);
    await page.eval(`document.querySelector('h1').click()`);

    // Delete applies to the next action clicked, then disarms.
    await page.eval(`window.__t.armTool('delete')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.armedDelete, 'true');
    await page.eval('window.__t.clickChip(1)');
    route = await page.eval('window.__t.route()');
    assert.equal(route.armedDelete, 'false');
    assert.deepEqual(
      route.rows[0].chips.map((chip) => chip.text),
      [
        'Change towers to 12',
        'Change auras to Supreme Intellect + Reality Bending',
        'Cast Force the Hand of Fate → Lucky',
      ],
    );

    // Swap-left with no neighbor reports and disarms.
    await page.eval(`window.__t.armTool('swap-left')`);
    await page.eval('window.__t.clickChip(1)');
    route = await page.eval('window.__t.route()');
    assert.match(route.toolbarNotice, /no action to swap with on that side/i);
    assert.equal(route.armedLeft, 'false');

    // A swap that would move a cast before another action is blocked.
    await page.eval(`window.__t.armTool('swap-left')`);
    await page.eval('window.__t.clickChip(3)');
    route = await page.eval('window.__t.route()');
    assert.match(route.toolbarNotice, /cast.*before another action/i);
    assert.equal(route.armedLeft, 'false');
    assert.deepEqual(
      route.rows[0].chips.map((chip) => chip.text),
      [
        'Change towers to 12',
        'Change auras to Supreme Intellect + Reality Bending',
        'Cast Force the Hand of Fate → Lucky',
      ],
    );

    // Valid neighbor swaps reorder within the cell.
    await page.eval(`window.__t.armTool('swap-left')`);
    await page.eval('window.__t.clickChip(2)');
    route = await page.eval('window.__t.route()');
    assert.deepEqual(
      route.rows[0].chips.map((chip) => chip.text),
      [
        'Change auras to Supreme Intellect + Reality Bending',
        'Change towers to 12',
        'Cast Force the Hand of Fate → Lucky',
      ],
    );
    await page.eval(`window.__t.armTool('swap-right')`);
    await page.eval('window.__t.clickChip(1)');
    route = await page.eval('window.__t.route()');
    assert.deepEqual(
      route.rows[0].chips.map((chip) => chip.text),
      [
        'Change towers to 12',
        'Change auras to Supreme Intellect + Reality Bending',
        'Cast Force the Hand of Fate → Lucky',
      ],
    );

    // Armed tools only target the selected cell. Clicking a chip in another
    // cell switches selection and opens Modify instead of deleting it.
    await page.eval(`window.__t.armTool('delete')`);
    await page.eval('window.__t.clickChip(4)');
    route = await page.eval('window.__t.route()');
    assert.equal(route.rows[1].chips.length, 1);
    assert.equal(route.selectedCellId, 'plan-cell-2');
    assert.equal(route.armedDelete, 'false');
    assert.equal(route.panel, 'route-modify-popover');

    await page.eval(`window.__t.click('#route-toolbar-close')`);
    route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, false);
  });

  await step('unreachable rows are advisory; Check route fails while actions sit below a missing cast', async () => {
    await page.eval('window.__t.clearRoute()');
    await setStart({ cast: '5', metamax: '21' });
    await setExpected();

    await page.eval(`window.__t.addActionAt('cast', 1)`);
    let route = await page.eval('window.__t.route()');
    assert.equal(route.rows[0].chips.length, 0);
    assert.equal(route.rows[1].chips.length, 1);
    assert.equal(route.rows[1].unreached, true);
    assert.match(route.rows[1].status, /Not reached/);

    await page.eval('window.__t.check()');
    let r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'FAILING');
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0].message, /Row 2's actions are unreachable/);
    assert.match(r.problems[0].message, /cast count 5.*planned for cast count 6/i);
    assert.equal(r.problems[0].link, '1');
    assert.equal(r.problemChips, 1);

    // Adding the missing incrementing cast above makes the row reachable.
    // Cheap Conjure Baked Goods casts keep enough magic for both rows.
    await page.eval(`window.__t.addActionAt('cast', 0)`);
    await page.eval(`window.__t.setActionField(1, 'spell', 'cbg')`);
    await page.eval(`window.__t.setActionField(2, 'spell', 'cbg')`);
    route = await page.eval('window.__t.route()');
    assert.ok(route.rows.every((row) => row.badges.length === 0));
    await page.eval('window.__t.check()');
    r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'WORKING');
    assert.equal(r.problems.length, 0);

    // A cast that resolves without incrementing leaves the next row unreachable
    // and is shown as "no effect — cast count unchanged".
    await page.eval('window.__t.clearRoute()');
    await setStart({ cast: '5', metamax: '21' });
    await setExpected();
    await page.eval(`window.__t.addAction('cast')`);
    await page.eval(`window.__t.addAction('cast')`);
    await page.eval(`window.__t.setActionField(1, 'spell', 'ra')`);
    route = await page.eval('window.__t.route()');
    assert.match(route.rows[0].chips[0].text, /No effect — cast count unchanged/);
    assert.equal(route.rows[1].unreached, true);
    await page.eval('window.__t.check()');
    r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'FAILING');
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0].message, /Row 2's actions are unreachable/);
    assert.equal(r.problemChips, 1);

    await page.eval(`window.__t.setActionField(1, 'spell', 'cbg')`);
    await page.eval(`window.__t.setActionField(2, 'spell', 'cbg')`);
    route = await page.eval('window.__t.route()');
    assert.ok(route.rows.every((row) => row.badges.length === 0));
    await page.eval('window.__t.check()');
    r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'WORKING');
  });

  await step('typing into numeric and text fields keeps the caret after the last digit', async () => {
    await page.eval('window.__t.clearRoute()');
    await setStart();
    const typeInto = async (selector, value, chars) => {
      await page.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('Missing ' + ${JSON.stringify(selector)});
        el.value = ${JSON.stringify(value)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.focus();
        return true;
      })()`);
      for (const char of chars) {
        await page.send('Input.insertText', { text: char });
      }
      return page.eval(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
    };

    assert.equal(await typeInto('#start-cast-count', '', ['1', '2', '0']), '120');
    assert.equal(await typeInto('#expected-cf', '', ['1', '2']), '12');
    assert.equal(await typeInto('#start-seed', '', ['a', 'b', 'c']), 'abc');

    // The tower-count input in the Modify tooltip also keeps its caret while
    // the route table and action chip refresh live underneath it.
    await setStart({ seed: 'abcde', cast: '5', metamax: '21' });
    await page.eval(`window.__t.addAction('change-towers')`);
    await page.eval('window.__t.clickChip(1)');
    assert.equal(await typeInto('#modify-action-towers', '', ['1', '2']), '12');
    const route = await page.eval('window.__t.route()');
    assert.match(route.rows[0].chips[0].text, /Change towers to 12/);
    assert.ok(route.panel);
    assert.ok(route.editor);
    await page.eval(`window.__t.click('#route-toolbar-close')`);
    await setStart();
    await setExpected();
  });

  await step('manual FtHoF route builds a WORKING result; mismatch is reported cleanly', async () => {
    await page.eval('window.__t.clearRoute()');
    await setStart({ cast: '5', metamax: '21' });
    await setExpected('1', '0', '0');
    await page.eval(`window.__t.addAction('cast')`);
    await page.eval(`window.__t.addAction('click-onscreen')`);

    await page.eval('window.__t.check()');
    let r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'WORKING');
    assert.equal(r.title, 'Route is valid');
    assert.equal(r.problems.length, 0);
    assert.equal(r.steps.length, 2);
    assert.equal(r.stats['Magic / max'], '0 / 23');
    assert.match(r.stats['All-time casts'], /^6 \(started at 5\)$/);
    assert.match(r.fullText, /Click golden cookie: Click Frenzy/);
    assert.deepEqual(r.buffRows[0], ['Click Frenzy (CF)', '1', '1', '✓']);
    assert.equal(await page.eval(`document.activeElement?.id ?? null`), 'result-heading');

    // Check route leaves a selected cell and its sticky toolbar open.
    await page.eval('window.__t.selectCell(0)');
    await page.eval('window.__t.check()');
    let route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, true);
    assert.equal(route.selectedCellId, 'plan-cell-1');

    // Performable route with the wrong composition is FAILING, with no action
    // chips highlighted because only the expectation mismatches.
    await setExpected('0', '1', '0');
    await page.eval('window.__t.check()');
    r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'FAILING');
    assert.equal(r.title, 'Useful buffs do not match the expectation');
    assert.equal(r.problems.length, 1);
    assert.equal(r.problemChips, 0);
    assert.deepEqual(r.buffRows[0], ['Click Frenzy (CF)', '0', '1', '✗']);
    assert.deepEqual(r.buffRows[1], ['Building Special (BS)', '1', '0', '✗']);
    assert.deepEqual(r.buffRows[3], ['Total', '1', '1', '✓']);
    assert.match(r.resultText, /Actually gained: CF 1/);
    await saveScreenshot('04-failing-mismatch.png');
    await page.eval(`window.__t.click('#route-toolbar-close')`);
  });

  await step('starting onscreen cookies still drive route checking', async () => {
    await page.eval('window.__t.clearRoute()');
    await page.eval('window.__t.clearCookies()');
    await setStart({ cast: '0', metamax: '12' });
    await setExpected('1', '0', '0');
    await page.eval(`window.__t.addCookie('golden')`);
    await page.eval(`window.__t.setSelect('#cookie-0-outcome', 'click frenzy')`);
    await page.eval(`window.__t.addAction('click-onscreen')`);
    await page.eval('window.__t.check()');
    const r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'WORKING');
    assert.equal(r.buffRows[0][2], '1');
    assert.ok(r.useful.some((text) => /Click Frenzy/.test(text) && /starting cookie/.test(text)));
    assert.match(r.stats['Active buffs (no expiry tracking)'], /Click Frenzy/);
    assert.match(r.fullText, /Click golden cookie: Click Frenzy/);
    await page.eval('window.__t.clearCookies()');
    await page.eval(`window.__t.click('#route-toolbar-close')`);
  });

  await step('examples load into the planner; problem links focus action chips', async () => {
    // Loading an example closes any open cell tools and replaces the route.
    await page.eval('window.__t.selectCell(0)');
    await page.eval('window.__t.openAdd()');
    await page.eval(`window.__t.setSelect('#example-select', 'gfd-offset')`);
    let route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, false);
    assert.equal(route.rowCount, 3);
    assert.equal(route.chips.length, 6);

    let r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'WORKING');
    assert.equal(r.title, 'Route is valid');
    assert.equal(r.problems.length, 0);
    assert.equal(r.steps.length, 6);
    assert.equal(r.useful.length, 2);
    assert.deepEqual(r.buffRows[1], ['Building Special (BS)', '2', '2', '✓']);
    assert.equal(r.stats['Frame'], 'f30');
    assert.equal(r.stats['Magic / max'], '14.05 / 69');
    assert.match(r.stats['All-time casts'], /^25 \(started at 23\)$/);
    assert.match(r.fullText, /GFD resolve: Force the Hand of Fate/);
    const caption = await page.eval(`document.getElementById('example-caption')?.textContent ?? ''`);
    assert.match(caption, /GFD offset/);
    const assumptionsText = await page.eval(`document.querySelector('.assumptions')?.textContent ?? ''`);
    assert.match(assumptionsText, /backfire floor of 50%/);
    assert.match(assumptionsText, /GFD resolutions happen after/);
    const trace = r.detailsOpen.find((d) => d.summary.startsWith('Simulation trace'));
    assert.ok(trace && trace.open === false, JSON.stringify(r.detailsOpen));
    const actionSummary = r.detailsOpen.find((d) => d.summary.startsWith('Action summary'));
    assert.ok(actionSummary && actionSummary.open === true);
    await saveScreenshot('05-working-example.png');

    // The failing example exposes the cast failure, the unreachable row, the
    // click failure, and the expected-buff mismatch.
    await page.eval(`window.__t.setSelect('#example-select', 'insufficient-magic')`);
    r = await page.eval('window.__t.result()');
    assert.equal(r.badge, 'FAILING');
    assert.equal(r.title, 'Route cannot be completed as stated');
    assert.equal(r.problems.length, 4);
    assert.match(r.problems[0].message, /Cannot cast Force the Hand of Fate: requires 20 magic, but only 17 is available/);
    assert.equal(r.problems[0].link, '1');
    assert.match(r.problems[1].message, /Cannot click onscreen cookie/);
    assert.match(r.problems[2].message, /Row 2's actions are unreachable/);
    assert.match(r.problems[3].message, /Useful buffs do not match expectation/);
    assert.equal(r.problemChips, 2);
    assert.equal(r.steps.length, 2);
    route = await page.eval('window.__t.route()');
    assert.equal(route.rows[1].unreached, true);
    const failingTrace = r.detailsOpen.find((d) => d.summary.startsWith('Simulation trace'));
    assert.ok(failingTrace && failingTrace.open === true, 'trace should be open on failure');
    assert.ok(r.resultText.includes('Problem') || r.resultText.includes('Action 1'));
    await saveScreenshot('06-failing-example.png');

    // Problem links jump to and focus the corresponding action chip.
    await page.eval(`document.querySelector('.problem-link[data-index="1"]').click()`);
    assert.equal(await page.eval(`document.activeElement?.id ?? null`), 'action-1');

    // Every shipped example still loads and reaches its documented verdict.
    const ids = await page.eval(`[...document.querySelectorAll('#example-select option')].map(o => o.value).filter(Boolean)`);
    assert.equal(ids.length, 10);
    for (const id of ids) {
      await page.eval(`window.__t.setSelect('#example-select', ${JSON.stringify(id)})`);
      const result = await page.eval('window.__t.result()');
      assert.ok(result.badge === 'WORKING' || result.badge === 'FAILING', `${id}: ${result.badge}`);
      if (id === 'insufficient-magic' || id === 'mismatch' || id === 'refill-limit') {
        assert.equal(result.badge, 'FAILING', id);
      } else {
        assert.equal(result.badge, 'WORKING', id);
      }
    }
  });

  await step('GRC2 export/import restores rows and results; old GRC1 codes are rejected', async () => {
    await page.eval(`window.__t.setSelect('#example-select', 'gfd-offset')`);
    const beforeSnap = await page.eval('window.__t.snapshot()');
    const beforeResult = await page.eval('window.__t.result()');
    assert.equal(beforeResult.badge, 'WORKING');

    await page.eval(`(() => {
      window.__origClipboard = navigator.clipboard;
      window.__hadClipboard = !!navigator.clipboard;
      window.__copiedCode = null;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text) => { window.__copiedCode = text; } },
      });
      return true;
    })()`);
    await page.eval(`window.__t.click('[data-click="export-code"]')`);
    await page.waitFor(`typeof window.__copiedCode === 'string' && window.__copiedCode.startsWith('GRC2.')`);
    const exportedCode = await page.eval('window.__copiedCode');
    assert.match(await page.eval(`document.getElementById('route-transfer-status')?.textContent ?? ''`), /copied to clipboard/);
    const stored = await page.eval(`JSON.parse(localStorage.getItem('grimoire-route-checker:state'))`);
    assert.equal(stored.version, 2);
    assert.equal(stored.checked, true);
    assert.equal(stored.rows.length, 3);
    assert.equal(stored.actions, undefined);
    assert.equal(stored.start.seed, beforeSnap.seed);

    // Replace the state and open tools, then import the exported code.
    await page.eval('window.__t.clearRoute()');
    await page.eval(`window.__t.setValue('#start-seed', 'zzzzz')`);
    await page.eval(`window.__t.setValue('#expected-cf', '3')`);
    await page.eval('window.__t.selectCell(0)');
    await page.eval('window.__t.openAdd()');
    assert.equal(await page.eval(`!!document.querySelector('.route-toolbar')`), true);
    await page.eval(`window.__t.click('[data-click="import-code"]')`);
    await page.waitFor(`!!document.querySelector('dialog[data-role="transfer-dialog"] #import-code-input')`);
    await page.eval(`(() => {
      const el = document.getElementById('import-code-input');
      el.value = '  ' + window.__copiedCode.slice(0, 20) + '\\n' + window.__copiedCode.slice(20) + '  ';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await page.eval(`window.__t.click('[data-dialog-action="import"]')`);
    await page.waitFor(`!document.querySelector('dialog[data-role="transfer-dialog"]')`);
    assert.equal(await page.eval(`document.getElementById('route-transfer-status')?.textContent ?? ''`), 'Route imported.');
    assert.deepEqual(await page.eval('window.__t.snapshot()'), beforeSnap);
    assert.deepEqual(await page.eval('window.__t.result()'), beforeResult);

    // An old-format code and an unreadable code are both rejected without
    // changing anything.
    await page.eval(`window.__t.click('[data-click="import-code"]')`);
    await page.waitFor(`!!document.querySelector('dialog[data-role="transfer-dialog"] #import-code-input')`);
    await page.eval(`(() => {
      const el = document.getElementById('import-code-input');
      el.value = 'GRC1.not-a-real-code';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await page.eval(`window.__t.click('[data-dialog-action="import"]')`);
    await page.waitFor(`!!document.querySelector('#import-code-error:not([hidden])')`);
    assert.match(await page.eval(`document.getElementById('import-code-error')?.textContent ?? ''`), /could not be read/);
    assert.deepEqual(await page.eval('window.__t.snapshot()'), beforeSnap);
    await page.eval(`window.__t.click('[data-dialog-action="cancel"]')`);

    await page.eval(`(() => {
      if (window.__hadClipboard) {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: window.__origClipboard });
      } else {
        try { delete navigator.clipboard; } catch (error) { /* ignore */ }
      }
      return true;
    })()`);
  });

  await step('mobile layout with the sticky toolbar and popover stays overflow-free', async () => {
    await page.eval(`window.__t.setSelect('#example-select', 'gfd-offset')`);
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await page.eval('window.__t.selectCell(0)');
    await page.eval('window.__t.openAdd()');
    assert.equal(await page.eval(`getComputedStyle(document.querySelector('.route-toolbar')).position`), 'fixed');
    let narrow = await page.eval(`(() => {
      const de = document.documentElement;
      const wide = [...document.querySelectorAll('*')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > window.innerWidth + 1 && !el.closest('.table-scroll');
      }).map((el) => el.tagName + '.' + String(el.className || '').slice(0, 30));
      return { overflow: de.scrollWidth > window.innerWidth + 1, scrollWidth: de.scrollWidth, innerWidth: window.innerWidth, wide: wide.slice(0, 8) };
    })()`);
    assert.equal(narrow.overflow, false, JSON.stringify(narrow));
    assert.deepEqual(narrow.wide, []);
    await saveScreenshot('07-mobile-toolbar.png', { fullPage: false });

    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 320,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await page.eval(`window.__t.addCookie('golden')`);
    await page.eval(`window.__t.setSelect('#cookie-0-outcome', 'building special')`);
    await page.eval(`window.__t.addCookie('wrath')`);
    await page.eval(`window.__t.setSelect('#cookie-1-outcome', 'blood frenzy')`);
    narrow = await page.eval(`(() => {
      const de = document.documentElement;
      const wide = [...document.querySelectorAll('*')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > window.innerWidth + 1 && !el.closest('.table-scroll');
      }).map((el) => el.tagName + '.' + String(el.className || '').slice(0, 30));
      return { overflow: de.scrollWidth > window.innerWidth + 1, scrollWidth: de.scrollWidth, innerWidth: window.innerWidth, wide: wide.slice(0, 8) };
    })()`);
    assert.equal(narrow.overflow, false, JSON.stringify(narrow));
    assert.deepEqual(narrow.wide, []);
    await saveScreenshot('08-mobile-320.png');

    await page.eval(`window.__t.click('#route-toolbar-close')`);
    await page.eval('window.__t.clearCookies()');
    await page.send('Emulation.clearDeviceMetricsOverride');
  });

  await step('accessibility basics and clean console', async () => {
    await page.eval(`window.__t.setSelect('#example-select', 'dualcast')`);
    // Keyboard activation on a right cell selects it and opens the toolbar.
    await page.eval(`(() => {
      const cell = document.querySelector('.route-cell');
      cell.focus();
      cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return true;
    })()`);
    const route = await page.eval('window.__t.route()');
    assert.equal(route.toolbarOpen, true);
    assert.equal(route.selectedCellId, 'plan-cell-1');

    // Open the Modify editor and verify every control is still labelled and
    // every interactive route element has an accessible name.
    await page.eval('window.__t.clickChip(1)');
    const s = await page.eval('window.__t.snapshot()');
    assert.deepEqual(s.duplicateIds, []);
    assert.deepEqual(s.uncheckedLabels, []);
    const aria = await page.eval(`(() => {
      const cells = [...document.querySelectorAll('.route-cell')];
      const chips = [...document.querySelectorAll('.route-chip')];
      return {
        cellsLabelled: cells.every((cell) => (cell.getAttribute('aria-label') ?? '').length > 0),
        cellsTabbed: cells.every((cell) => cell.getAttribute('tabindex') === '0'),
        chipsLabelled: chips.every((chip) => (chip.getAttribute('aria-label') ?? '').length > 0),
        toolbarLabelled: ['route-toolbar-close', 'route-toolbar-delete', 'route-toolbar-swap-left', 'route-toolbar-swap-right'].every((id) => {
          const el = document.getElementById(id);
          return !!el && (el.getAttribute('aria-label') ?? '').length > 0;
        }),
      };
    })()`);
    assert.equal(aria.cellsLabelled, true);
    assert.equal(aria.cellsTabbed, true);
    assert.equal(aria.chipsLabelled, true);
    assert.equal(aria.toolbarLabelled, true);
    assert.deepEqual(consoleProblems, [], `console problems: ${JSON.stringify(consoleProblems)}`);
  });

  await step('state, route, result and assumptions survive reload; toolbar does not reopen', async () => {
    await page.eval(`window.__t.setSelect('#example-select', 'gfd-offset')`);
    await page.eval(`document.querySelector('.assumptions > summary').click()`);
    await page.waitFor(`(() => {
      try { return JSON.parse(localStorage.getItem('grimoire-route-checker:state'))?.assumptionsOpen === true; }
      catch { return false; }
    })()`);
    await page.eval('window.__t.selectCell(0)');
    await page.eval('window.__t.openAdd()');
    assert.equal((await page.eval('window.__t.route()')).toolbarOpen, true);

    await page.send('Page.reload');
    await waitForAfterReload(`document.readyState === 'complete' && !!document.querySelector('.app-shell')`);
    await waitForAfterReload(`document.querySelectorAll('.route-row').length === 3 && !!document.querySelector('.status-badge')`);
    await injectHelpers();
    const restored = await page.eval('window.__t.snapshot()');
    assert.equal(restored.seed, 'apkqs');
    assert.equal(restored.rowCount, 3);
    assert.equal(restored.routeChips, 6);
    assert.equal(restored.placeholder, false);
    assert.equal(restored.toolbarOpen, false);
    assert.equal(restored.example, 'gfd-offset');
    assert.equal(await page.eval(`document.querySelector('.status-badge')?.textContent ?? null`), 'WORKING');
    assert.equal(await page.eval(`document.querySelector('.assumptions')?.open ?? null`), true);
    assert.equal((await page.eval('window.__t.route()')).selectedCellId, null);

    // Edit an action parameter, add a route action, and edit the start state
    // without checking. The result disappears and the selections are active
    // until reload.
    await page.eval(`window.__t.setActionField(1, 'auras', 'none')`);
    await page.eval(`window.__t.addAction('refill-magic')`);
    await page.eval(`window.__t.setValue('#start-seed', 'persisted-seed')`);
    let editedRoute = await page.eval('window.__t.route()');
    let edited = await page.eval('window.__t.snapshot()');
    assert.equal(edited.seed, 'persisted-seed');
    assert.equal(edited.rowCount, 4);
    assert.equal(edited.routeChips, 7);
    assert.equal(edited.example, '');
    assert.equal(edited.placeholder, true);
    assert.equal(edited.toolbarOpen, true);
    assert.equal(await page.eval(`!!document.querySelector('.status-badge')`), false);
    assert.match(editedRoute.rows[0].chips[0].text, /No aura/);

    await page.send('Page.reload');
    await waitForAfterReload(`document.readyState === 'complete' && !!document.querySelector('.app-shell')`);
    await waitForAfterReload(`document.getElementById('start-seed')?.value === 'persisted-seed' && document.querySelectorAll('.route-row').length === 4`);
    await injectHelpers();
    const restoredEdit = await page.eval('window.__t.snapshot()');
    const restoredRoute = await page.eval('window.__t.route()');
    assert.equal(restoredEdit.seed, 'persisted-seed');
    assert.equal(restoredEdit.rowCount, 4);
    assert.equal(restoredEdit.routeChips, 7);
    assert.equal(restoredEdit.example, '');
    assert.equal(restoredEdit.placeholder, true);
    assert.equal(restoredEdit.toolbarOpen, false);
    assert.equal(restoredRoute.selectedCellId, null);
    assert.equal(await page.eval(`!!document.querySelector('.status-badge')`), false);
    assert.equal(await page.eval(`document.querySelector('.assumptions')?.open ?? null`), true);
    assert.match(restoredRoute.rows[0].chips[0].text, /No aura/);
    assert.deepEqual(consoleProblems, [], `console problems: ${JSON.stringify(consoleProblems)}`);
  });

  // Final summary
  console.log('\n────────────────────────────────────────');
  console.log(`E2E: ${results.length - failed}/${results.length} passed`);
  if (failed > 0) {
    console.error(`${failed} step(s) failed.`);
    process.exitCode = 1;
  }
}

try {
  await run();
} catch (error) {
  console.error('\nE2E harness error:', error);
  process.exitCode = 1;
} finally {
  await teardown();
}
