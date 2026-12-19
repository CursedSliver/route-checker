import { ASSUMPTIONS, AURA_OPTIONS, EXAMPLES, MAX_SUGAR_LUMP_REFILLS, OUTCOME_LABELS, SEASON_OPTIONS, SPELLS, SPELL_ORDER, STARTING_OUTCOME_OPTIONS, auraMultSI, computeMagicM, doesBackfire, drawFtHoFOutcome, formatMagic, getExample, getFailChance, getSpellCost, seededRandomForCast, simulateRoute, } from '../core/index.js';
import { USEFUL_BUFF_NAMES, USEFUL_SHORT, actionLabel, auraLabel, clickFilterLabel, formatUsefulCounts, seasonLabel, } from '../core/labels.js';
const ACTION_TYPES = [
    { type: 'cast', label: 'Cast spell' },
    { type: 'gfd-resolve', label: 'GFD resolve (oldest pending)' },
    { type: 'gfd-skip', label: 'GFD skip (clear pending resolves)' },
    { type: 'refill-magic', label: 'Refill magic (+100, sugar lump)' },
    { type: 'click-onscreen', label: 'Click onscreen cookie' },
    { type: 'change-towers', label: 'Change tower count' },
    { type: 'change-season', label: 'Change season' },
    { type: 'change-auras', label: 'Change dragon auras' },
];
const ACTION_TYPE_LABEL = Object.fromEntries(ACTION_TYPES.map((a) => [a.type, a.label]));
function defaultStart() {
    return {
        seed: 'abcde',
        startingCastCount: '0',
        towerLevel: '1',
        metamax: '12',
        initialTowerCount: '',
        initialMagic: '',
        expectedCf: '0',
        expectedBs: '0',
        expectedEf: '0',
        diBuff: 'none',
        otherActiveBuffs: false,
        dragonflightActive: false,
        startingCookies: [],
    };
}
function defaultAction(type) {
    switch (type) {
        case 'cast':
            return { type: 'cast', spell: 'fthof' };
        case 'gfd-resolve':
            return { type: 'gfd-resolve' };
        case 'gfd-skip':
            return { type: 'gfd-skip' };
        case 'refill-magic':
            return { type: 'refill-magic' };
        case 'click-onscreen':
            return {
                type: 'click-onscreen',
                cookieType: 'golden',
                outcomeFilter: 'any',
                order: 'oldest',
            };
        case 'change-towers':
            return { type: 'change-towers', amount: 12 };
        case 'change-season':
            return { type: 'change-season', season: 'valentines' };
        case 'change-auras':
            return { type: 'change-auras', auras: 'si_rb' };
    }
}
function cloneAction(action) {
    return { ...action };
}
function makeState() {
    return {
        start: defaultStart(),
        rows: [
            { id: 1, actions: [] },
            { id: 2, actions: [] },
        ],
        result: null,
        selectedExample: '',
        nextActionId: 1,
        nextRowId: 3,
        selectedRowId: null,
        modifyActionId: null,
        toolbarPanel: null,
        armedTool: null,
        toolbarNotice: null,
        scrollToResult: false,
        assumptionsOpen: false,
    };
}
const state = makeState();
const rootElement = document.getElementById('app');
if (!rootElement)
    throw new Error('Missing #app element');
const root = rootElement;
// ---------------------------------------------------------------------------
// Formatting / DOM helpers
// ---------------------------------------------------------------------------
const ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};
function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}
function numOrNaN(value) {
    const trimmed = value.trim();
    if (trimmed === '')
        return Number.NaN;
    return Number(trimmed);
}
function numOrNull(value) {
    const trimmed = value.trim();
    if (trimmed === '')
        return null;
    return Number(trimmed);
}
function expectedNum(value) {
    const trimmed = value.trim();
    if (trimmed === '')
        return 0;
    return Number(trimmed);
}
function optionHtml(value, label, selected) {
    return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
}
function fieldHtml(opts) {
    return `<div class="field ${opts.className ?? ''}">
    <label for="${esc(opts.id)}">${esc(opts.label)}</label>
    ${opts.control}
    ${opts.hint ? `<p class="field-hint">${opts.hint}</p>` : ''}
  </div>`;
}
// ---------------------------------------------------------------------------
// Start form -> StartConfig
// ---------------------------------------------------------------------------
function buildStartConfig(start) {
    return {
        seed: start.seed,
        startingCastCount: numOrNaN(start.startingCastCount),
        towerLevel: numOrNaN(start.towerLevel),
        metamax: numOrNaN(start.metamax),
        initialTowerCount: numOrNull(start.initialTowerCount),
        initialMagic: numOrNull(start.initialMagic),
        expected: {
            cf: expectedNum(start.expectedCf),
            bs: expectedNum(start.expectedBs),
            ef: expectedNum(start.expectedEf),
        },
        diBuff: start.diBuff,
        otherActiveBuffs: start.otherActiveBuffs,
        dragonflightActive: start.dragonflightActive,
        startingCookies: start.startingCookies.map((c) => ({ ...c })),
    };
}
function configToStartForm(config) {
    return {
        seed: config.seed,
        startingCastCount: String(config.startingCastCount),
        towerLevel: String(config.towerLevel),
        metamax: String(config.metamax),
        initialTowerCount: config.initialTowerCount === null || config.initialTowerCount === undefined
            ? ''
            : String(config.initialTowerCount),
        initialMagic: config.initialMagic === null || config.initialMagic === undefined
            ? ''
            : String(config.initialMagic),
        expectedCf: String(config.expected.cf),
        expectedBs: String(config.expected.bs),
        expectedEf: String(config.expected.ef),
        diBuff: config.diBuff,
        otherActiveBuffs: config.otherActiveBuffs,
        dragonflightActive: config.dragonflightActive,
        startingCookies: config.startingCookies.map((c) => ({ ...c })),
    };
}
function routeActions() {
    return state.rows.flatMap((row) => row.actions.map((a) => cloneAction(a.action)));
}
function createRowForm() {
    return { id: state.nextRowId++, actions: [] };
}
function rowHasCast(row) {
    return row.actions.some((entry) => entry.action.type === 'cast');
}
function findRowIndex(rowId) {
    return state.rows.findIndex((row) => row.id === rowId);
}
function findActionById(actionId) {
    for (let rowIndex = 0; rowIndex < state.rows.length; rowIndex += 1) {
        const row = state.rows[rowIndex];
        const actionIndex = row.actions.findIndex((entry) => entry.id === actionId);
        if (actionIndex !== -1) {
            return { row, rowIndex, actionIndex, entry: row.actions[actionIndex] };
        }
    }
    return null;
}
/**
 * Turn flat route actions (examples) into rows. A cast ends its row because a
 * cast increments the all-time cast count and must be the row's last action.
 */
function rowsFromFlatActions(actions) {
    const groups = [[]];
    for (const action of actions) {
        groups[groups.length - 1].push(cloneAction(action));
        if (action.type === 'cast')
            groups.push([]);
    }
    while (groups.length < 2)
        groups.push([]);
    return groups.map((group) => ({
        id: state.nextRowId++,
        actions: group.map((action) => ({ id: state.nextActionId++, action })),
    }));
}
/**
 * Simulate the row plan. The prefix state before each row gives its cast count,
 * magic, towers and reachability. The last prefix result is the full route.
 */
function computeRoutePlan() {
    const config = buildStartConfig(state.start);
    const initial = simulateRoute(config, []);
    const startCountRaw = numOrNaN(state.start.startingCastCount);
    const startingCastCount = Number.isFinite(startCountRaw) ? startCountRaw : null;
    const startValid = Boolean(initial.startSummary);
    let before = initial;
    let flatCount = 0;
    const flat = [];
    const rows = state.rows.map((row, index) => {
        const nominalCastCount = startingCastCount !== null ? startingCastCount + index : Number.NaN;
        const actualCastCount = before.finalState?.spellsCastTotal ?? null;
        const reachable = startValid &&
            Number.isFinite(nominalCastCount) &&
            actualCastCount === nominalCastCount;
        let after = before;
        if (row.actions.length > 0) {
            flat.push(...row.actions.map((entry) => entry.action));
            after = simulateRoute(config, flat);
        }
        const actions = row.actions.map((entry, actionIndex) => {
            const flatIndex = flatCount + actionIndex + 1;
            return {
                entry,
                flatIndex,
                step: after.steps[flatIndex - 1],
                events: after.events.filter((event) => event.actionIndex === flatIndex),
            };
        });
        flatCount += row.actions.length;
        const plan = {
            row,
            index,
            nominalCastCount,
            before,
            after,
            actions,
            reachable,
            actualCastCount,
            startValid,
        };
        before = after;
        return plan;
    });
    return {
        rows,
        result: rows.length > 0 ? rows[rows.length - 1].after : initial,
        startValid,
        startingCastCount,
    };
}
/** Add Check-route problems for action rows the simulated route cannot reach. */
function withReachabilityProblems(plan) {
    const base = plan.result;
    if (!base.startSummary)
        return base;
    const extra = [];
    for (const rowPlan of plan.rows) {
        if (rowPlan.actions.length === 0 || rowPlan.reachable)
            continue;
        const first = rowPlan.actions[0];
        extra.push({
            scope: 'action',
            actionIndex: first.flatIndex,
            actionLabel: actionLabel(first.entry.action),
            message: `Row ${rowPlan.index + 1}'s actions are unreachable: the route reaches cast count ` +
                `${rowPlan.actualCastCount ?? 'unknown'} at the start of that row, but the row is planned ` +
                `for cast count ${rowPlan.nominalCastCount}. Add an incrementing cast in an earlier row.`,
        });
    }
    if (extra.length === 0)
        return base;
    const resultProblems = base.problems.filter((problem) => problem.scope === 'result');
    const otherProblems = base.problems.filter((problem) => problem.scope !== 'result');
    return {
        ...base,
        status: 'FAILING',
        problems: [...otherProblems, ...extra, ...resultProblems],
    };
}
function expectedSummary(start) {
    const raw = [start.expectedCf, start.expectedBs, start.expectedEf];
    const values = raw.map(expectedNum);
    const valid = raw.every((value, i) => {
        if (value.trim() === '')
            return true;
        return Number.isInteger(values[i]) && values[i] >= 0;
    });
    if (!valid)
        return { text: 'invalid expected counts', total: 0, valid: false };
    const total = values.reduce((sum, n) => sum + (Number.isFinite(n) && n > 0 ? n : 0), 0);
    return { text: `${total} total`, total, valid: true };
}
function magicHintText(start) {
    const level = numOrNaN(start.towerLevel);
    const metamax = numOrNaN(start.metamax);
    const initTowerRaw = start.initialTowerCount.trim();
    const initTower = initTowerRaw === '' ? metamax : Number(initTowerRaw);
    const initMagicRaw = start.initialMagic.trim();
    if (!Number.isInteger(level) ||
        level < 1 ||
        !Number.isInteger(initTower) ||
        initTower < 0) {
        return 'Enter a whole-number tower level (≥ 1) and metamax (or a valid initial tower count) to preview max magic.';
    }
    const magicM = computeMagicM(initTower, level);
    const parts = [
        `Initial towers ${initTower} at level ${level} → max magic <strong>${magicM}</strong>.`,
    ];
    if (initTowerRaw === '')
        parts.push('Initial tower count defaults to metamax.');
    if (Number.isInteger(metamax) && metamax >= 1 && initTower > metamax) {
        parts.push('<span class="warn-text">Initial tower count exceeds metamax.</span>');
    }
    if (Number.isInteger(metamax) && metamax < 1) {
        parts.push('<span class="warn-text">Metamax must be at least 1.</span>');
    }
    if (initMagicRaw === '') {
        parts.push(`Initial magic defaults to full (${magicM}).`);
    }
    else {
        const v = Number(initMagicRaw);
        if (!Number.isFinite(v)) {
            parts.push('<span class="warn-text">Initial magic is not a number.</span>');
        }
        else if (v < 0) {
            parts.push(`<span class="warn-text">Initial magic ${esc(formatMagic(v))} is negative and cannot start below 0.</span>`);
        }
        else {
            parts.push(`Initial magic override: ${esc(formatMagic(v))}${v > magicM ? ' <span class="warn-text">(above max)</span>' : ''}.`);
        }
    }
    return parts.join(' ');
}
function updateStartHints() {
    const start = state.start;
    const totalEl = document.getElementById('expected-total');
    if (totalEl)
        totalEl.textContent = expectedSummary(start).text;
    const hintEl = document.getElementById('magic-hint');
    if (hintEl)
        hintEl.innerHTML = magicHintText(start);
    const metamax = numOrNaN(start.metamax);
    const initTowerRaw = start.initialTowerCount.trim();
    const initTower = initTowerRaw === '' ? metamax : Number(initTowerRaw);
    const level = numOrNaN(start.towerLevel);
    const canCompute = Number.isInteger(level) && level >= 1 && Number.isInteger(initTower) && initTower >= 0;
    const magicM = canCompute ? computeMagicM(initTower, level) : null;
    const towerInput = document.getElementById('start-initial-towers');
    if (towerInput) {
        towerInput.placeholder =
            Number.isInteger(metamax) && metamax >= 1 ? String(metamax) : 'metamax';
    }
    const magicInput = document.getElementById('start-initial-magic');
    if (magicInput) {
        magicInput.placeholder = magicM !== null ? `full (${magicM})` : 'full';
    }
}
// ---------------------------------------------------------------------------
// Rendering: start section
// ---------------------------------------------------------------------------
function renderExpectedTotal(start) {
    return expectedSummary(start).text;
}
function renderStartSection() {
    const s = state.start;
    const metamax = numOrNaN(s.metamax);
    const level = numOrNaN(s.towerLevel);
    const initTowerRaw = s.initialTowerCount.trim();
    const initTower = initTowerRaw === '' ? metamax : Number(initTowerRaw);
    const canCompute = Number.isInteger(level) && level >= 1 && Number.isInteger(initTower) && initTower >= 0;
    const magicM = canCompute ? computeMagicM(initTower, level) : null;
    const towerPlaceholder = Number.isInteger(metamax) && metamax >= 1 ? String(metamax) : 'metamax';
    const magicPlaceholder = magicM !== null ? `full (${magicM})` : 'full';
    const goldenCount = s.startingCookies.filter((c) => c.type === 'golden').length;
    const wrathCount = s.startingCookies.filter((c) => c.type === 'wrath').length;
    const cookieRows = s.startingCookies
        .map((cookie, index) => {
        const outcomeOptions = STARTING_OUTCOME_OPTIONS[cookie.type]
            .map((o) => optionHtml(o.value, o.label, o.value === cookie.outcome))
            .join('');
        return `<div class="start-cookie-row">
        <span class="cookie-index">#${index + 1}</span>
        <label class="inline-field" for="cookie-${index}-type">
          <span>Type</span>
          <select id="cookie-${index}-type" data-cookie-index="${index}" data-cookie-field="type" aria-label="Starting cookie ${index + 1} type">
            ${optionHtml('golden', 'Golden cookie', cookie.type === 'golden')}
            ${optionHtml('wrath', 'Wrath cookie', cookie.type === 'wrath')}
          </select>
        </label>
        <label class="inline-field" for="cookie-${index}-outcome">
          <span>Outcome</span>
          <select id="cookie-${index}-outcome" data-cookie-index="${index}" data-cookie-field="outcome" aria-label="Starting cookie ${index + 1} outcome">
            ${outcomeOptions}
          </select>
        </label>
        <button type="button" class="btn btn-small btn-ghost" data-click="remove-start-cookie" data-index="${index}" aria-label="Remove starting cookie ${index + 1}">Remove</button>
      </div>`;
    })
        .join('');
    return `<section class="panel" aria-labelledby="start-heading">
    <div class="panel-head">
      <div>
        <h2 id="start-heading"><span class="step-num">1</span> Start state</h2>
        <p class="hint">Routes begin at frame 0. The initial max magic is computed for the initial tower count and level; season starts as none and auras as none (use route actions to change them).</p>
      </div>
    </div>

    <div class="field-grid">
      ${fieldHtml({
        id: 'start-seed',
        label: 'Seed',
        control: `<input id="start-seed" type="text" data-start-field="seed" value="${esc(s.seed)}" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="abcde" />`,
        hint: 'Game seed (usually 5 lowercase letters). The spell RNG is seeded with <code>seed + "/" + cast count</code>; any non-empty string is accepted.',
    })}
      ${fieldHtml({
        id: 'start-cast-count',
        label: 'Starting cast count',
        control: `<input id="start-cast-count" type="number" min="0" step="1" data-start-field="startingCastCount" value="${esc(s.startingCastCount)}" inputmode="numeric" />`,
        hint: 'All-time <code>spellsCastTotal</code> before the first action — this is the count that seeds the RNG.',
    })}
      ${fieldHtml({
        id: 'start-tower-level',
        label: 'Tower level',
        control: `<input id="start-tower-level" type="number" min="1" step="1" data-start-field="towerLevel" value="${esc(s.towerLevel)}" inputmode="numeric" />`,
        hint: 'Wizard tower level (10 is the usual maximum shown in routing tables; the formula works for any level ≥ 1).',
    })}
      ${fieldHtml({
        id: 'start-metamax',
        label: 'Metamax tower count',
        control: `<input id="start-metamax" type="number" min="1" step="1" data-start-field="metamax" value="${esc(s.metamax)}" inputmode="numeric" />`,
        hint: 'Highest affordable wizard tower count. Any tower count above this fails the route.',
    })}
      ${fieldHtml({
        id: 'start-initial-towers',
        label: 'Initial tower count (optional)',
        control: `<input id="start-initial-towers" type="number" min="0" step="1" data-start-field="initialTowerCount" value="${esc(s.initialTowerCount)}" placeholder="${esc(towerPlaceholder)}" inputmode="numeric" />`,
        hint: `Leave blank to start at metamax (${esc(towerPlaceholder)}). You can also start mid-bar at a lower count.`,
    })}
      ${fieldHtml({
        id: 'start-initial-magic',
        label: 'Initial magic (optional)',
        control: `<input id="start-initial-magic" type="number" min="0" step="any" data-start-field="initialMagic" value="${esc(s.initialMagic)}" placeholder="${esc(magicPlaceholder)}" inputmode="decimal" />`,
        hint: 'Leave blank to start at full magic. Fractions are allowed (magic regenerates in fractions).',
    })}
    </div>
    <p class="magic-hint" id="magic-hint">${magicHintText(s)}</p>

    <div class="subsection">
      <div class="subsection-head">
        <h3>Expected useful buffs</h3>
        <span class="total-chip" id="expected-total">${renderExpectedTotal(s)}</span>
      </div>
      <p class="hint">Only CF (Click Frenzy), BS (Building Special) and EF (Elder Frenzy) are useful buffs. They count only when actually granted by clicking a golden/wrath cookie. Duplicates count. Pre-existing active buffs (DI, other buffs, Dragonflight) do not count; starting onscreen cookies do count when clicked.</p>
      <div class="expected-grid">
        ${fieldHtml({
        id: 'expected-cf',
        label: 'CF — Click Frenzy',
        control: `<input id="expected-cf" type="number" min="0" step="1" placeholder="0" data-start-field="expectedCf" value="${esc(s.expectedCf)}" inputmode="numeric" />`,
    })}
        ${fieldHtml({
        id: 'expected-bs',
        label: 'BS — Building Special',
        control: `<input id="expected-bs" type="number" min="0" step="1" placeholder="0" data-start-field="expectedBs" value="${esc(s.expectedBs)}" inputmode="numeric" />`,
    })}
        ${fieldHtml({
        id: 'expected-ef',
        label: 'EF — Elder Frenzy',
        control: `<input id="expected-ef" type="number" min="0" step="1" placeholder="0" data-start-field="expectedEf" value="${esc(s.expectedEf)}" inputmode="numeric" />`,
    })}
      </div>
    </div>

    <div class="subsection">
      <h3>Active buffs at start</h3>
      <p class="hint">DI buffs change spell backfire chances. The other checkboxes also affect whether Stretch Time resolves or fizzles (it refunds only with zero active buffs). Active buffs are not expiry-tracked.</p>
      <div class="field-grid">
        ${fieldHtml({
        id: 'start-di-buff',
        label: 'Diminish Ineptitude buff',
        control: `<select id="start-di-buff" data-start-field="diBuff">
            ${optionHtml('none', 'None / no DI buff', s.diBuff === 'none')}
            ${optionHtml('adept', 'Magic adept (DI succeeded — ×0.1 backfire)', s.diBuff === 'adept')}
            ${optionHtml('inept', 'Magic inept (DI backfired — ×5 backfire)', s.diBuff === 'inept')}
          </select>`,
        hint: 'Relevant to spell backfire chance (all spells) and to Stretch Time (either DI buff is an active buff).',
    })}
        <div class="field checkbox-field">
          <label class="checkbox">
            <input type="checkbox" id="start-other-buffs" data-start-field="otherActiveBuffs" ${s.otherActiveBuffs ? 'checked' : ''} />
            <span>
              <strong>Any other active buffs at start</strong>
              <small>e.g. Frenzy, Clot, a starting CF/BS/EF buff. Makes Stretch Time non-refunding. Non-useful buffs are otherwise not named or tracked.</small>
            </span>
          </label>
        </div>
        <div class="field checkbox-field">
          <label class="checkbox">
            <input type="checkbox" id="start-dragonflight" data-start-field="dragonflightActive" ${s.dragonflightActive ? 'checked' : ''} />
            <span>
              <strong>Dragonflight buff active at start</strong>
              <small>Removes Click Frenzy from FtHoF outcome pools and counts as an active buff for Stretch Time.</small>
            </span>
          </label>
        </div>
      </div>
    </div>

    <div class="subsection">
      <div class="subsection-head">
        <h3>Onscreen cookies at start</h3>
        <span class="total-chip">${goldenCount} golden · ${wrathCount} wrath · ${goldenCount + wrathCount} total</span>
      </div>
      <p class="hint">Each onscreen golden or wrath cookie adds +15% to Force the Hand of Fate's backfire chance. Specify each cookie's type and outcome: clicking a starting CF/BS/EF cookie counts as that useful buff. A starting "Other" cookie gives no useful buff and no active buff (unlike a spawned Frenzy/Cookie Storm/Clot/Cursed Finger cookie, which activates its buff when clicked).</p>
      <div class="start-cookie-list">
        ${cookieRows || '<p class="empty-note">No onscreen cookies at start.</p>'}
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-small" data-click="add-start-cookie" data-cookie-type="golden">+ Add golden cookie</button>
        <button type="button" class="btn btn-small" data-click="add-start-cookie" data-cookie-type="wrath">+ Add wrath cookie</button>
      </div>
    </div>
  </section>`;
}
// ---------------------------------------------------------------------------
// Rendering: route table and cell toolbar
// ---------------------------------------------------------------------------
function renderSpellOptions(selected) {
    return SPELL_ORDER.map((id) => {
        const s = SPELLS[id];
        return optionHtml(id, `${s.name} (${s.abbr})`, id === selected);
    }).join('');
}
function renderAuraNote(aura) {
    const mult = auraMultSI(aura);
    const cost = 1 - 0.1 * mult;
    const fail = 1 + 0.1 * mult;
    return `Supreme Intellect auraMult = ${mult}: spell cost ×${cost.toFixed(2)}, base backfire ×${fail.toFixed(2)}.`;
}
function actionTypeClass(type) {
    switch (type) {
        case 'cast':
            return 'type-cast';
        case 'gfd-resolve':
        case 'gfd-skip':
            return 'type-gfd';
        case 'refill-magic':
            return 'type-refill';
        case 'click-onscreen':
            return 'type-click';
        case 'change-towers':
            return 'type-towers';
        case 'change-season':
            return 'type-season';
        case 'change-auras':
            return 'type-auras';
    }
}
function outcomeClassForLabel(label) {
    if (label === 'Click Frenzy')
        return 'o-cf';
    if (label === 'Building Special')
        return 'o-bs';
    if (label === 'Elder Frenzy')
        return 'o-ef';
    return 'o-neutral';
}
function outcomeClassForLabels(labels) {
    const classes = new Set(labels.map(outcomeClassForLabel));
    const useful = [...classes].filter((value) => value !== 'o-neutral');
    return useful.length === 1 && classes.size === useful.length ? useful[0] : 'o-neutral';
}
function iconSvg(name) {
    const paths = {
        delete: '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/>',
        left: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
        right: '<path d="M5 12h14M13 6l6 6-6 6"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
    };
    return `<svg class="tool-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}
function chipActionText(action) {
    switch (action.type) {
        case 'cast': {
            const def = SPELLS[action.spell];
            return def ? `Cast ${def.name}` : `Cast spell (${String(action.spell)})`;
        }
        case 'gfd-resolve':
            return 'Resolve oldest GFD';
        case 'gfd-skip':
            return 'Skip GFD resolves';
        case 'refill-magic':
            return 'Refill magic';
        case 'click-onscreen': {
            if (action.cookieType === 'golden')
                return 'Click golden cookie';
            if (action.cookieType === 'wrath')
                return 'Click wrath cookie';
            return 'Click cookie';
        }
        case 'change-towers':
            return Number.isFinite(action.amount)
                ? `Change towers to ${action.amount}`
                : 'Change towers';
        case 'change-season':
            return `Change season to ${seasonLabel(action.season)}`;
        case 'change-auras':
            return `Change auras to ${auraLabel(action.auras)}`;
    }
}
function shortProblem(message) {
    if (/requires .* magic, but only/i.test(message))
        return 'Not enough magic';
    if (/no eligible spells/i.test(message))
        return 'No eligible spells';
    if (/no cookie matches/i.test(message))
        return 'No matching cookie';
    if (/Resolve without corresponding GFD/i.test(message))
        return 'No pending GFD';
    if (/Cannot refill magic/i.test(message))
        return 'Refill limit reached';
    if (/exceeds metamax/i.test(message))
        return 'Above metamax';
    if (/Tower count is required|Tower count must be/i.test(message))
        return 'Invalid tower count';
    if (/Invalid click-on-screen parameters/i.test(message))
        return 'Invalid click filter';
    return 'Failed';
}
function firstSpawnedOutcome(events) {
    for (const event of events) {
        const match = /spawned (?:golden|wrath) cookie: ([^.]+)\./.exec(event.detail ?? '');
        if (match) {
            const label = match[1].trim();
            return { text: label, className: outcomeClassForLabel(label) };
        }
    }
    return null;
}
function describeActionChip(actionPlan, rowPlan) {
    const step = actionPlan.step;
    if (!rowPlan.startValid || !step)
        return null;
    if (step.problems.length > 0) {
        return { text: shortProblem(step.problems[0]), className: 'o-fail' };
    }
    const action = actionPlan.entry.action;
    const events = actionPlan.events;
    switch (action.type) {
        case 'cast': {
            if (action.spell === 'fthof') {
                return firstSpawnedOutcome(events);
            }
            if (action.spell === 'gfd') {
                const match = /→ chose (.+?) from/.exec(events.map((event) => event.detail ?? '').join(' '));
                if (match)
                    return { text: `Chose ${match[1].trim()}`, className: 'o-neutral' };
            }
            if (step.castCountAfter === step.castCountBefore) {
                return { text: 'No effect — cast count unchanged', className: 'o-muted' };
            }
            return null;
        }
        case 'gfd-resolve': {
            const innerCasts = events.filter((event) => event.kind === 'cast' && /GFD inner Cast /.test(event.title));
            if (innerCasts.length === 0)
                return null;
            const parts = [];
            const outcomeLabels = [];
            for (const event of innerCasts) {
                const spellMatch = /^GFD inner Cast (.+?) \(row/.exec(event.title);
                const spell = spellMatch?.[1] ?? 'Spell';
                const spawnMatch = /spawned (?:golden|wrath) cookie: ([^.]+)\./.exec(event.detail ?? '');
                if (spawnMatch) {
                    const label = spawnMatch[1].trim();
                    outcomeLabels.push(label);
                    parts.push(`${spell} → ${label}`);
                }
                else {
                    parts.push(spell);
                }
            }
            return {
                text: parts.join('; '),
                className: outcomeClassForLabels(outcomeLabels),
            };
        }
        case 'gfd-skip': {
            const event = events.find((item) => item.kind === 'skip');
            if (!event)
                return null;
            const match = /Cleared (\d+) pending/.exec(event.detail ?? '');
            return {
                text: match ? `Cleared ${match[1]} pending` : 'Nothing pending',
                className: 'o-neutral',
            };
        }
        case 'refill-magic': {
            const event = events.find((item) => item.kind === 'refill');
            if (!event)
                return null;
            if (/skipped/i.test(event.title)) {
                return { text: 'Skipped — magic already full', className: 'o-muted' };
            }
            const match = /Magic ([^ ]+) → ([^ ]+) \(max/.exec(event.detail ?? '');
            return match
                ? { text: `Magic ${match[1]} → ${match[2]}`, className: 'o-good' }
                : { text: 'Refilled', className: 'o-good' };
        }
        case 'click-onscreen': {
            const event = events.find((item) => item.kind === 'click');
            const match = event
                ? /^Click (?:golden|wrath) cookie: (.+)$/.exec(event.title)
                : null;
            if (!match)
                return null;
            return { text: match[1], className: outcomeClassForLabel(match[1]) };
        }
        case 'change-towers':
        case 'change-season':
        case 'change-auras':
            return null;
    }
}
function renderActionChip(actionPlan, rowPlan, problemActions) {
    const { entry, flatIndex, step } = actionPlan;
    const outcome = describeActionChip(actionPlan, rowPlan);
    const hasProblem = problemActions.has(flatIndex) || Boolean(step?.problems.length);
    const classes = ['route-chip', actionTypeClass(entry.action.type)];
    if (hasProblem)
        classes.push('has-problem');
    const titleParts = [`Action ${flatIndex}: ${actionLabel(entry.action)}`];
    if (step?.problems.length)
        titleParts.push(step.problems.join(' '));
    else if (outcome)
        titleParts.push(outcome.text);
    const accessible = outcome
        ? `Action ${flatIndex}: ${actionLabel(entry.action)}. Outcome: ${outcome.text}.`
        : `Action ${flatIndex}: ${actionLabel(entry.action)}.`;
    return `<button type="button" class="${classes.join(' ')}" id="action-${flatIndex}" data-click="action-chip" data-action-id="${entry.id}" data-row-id="${rowPlan.row.id}" aria-label="${esc(accessible)}" title="${esc(titleParts.join(' '))}">
    <span class="chip-main">${esc(chipActionText(entry.action))}</span>${outcome
        ? `<span class="chip-arrow" aria-hidden="true">→</span><span class="outcome-chip ${outcome.className}">${esc(outcome.text)}</span>`
        : ''}
  </button>`;
}
function renderFtHoFPrediction(finalState, seed, castCount, season) {
    const rng = seededRandomForCast(seed, castCount);
    const failChance = getFailChance('fthof', {
        aura: finalState.auras,
        hasMagicAdept: finalState.activeBuffs.includes('Magic adept'),
        hasMagicInept: finalState.activeBuffs.includes('Magic inept'),
        onscreenCount: finalState.onscreen.length,
    });
    const success = !doesBackfire(rng(), failChance);
    const drawn = drawFtHoFOutcome(rng, success, season, finalState.activeBuffs.includes('Dragonflight'));
    const label = OUTCOME_LABELS[drawn.outcome];
    return { text: label, className: outcomeClassForLabel(label) };
}
function renderPredictions(rowPlan) {
    const stateValue = rowPlan.before.finalState;
    const seed = rowPlan.before.startSummary?.seed;
    if (!rowPlan.startValid || !stateValue || !seed || !Number.isFinite(rowPlan.nominalCastCount)) {
        return '<p class="cell-placeholder">Fix the start state to preview predictions.</p>';
    }
    const cost = getSpellCost('fthof', stateValue.magicM, stateValue.auras);
    const affordable = stateValue.magic >= cost;
    const currentSeason = stateValue.season;
    const predictions = [
        { key: 'none', label: 'Default', season: 'none' },
        { key: 'valentines', label: "Valentine's", season: 'valentines' },
    ];
    const rows = predictions
        .map((prediction) => {
        const outcome = renderFtHoFPrediction(stateValue, seed, rowPlan.nominalCastCount, prediction.season);
        const current = prediction.key === currentSeason;
        return `<div class="prediction-row${current ? ' is-current' : ''}">
        <span class="prediction-label">${esc(prediction.label)}</span>
        <span class="outcome-chip ${outcome.className}">${esc(outcome.text)}</span>
        ${current ? '<span class="current-tag">current season</span>' : ''}
      </div>`;
    })
        .join('');
    return `<div class="prediction-list">${rows}</div>${affordable
        ? ''
        : `<p class="prediction-warning">FtHoF costs ${cost} magic; this row currently has ${esc(formatMagic(stateValue.magic))}. The predicted outcomes are shown anyway.</p>`}`;
}
function renderRowState(rowPlan) {
    const f = rowPlan.before.finalState;
    const castLabel = Number.isFinite(rowPlan.nominalCastCount)
        ? `Cast #${rowPlan.nominalCastCount}`
        : 'Cast #?';
    const magic = f
        ? `<span class="state-line"><span class="state-label">Magic</span> <strong>${esc(formatMagic(f.magic))}</strong></span>`
        : '<span class="state-line"><span class="state-label">Magic</span> <strong>—</strong></span>';
    const towers = f
        ? `<span class="state-line"><span class="state-label">Towers</span> <strong>${f.towerCount}</strong> <span class="state-sep">·</span> <span class="state-label">Max magic</span> <strong>${f.magicM}</strong></span>`
        : '<span class="state-line"><span class="state-label">Towers</span> <strong>—</strong> <span class="state-sep">·</span> <span class="state-label">Max magic</span> <strong>—</strong></span>';
    const badges = [];
    if (!rowPlan.startValid) {
        badges.push('<span class="row-badge row-badge-bad">Start state invalid</span>');
    }
    else if (!rowPlan.reachable) {
        badges.push(`<span class="row-badge row-badge-warn" title="The route is at cast count ${rowPlan.actualCastCount ?? '?'} when this row starts, but this row is planned for cast count ${rowPlan.nominalCastCount}.">Unreached</span>`);
    }
    return `<div class="cast-count">${esc(castLabel)}</div>
    <div class="state-lines">${magic}${towers}</div>
    ${badges.length > 0 ? `<div class="row-badges">${badges.join('')}</div>` : ''}`;
}
function renderRouteRow(rowPlan, selected, problemActions) {
    const row = rowPlan.row;
    const hasActions = rowPlan.actions.length > 0;
    const rowHasProblem = rowPlan.actions.some((action) => problemActions.has(action.flatIndex));
    const cellClasses = ['route-cell'];
    if (selected)
        cellClasses.push('is-selected');
    if (!rowPlan.reachable && rowPlan.startValid)
        cellClasses.push('is-unreached');
    if (rowHasProblem)
        cellClasses.push('has-problem');
    const cellStatus = rowPlan.startValid && !rowPlan.reachable
        ? `<div class="cell-status"><span class="unreached-badge">Not reached</span><span class="cell-status-note">add an incrementing cast above</span></div>`
        : '';
    const content = hasActions
        ? `<div class="action-line" role="group" aria-label="Actions in execution order">${rowPlan.actions
            .map((action, index) => {
            const chip = renderActionChip(action, rowPlan, problemActions);
            return index === rowPlan.actions.length - 1
                ? chip
                : `${chip}<span class="chip-sep" aria-hidden="true">→</span>`;
        })
            .join('')}</div>`
        : renderPredictions(rowPlan);
    const nominal = Number.isFinite(rowPlan.nominalCastCount)
        ? `cast #${rowPlan.nominalCastCount}`
        : 'an unresolved cast count';
    const label = `Row ${rowPlan.index + 1}, ${nominal}, ${hasActions ? 'planned actions' : 'predictions'}. Click to edit.`;
    return `<tr class="route-row${selected ? ' is-selected' : ''}${!rowPlan.reachable && rowPlan.startValid ? ' is-unreached' : ''}">
    <th scope="row" class="route-left">${renderRowState(rowPlan)}</th>
    <td class="${cellClasses.join(' ')}" id="plan-cell-${row.id}" data-click="select-cell" data-row-id="${row.id}" tabindex="0" aria-label="${esc(label)}">
      ${cellStatus}${content}
    </td>
  </tr>`;
}
function renderActionEditor(entry) {
    const action = entry.action;
    const actionId = entry.id;
    switch (action.type) {
        case 'cast':
            return `<div class="param-row">
          <label for="modify-action-spell">Spell</label>
          <select id="modify-action-spell" data-action-id="${actionId}" data-action-field="spell">
            ${renderSpellOptions(action.spell)}
          </select>
        </div>
        <p class="action-note">Cast cost and backfire chance use the magic max, auras and DI state at this frame. Each onscreen golden/wrath cookie adds +15% to FtHoF's backfire chance. GFD schedules its chosen spell for 30 frames later; that inner spell has a 50% backfire floor.</p>`;
        case 'gfd-resolve':
            return `<p class="action-note">Waits until the oldest unresolved GFD is due (cast frame + 30) and resolves it. If several GFDs are due at that same frame, all of them resolve then. <strong>Important:</strong> pending GFDs also auto-resolve at cast+30 whenever time advances to/past that frame (e.g. during a tower-count wait). If the GFD already auto-resolved, this action fails as an empty resolve — remove the redundant action or use GFD skip before the due frame instead. Fails if nothing is pending.</p>`;
        case 'gfd-skip':
            return `<p class="action-note">Clears all still-pending GFD resolves (the save/reload skip). Cast counts and magic already spent on those GFD casts remain spent; no refunds. Harmless no-op if nothing is pending.</p>`;
        case 'refill-magic':
            return `<p class="action-note">Adds +100 magic, capped at the current max magic. Instant: no frames pass. Up to <strong>two</strong> refills that actually apply are allowed per route (infinite sugar lumps assumed: normal + caramelized lump). As in the game, if magic is already at or above max (including a temporary GFD-refund overflow), the refill button does nothing, does not consume a refill, and is logged as skipped; a third actual refill fails the route.</p>`;
        case 'click-onscreen':
            return `<div class="param-row">
          <label for="modify-action-cookie-type">Cookie</label>
          <select id="modify-action-cookie-type" data-action-id="${actionId}" data-action-field="cookieType">
            ${optionHtml('any', 'Any golden/wrath cookie', action.cookieType === 'any')}
            ${optionHtml('golden', 'Golden cookie only', action.cookieType === 'golden')}
            ${optionHtml('wrath', 'Wrath cookie only', action.cookieType === 'wrath')}
          </select>
        </div>
        <div class="param-row">
          <label for="modify-action-outcome-filter">Outcome</label>
          <select id="modify-action-outcome-filter" data-action-id="${actionId}" data-action-field="outcomeFilter">
            ${optionHtml('any', 'Any outcome', action.outcomeFilter === 'any')}
            <optgroup label="Useful outcomes">
              ${optionHtml('click frenzy', 'Click Frenzy (CF)', action.outcomeFilter === 'click frenzy')}
              ${optionHtml('building special', 'Building Special (BS)', action.outcomeFilter === 'building special')}
              ${optionHtml('blood frenzy', 'Elder Frenzy (EF)', action.outcomeFilter === 'blood frenzy')}
            </optgroup>
            <optgroup label="Spawned non-useful outcomes">
              ${optionHtml('frenzy', OUTCOME_LABELS.frenzy, action.outcomeFilter === 'frenzy')}
              ${optionHtml('lucky', OUTCOME_LABELS.lucky, action.outcomeFilter === 'lucky')}
              ${optionHtml('cookie storm', OUTCOME_LABELS['cookie storm'], action.outcomeFilter === 'cookie storm')}
              ${optionHtml('cookie storm drop', OUTCOME_LABELS['cookie storm drop'], action.outcomeFilter === 'cookie storm drop')}
              ${optionHtml('blab', OUTCOME_LABELS.blab, action.outcomeFilter === 'blab')}
              ${optionHtml('free sugar lump', OUTCOME_LABELS['free sugar lump'], action.outcomeFilter === 'free sugar lump')}
              ${optionHtml('clot', OUTCOME_LABELS.clot, action.outcomeFilter === 'clot')}
              ${optionHtml('ruin', OUTCOME_LABELS.ruin, action.outcomeFilter === 'ruin')}
              ${optionHtml('cursed finger', OUTCOME_LABELS['cursed finger'], action.outcomeFilter === 'cursed finger')}
            </optgroup>
            ${optionHtml('other', 'Other / non-useful (any non-useful outcome)', action.outcomeFilter === 'other')}
          </select>
        </div>
        <div class="param-row">
          <label for="modify-action-order">Which one</label>
          <select id="modify-action-order" data-action-id="${actionId}" data-action-field="order">
            ${optionHtml('oldest', 'Oldest matching', action.order === 'oldest')}
            ${optionHtml('newest', 'Newest matching', action.order === 'newest')}
          </select>
        </div>
        <p class="action-note">Clicks the <strong>${esc(clickFilterLabel(action.cookieType, action.outcomeFilter, action.order))}</strong>. Fails if no onscreen cookie matches. Clicking consumes the cookie and reduces the onscreen count. Specific spawned outcomes can be targeted individually (so a Frenzy can be chosen separately from a Lucky in the middle of the onscreen list); <strong>Other / non-useful</strong> is a wildcard over all non-useful cookies. Clicking a spawned non-useful buff cookie still activates that buff (so Stretch Time no longer fizzles), whereas a starting "Other" cookie grants no active buff.</p>`;
        case 'change-towers': {
            const amountValue = Number.isFinite(action.amount) ? String(action.amount) : '';
            return `<div class="param-row">
          <label for="modify-action-towers">New tower count</label>
          <input id="modify-action-towers" type="number" min="0" step="1" data-action-id="${actionId}" data-action-field="amount" value="${esc(amountValue)}" inputmode="numeric" />
        </div>
        <p class="action-note">Sets the tower count immediately and waits for the next 5-frame max-magic update (5 frames at a tick, 1–4 at a non-tick; no time passes if the count is unchanged). Magic clamps to the new maximum at the update. Exceeding the metamax set above fails.</p>`;
        }
        case 'change-season':
            return `<div class="param-row">
          <label for="modify-action-season">Season</label>
          <select id="modify-action-season" data-action-id="${actionId}" data-action-field="season">
            ${SEASON_OPTIONS.map((o) => optionHtml(o.value, o.label, o.value === action.season)).join('')}
          </select>
        </div>
        <p class="action-note">Instant and free. Valentine's adds one extra RNG draw during golden-cookie initialisation (a texture roll), shifting FtHoF outcomes. It affects direct FtHoF at cast time and GFD-selected FtHoF at resolve time.</p>`;
        case 'change-auras':
            return `<div class="param-row">
          <label for="modify-action-auras">Dragon auras</label>
          <select id="modify-action-auras" data-action-id="${actionId}" data-action-field="auras">
            ${AURA_OPTIONS.map((o) => optionHtml(o.value, o.label, o.value === action.auras)).join('')}
          </select>
        </div>
        <p class="action-note">Instant and free. ${esc(renderAuraNote(action.auras))} Two aura slots, fully trained dragon assumed (so Reality Bending contributes 0.1× Supreme Intellect).</p>`;
    }
}
function renderRouteSection(plan) {
    const seedSpecified = state.start.seed.trim() !== '';
    const actionCount = state.rows.reduce((total, row) => total + row.actions.length, 0);
    const problemActions = new Set();
    for (const problem of state.result?.problems ?? []) {
        if (problem.scope === 'action' && problem.actionIndex !== undefined) {
            problemActions.add(problem.actionIndex);
        }
    }
    const table = seedSpecified && plan
        ? `<div class="route-table-wrap">
          <table class="route-table">
            <caption class="sr-only">Route planner. Each row is a planned cast count with live state on the left and predictions or planned actions on the right.</caption>
            <thead>
              <tr><th scope="col">Cast / state</th><th scope="col">Prediction / planned actions</th></tr>
            </thead>
            <tbody>${plan.rows
            .map((rowPlan) => renderRouteRow(rowPlan, state.selectedRowId === rowPlan.row.id, problemActions))
            .join('')}</tbody>
          </table>
        </div>
        <div class="route-row-tools">
          <button type="button" class="btn btn-small btn-ghost" id="remove-last-row" data-click="remove-last-row" ${state.rows.length <= 1 ? 'disabled' : ''}>Remove last row</button>
          <span class="route-row-tools-note">Only the last row can be removed.</span>
        </div>`
        : `<p class="empty-note route-seed-note">Enter a game seed above to see the route table and live predictions.</p>`;
    return `<section class="panel" id="route-section" aria-labelledby="route-heading">
    <div class="panel-head">
      <div>
        <h2 id="route-heading"><span class="step-num">2</span> Route</h2>
        <p class="hint">Each row is one planner slot. The top row starts at the current all-time cast count; a cast is always the last action in its row. Click a right cell to open the tools, where adding a cast in a slot advances the route to the next cast count. Empty cells show live Default and Valentine's FtHoF predictions. Rows below a slot that did not advance are marked unreached and are reported by Check route if they contain actions.</p>
      </div>
      <span class="count-pill">${state.rows.length} row${state.rows.length === 1 ? '' : 's'} · ${actionCount} action${actionCount === 1 ? '' : 's'}</span>
    </div>

    ${table}

    <div class="route-footer">
      <button type="button" class="btn btn-primary btn-large" data-click="check">Check route</button>
      <button type="button" class="btn btn-ghost" data-click="clear-route">Clear route</button>
      <span class="route-footer-note">Runs entirely in your browser against the v2.058 model.</span>
    </div>

    <div class="route-transfer" role="group" aria-label="Save and share this route">
      <span class="route-transfer-label">Save &amp; share</span>
      <button type="button" class="btn btn-small" data-click="export-code">Export code</button>
      <button type="button" class="btn btn-small" data-click="import-code">Import code</button>
      <span class="route-transfer-status" id="route-transfer-status" role="status" aria-live="polite"></span>
    </div>
  </section>`;
}
function renderAddPopover(rowPlan) {
    const hasCast = rowHasCast(rowPlan.row);
    const bubbles = ACTION_TYPES.map((actionType) => {
        const isCast = actionType.type === 'cast';
        const disabled = isCast && hasCast;
        return `<button type="button" class="add-bubble ${actionTypeClass(actionType.type)}" id="add-action-${actionType.type}" data-click="add-action-bubble" data-action-type="${actionType.type}" ${disabled ? 'disabled' : ''}>
      <span class="add-bubble-plus" aria-hidden="true">+</span>
      <span>${esc(actionType.label)}</span>
    </button>`;
    }).join('');
    return `<div class="toolbar-popover" id="route-add-popover" role="dialog" aria-label="Add an action">
    <div class="popover-head">
      <h3>Add action</h3>
      <span class="popover-sub">Row ${rowPlan.index + 1} · cast #${Number.isFinite(rowPlan.nominalCastCount) ? rowPlan.nominalCastCount : '?'}</span>
    </div>
    <p class="popover-hint">Click a bubble to add that action. Non-cast actions are inserted before a cast; a cast is always last and only one cast fits per cell.</p>
    <div class="add-bubbles">${bubbles}</div>
  </div>`;
}
function renderModifyPopover(rowPlan, selectedActionId) {
    if (rowPlan.actions.length === 0) {
        return `<div class="toolbar-popover" id="route-modify-popover" role="dialog" aria-label="Modify current actions">
      <div class="popover-head"><h3>Modify current actions</h3></div>
      <p class="popover-hint">This cell has no actions yet. Add one first.</p>
    </div>`;
    }
    const picker = rowPlan.actions
        .map((actionPlan, index) => {
        const active = actionPlan.entry.id === selectedActionId;
        return `<button type="button" class="picker-chip ${actionTypeClass(actionPlan.entry.action.type)}${active ? ' is-active' : ''}" id="modify-pick-${actionPlan.entry.id}" data-click="pick-modify-action" data-action-id="${actionPlan.entry.id}" aria-pressed="${active}">
        <span class="picker-index" aria-hidden="true">${index + 1}</span>
        <span>${esc(chipActionText(actionPlan.entry.action))}</span>
      </button>`;
    })
        .join('');
    const selectedPlan = selectedActionId === null
        ? null
        : rowPlan.actions.find((actionPlan) => actionPlan.entry.id === selectedActionId) ?? null;
    const editor = selectedPlan
        ? `<div class="modify-editor">
        <div class="modify-editor-head">
          <h4>Action ${rowPlan.actions.indexOf(selectedPlan) + 1} parameters</h4>
          <span class="popover-sub">${esc(actionLabel(selectedPlan.entry.action))}</span>
        </div>
        ${renderActionEditor(selectedPlan.entry)}
      </div>`
        : `<p class="popover-hint">Select an action above to open its parameter tooltip.</p>`;
    return `<div class="toolbar-popover" id="route-modify-popover" role="dialog" aria-label="Modify current actions">
    <div class="popover-head">
      <h3>Modify current actions</h3>
      <span class="popover-sub">Row ${rowPlan.index + 1} · cast #${Number.isFinite(rowPlan.nominalCastCount) ? rowPlan.nominalCastCount : '?'}</span>
    </div>
    <div class="modify-picker" role="group" aria-label="Actions in order">${picker}</div>
    ${editor}
  </div>`;
}
function renderRouteToolbar(plan) {
    if (!plan || !plan.rows.some((rowPlan) => rowPlan.row.id === state.selectedRowId))
        return '';
    const rowPlan = plan.rows.find((rowPlan) => rowPlan.row.id === state.selectedRowId);
    const hasActions = rowPlan.actions.length > 0;
    const selectedActionExists = state.modifyActionId !== null &&
        rowPlan.actions.some((actionPlan) => actionPlan.entry.id === state.modifyActionId);
    const modifyActionId = selectedActionExists ? state.modifyActionId : null;
    const panel = state.toolbarPanel;
    const armed = state.armedTool;
    const armedHint = armed === 'delete'
        ? 'Click an action in this cell to delete it.'
        : armed === 'swap-left'
            ? 'Click an action to swap it with the action to its left.'
            : armed === 'swap-right'
                ? 'Click an action to swap it with the action to its right.'
                : '';
    const notice = state.toolbarNotice ?? armedHint;
    const castLabel = Number.isFinite(rowPlan.nominalCastCount)
        ? `cast #${rowPlan.nominalCastCount}`
        : 'cast #?';
    return `<section class="route-toolbar" id="route-toolbar" role="region" aria-label="Selected cell tools">
    <div class="route-toolbar-inner">
      ${panel === 'add' ? renderAddPopover(rowPlan) : ''}
      ${panel === 'modify' ? renderModifyPopover(rowPlan, modifyActionId) : ''}
      <div class="route-toolbar-head">
        <span class="route-toolbar-title">Row ${rowPlan.index + 1} · ${esc(castLabel)}</span>
        <span class="route-toolbar-note" role="status" aria-live="polite">${notice ? esc(notice) : `Editing cell ${rowPlan.index + 1}.`}</span>
      </div>
      <div class="route-toolbar-buttons">
        <button type="button" class="btn btn-small route-tool-btn" id="route-toolbar-add" data-click="toolbar-add-toggle" aria-expanded="${panel === 'add'}" aria-controls="route-add-popover" aria-haspopup="dialog">Add action</button>
        <button type="button" class="btn btn-small route-tool-btn" id="route-toolbar-modify" data-click="toolbar-modify-toggle" aria-expanded="${panel === 'modify'}" aria-controls="route-modify-popover" aria-haspopup="dialog" ${hasActions ? '' : 'disabled'}>Modify current actions</button>
        <button type="button" class="icon-btn route-tool-icon" id="route-toolbar-delete" data-click="arm-tool" data-tool="delete" aria-label="Delete an action" aria-pressed="${armed === 'delete'}" title="Delete: click an action in this cell" ${hasActions ? '' : 'disabled'}>${iconSvg('delete')}</button>
        <button type="button" class="icon-btn route-tool-icon" id="route-toolbar-swap-left" data-click="arm-tool" data-tool="swap-left" aria-label="Swap an action with the action to its left" aria-pressed="${armed === 'swap-left'}" title="Swap with left: click an action in this cell" ${hasActions ? '' : 'disabled'}>${iconSvg('left')}</button>
        <button type="button" class="icon-btn route-tool-icon" id="route-toolbar-swap-right" data-click="arm-tool" data-tool="swap-right" aria-label="Swap an action with the action to its right" aria-pressed="${armed === 'swap-right'}" title="Swap with right: click an action in this cell" ${hasActions ? '' : 'disabled'}>${iconSvg('right')}</button>
        <button type="button" class="icon-btn route-toolbar-close" id="route-toolbar-close" data-click="toolbar-close" aria-label="Close cell tools" title="Close">${iconSvg('close')}</button>
      </div>
    </div>
  </section>`;
}
// ---------------------------------------------------------------------------
// Rendering: result
// ---------------------------------------------------------------------------
function statusInfo(result) {
    if (result.status === 'WORKING') {
        return {
            className: 'working',
            badge: 'WORKING',
            title: 'Route is valid',
            description: `The route can be performed as stated and yields exactly the expected useful buffs: ${formatUsefulCounts(result.actual)} (${result.actualTotal} total).`,
        };
    }
    const hard = result.problems.some((p) => p.scope !== 'result');
    if (!result.startSummary) {
        return {
            className: 'failing',
            badge: 'FAILING',
            title: 'Start state is invalid',
            description: 'Fix the start-state problems below, then check the route again.',
        };
    }
    if (!hard) {
        return {
            className: 'failing',
            badge: 'FAILING',
            title: 'Useful buffs do not match the expectation',
            description: `The route can be performed, but it gained ${formatUsefulCounts(result.actual)} (${result.actualTotal} total) instead of ${formatUsefulCounts(result.expected)} (${result.expectedTotal} total).`,
        };
    }
    return {
        className: 'failing',
        badge: 'FAILING',
        title: 'Route cannot be completed as stated',
        description: 'One or more actions cannot be performed as written, or the useful buffs do not match. Every detected problem is listed below with its action.',
    };
}
function renderProblemItem(problem) {
    let where = 'Result';
    let link = '';
    if (problem.scope === 'start') {
        where = 'Start state';
    }
    else if (problem.scope === 'action' && problem.actionIndex !== undefined) {
        where = `Action ${problem.actionIndex}${problem.actionLabel ? ` — ${problem.actionLabel}` : ''}`;
        link = `<a class="problem-link" href="#action-${problem.actionIndex}" data-click="scroll-action" data-index="${problem.actionIndex}">${esc(where)}</a>`;
    }
    else if (problem.scope === 'result') {
        where = 'Expected useful buffs';
    }
    return `<li class="problem-item">
    <div class="problem-where">${link || esc(where)}</div>
    <div class="problem-message">${esc(problem.message)}</div>
  </li>`;
}
function renderProblems(result) {
    if (result.problems.length === 0)
        return '';
    return `<div class="problems">
    <h3><span aria-hidden="true">⚠</span> ${result.problems.length} problem${result.problems.length === 1 ? '' : 's'}</h3>
    <ol class="problem-list">${result.problems.map(renderProblemItem).join('')}</ol>
  </div>`;
}
function buffRow(label, expected, actual, isTotal = false) {
    const match = expected === actual;
    return `<tr class="${isTotal ? 'total-row' : ''}">
    <th scope="row">${esc(label)}</th>
    <td class="num">${expected}</td>
    <td class="num">${actual}</td>
    <td class="match-cell"><span class="match ${match ? 'match-ok' : 'match-bad'}">${match ? '✓' : '✗'}</span></td>
  </tr>`;
}
function renderBuffTable(result) {
    return `<div class="result-section">
    <h3>Useful buffs</h3>
    <div class="table-scroll buff-table-scroll" tabindex="0" role="region" aria-label="Useful buffs table">
      <table class="buff-table">
        <thead>
          <tr><th scope="col">Buff</th><th scope="col">Expected</th><th scope="col">Actual</th><th scope="col">Match</th></tr>
        </thead>
        <tbody>
          ${buffRow('Click Frenzy (CF)', result.expected.cf, result.actual.cf)}
          ${buffRow('Building Special (BS)', result.expected.bs, result.actual.bs)}
          ${buffRow('Elder Frenzy (EF)', result.expected.ef, result.actual.ef)}
          ${buffRow('Total', result.expectedTotal, result.actualTotal, true)}
        </tbody>
      </table>
    </div>
    <p class="table-note">Buffs are counted when a golden/wrath cookie is clicked. Spawned-but-unclicked cookies do not count.</p>
  </div>`;
}
function statHtml(label, value, wide = false) {
    return `<div class="stat${wide ? ' stat-wide' : ''}">
    <span class="stat-label">${esc(label)}</span>
    <span class="stat-value">${value}</span>
  </div>`;
}
function renderFinalState(result) {
    const f = result.finalState;
    if (!f)
        return '';
    const onscreenContent = f.onscreen.length
        ? `<div class="chip-list">${f.onscreen
            .map((c) => `<span class="cookie-chip cookie-${c.type}${c.usefulKind ? ` cookie-useful` : ''}">${esc(c.label)}</span>`)
            .join('')}</div>`
        : 'none';
    const pendingContent = f.pendingGfds.length
        ? `<div class="chip-list">${f.pendingGfds
            .map((p) => `<span class="cookie-chip pending-chip">GFD #${p.seq}: ${esc(p.spellName)} — resolves f${p.dueFrame}</span>`)
            .join('')}</div>`
        : 'none';
    const buffsContent = f.activeBuffs.length
        ? `<div class="chip-list">${f.activeBuffs.map((b) => `<span class="buff-chip">${esc(b)}</span>`).join('')}</div>`
        : 'none';
    return `<div class="result-section">
    <h3>Final state</h3>
    <div class="stat-grid">
      ${statHtml('Frame', `f${f.frame}`)}
      ${statHtml('Magic / max', `${esc(formatMagic(f.magic))} / ${f.magicM}`)}
      ${statHtml('Towers', `${f.towerCount} (level ${f.towerLevel}, metamax ${f.metamax})`)}
      ${statHtml('All-time casts', `${f.spellsCastTotal}${result.startSummary ? ` (started at ${result.startSummary.startingCastCount})` : ''}`)}
      ${statHtml('Sugar-lump refills', `${f.refillsUsed} / ${f.maxRefills ?? MAX_SUGAR_LUMP_REFILLS}`)}
      ${statHtml('Season', esc(seasonLabel(f.season)))}
      ${statHtml('Auras', esc(auraLabel(f.auras)))}
      <div class="stat stat-wide"><span class="stat-label">Onscreen cookies (${f.onscreen.length})</span><div class="stat-value${f.onscreen.length ? '' : ' muted'}">${onscreenContent}</div></div>
      <div class="stat stat-wide"><span class="stat-label">Pending GFD resolves (${f.pendingGfds.length})</span><div class="stat-value${f.pendingGfds.length ? '' : ' muted'}">${pendingContent}</div></div>
      <div class="stat stat-wide"><span class="stat-label">Active buffs (no expiry tracking)</span><div class="stat-value${f.activeBuffs.length ? '' : ' muted'}">${buffsContent}</div></div>
    </div>
  </div>`;
}
function renderUsefulEvents(result) {
    if (result.usefulEvents.length === 0) {
        return `<div class="result-section">
      <h3>Useful buffs gained</h3>
      <p class="empty-note">No useful buffs were gained by clicking cookies.</p>
    </div>`;
    }
    const rows = result.usefulEvents
        .map((ev) => {
        const kindClass = ev.buff === 'cf' ? 'cf' : ev.buff === 'bs' ? 'bs' : 'ef';
        return `<li class="useful-event">
        <span class="buff-chip useful-${kindClass}">${esc(USEFUL_SHORT[ev.buff])} — ${esc(USEFUL_BUFF_NAMES[ev.buff])}</span>
        <span class="useful-detail">from <strong>${esc(ev.cookieLabel)}</strong>${ev.cookieSource === 'starting' ? ' (starting cookie)' : ' (spawned)'} · <a href="#action-${ev.actionIndex}" data-click="scroll-action" data-index="${ev.actionIndex}">action ${ev.actionIndex}</a> · frame ${ev.frame}</span>
      </li>`;
    })
        .join('');
    return `<div class="result-section">
    <h3>Useful buffs gained</h3>
    <ul class="useful-event-list">${rows}</ul>
  </div>`;
}
function stepRow(step) {
    const hasProblem = step.problems.length > 0;
    const frames = step.frameStart === step.frameEnd ? `f${step.frameStart}` : `f${step.frameStart} → f${step.frameEnd}`;
    const problemMark = hasProblem
        ? '<span class="step-problem-mark" title="This action has a problem"><span aria-hidden="true">⚠</span><span class="sr-only">Problem: </span></span> '
        : '';
    return `<tr class="${hasProblem ? 'step-problem' : ''}">
    <td class="num"><a href="#action-${step.index}" data-click="scroll-action" data-index="${step.index}">${step.index}</a></td>
    <td class="step-action">${problemMark}${esc(step.label)}</td>
    <td class="num">${frames}</td>
    <td class="num">${esc(formatMagic(step.magicBefore))} → ${esc(formatMagic(step.magicAfter))}</td>
    <td class="num">${step.magicMBefore} → ${step.magicMAfter}</td>
    <td class="num">${step.towersBefore} → ${step.towersAfter}</td>
    <td class="num">${step.castCountBefore} → ${step.castCountAfter}</td>
    <td class="num">${step.onscreenBefore} → ${step.onscreenAfter}</td>
    <td class="num">${step.pendingBefore} → ${step.pendingAfter}</td>
  </tr>`;
}
function renderSteps(result) {
    if (result.steps.length === 0) {
        return `<details class="subdetails">
      <summary>Action summary (0 actions)</summary>
      <p class="empty-note">The route has no actions.</p>
    </details>`;
    }
    return `<details class="subdetails" open>
    <summary>Action summary (${result.steps.length} action${result.steps.length === 1 ? '' : 's'})</summary>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Action summary table, scrolls horizontally">
      <table class="steps-table">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Action</th>
            <th scope="col">Frames</th>
            <th scope="col">Magic</th>
            <th scope="col">Max magic</th>
            <th scope="col">Towers</th>
            <th scope="col">Casts</th>
            <th scope="col">Onscreen</th>
            <th scope="col">Pending</th>
          </tr>
        </thead>
        <tbody>${result.steps.map(stepRow).join('')}</tbody>
      </table>
    </div>
  </details>`;
}
function traceEventHtml(event) {
    const tone = event.tone ?? 'neutral';
    return `<li class="trace-event trace-${tone}">
    <div class="trace-meta">
      <span class="chip frame-chip">f${event.frame}</span>
      ${event.actionIndex !== undefined ? `<span class="chip action-chip">action ${event.actionIndex}</span>` : ''}
      <span class="chip kind-chip kind-${esc(event.kind)}">${esc(event.kind)}</span>
    </div>
    <div class="trace-content">
      <strong>${esc(event.title)}</strong>
      ${event.detail ? `<p>${esc(event.detail)}</p>` : ''}
    </div>
  </li>`;
}
function renderTrace(result) {
    return `<details class="subdetails" ${result.status === 'FAILING' ? 'open' : ''}>
    <summary>Simulation trace (${result.events.length} event${result.events.length === 1 ? '' : 's'})</summary>
    <ol class="trace-list">${result.events.map(traceEventHtml).join('')}</ol>
  </details>`;
}
function renderResultContext(result) {
    const s = result.startSummary;
    if (!s)
        return '';
    return `<div class="result-context">
    <span><strong>Seed</strong> <code>${esc(s.seed)}</code></span>
    <span><strong>Start cast count</strong> <code>${s.startingCastCount}</code></span>
    <span><strong>Level</strong> ${s.towerLevel}</span>
    <span><strong>Metamax</strong> ${s.metamax}</span>
    <span><strong>Initial towers</strong> ${s.initialTowerCount}</span>
    <span><strong>Initial magic</strong> ${esc(formatMagic(s.initialMagic))} / ${s.initialMagicM}</span>
    <span><strong>Expected</strong> CF ${s.expected.cf} · BS ${s.expected.bs} · EF ${s.expected.ef}</span>
  </div>`;
}
function renderResultPanel(result) {
    const info = statusInfo(result);
    const hasSimulation = Boolean(result.startSummary);
    return `<section class="panel result-panel" aria-labelledby="result-heading">
    <div class="status-banner status-${info.className}">
      <div class="status-badge">${info.badge}</div>
      <div class="status-text">
        <h2 id="result-heading" tabindex="-1">${esc(info.title)}</h2>
        <p>${esc(info.description)}</p>
      </div>
    </div>
    ${renderResultContext(result)}
    ${renderProblems(result)}
    ${hasSimulation ? `<div class="result-columns">${renderBuffTable(result)}${renderFinalState(result)}</div>` : ''}
    ${hasSimulation ? renderUsefulEvents(result) : ''}
    ${hasSimulation ? renderSteps(result) : ''}
    ${hasSimulation ? renderTrace(result) : ''}
    ${hasSimulation && result.pendingGfds.length > 0
        ? `<p class="pending-note">Route ended with ${result.pendingGfds.length} unresolved GFD resolve${result.pendingGfds.length === 1 ? '' : 's'}. Pending GFDs at route end are allowed and were not resolved.</p>`
        : ''}
  </section>`;
}
function renderResultPlaceholder() {
    return `<section class="panel result-placeholder">
    <div class="placeholder-mark" aria-hidden="true">✓</div>
    <div>
      <h2>Result</h2>
      <p>Press <strong>Check route</strong> to simulate the route. You will get <strong>WORKING</strong> or <strong>FAILING</strong>, the detected problems with action numbers, expected vs actual useful buffs, and a frame-by-frame trace.</p>
    </div>
  </section>`;
}
function refreshResultRegionDom() {
    const region = document.getElementById('result-region');
    if (region) {
        region.innerHTML = state.result ? renderResultPanel(state.result) : renderResultPlaceholder();
    }
}
/**
 * Re-render the route table and result without replacing the focused form
 * control. Used while typing so the browser keeps the caret in the input.
 */
function refreshRouteDom(opts = {}) {
    const seedSpecified = state.start.seed.trim() !== '';
    const plan = seedSpecified ? computeRoutePlan() : null;
    const routeSection = document.getElementById('route-section');
    if (routeSection) {
        const holder = document.createElement('div');
        holder.innerHTML = renderRouteSection(plan);
        const next = holder.firstElementChild;
        if (next)
            routeSection.replaceWith(next);
    }
    if (opts.toolbar)
        refreshToolbarDom(plan);
    root.querySelector('.app-shell')?.classList.toggle('has-route-toolbar', Boolean(root.querySelector('.route-toolbar')));
    refreshResultRegionDom();
}
function refreshToolbarDom(plan) {
    const existing = root.querySelector('.route-toolbar');
    const html = renderRouteToolbar(plan);
    if (existing) {
        if (html) {
            const holder = document.createElement('div');
            holder.innerHTML = html;
            const next = holder.firstElementChild;
            if (next)
                existing.replaceWith(next);
        }
        else {
            existing.remove();
        }
    }
    else if (html) {
        root.querySelector('.app-shell')?.insertAdjacentHTML('beforeend', html);
    }
}
function updateModifyPickerLabel(entry) {
    const picker = document.getElementById(`modify-pick-${entry.id}`);
    const spans = picker?.querySelectorAll('span');
    const label = spans && spans.length > 1 ? spans[spans.length - 1] : null;
    if (label)
        label.textContent = chipActionText(entry.action);
}
function renderAssumptions() {
    return `<details class="panel assumptions" data-role="assumptions"${state.assumptionsOpen ? ' open' : ''}>
    <summary>
      <span>Model &amp; assumptions</span>
      <span class="summary-note">${ASSUMPTIONS.length} notes — timing, RNG, refunds, buffs</span>
    </summary>
    <div class="assumptions-body">
      <p class="hint">The checker is a deterministic model of Cookie Clicker v2.058 (the source in <code>cookieclicker-src/</code>) and the FtHoF Planner v6.1 guide. It runs entirely in your browser; no game state leaves the page.</p>
      <ol class="assumption-list">${ASSUMPTIONS.map((a) => `<li>${esc(a)}</li>`).join('')}</ol>
      <p class="hint">Key mechanics: <code>Math.seedrandom(seed + "/" + spellsCastTotal)</code>; 30 fps; max magic updated every 5 frames; GFD resolves 30 frames after cast; SI cost ×0.90 / fail ×1.10; SI+RB cost ×0.89 / fail ×1.11; valentines adds one RNG draw. Useful buffs are counted only when clicked.</p>
    </div>
  </details>`;
}
// ---------------------------------------------------------------------------
// Full render
// ---------------------------------------------------------------------------
function exampleOptions() {
    const groups = [
        { label: 'Working examples', examples: EXAMPLES.filter((e) => e.name.startsWith('Working')) },
        { label: 'Failing examples', examples: EXAMPLES.filter((e) => e.name.startsWith('Failing')) },
    ];
    return `<option value="">Load an example route…</option>${groups
        .map((g) => `<optgroup label="${esc(g.label)}">${g.examples
        .map((e) => optionHtml(e.id, e.name, e.id === state.selectedExample))
        .join('')}</optgroup>`)
        .join('')}`;
}
function selectedExampleDescription() {
    if (!state.selectedExample)
        return '';
    const example = getExample(state.selectedExample);
    return example ? `<strong>${esc(example.name)}</strong> — ${esc(example.description)}` : '';
}
function renderApp() {
    const seedSpecified = state.start.seed.trim() !== '';
    const plan = seedSpecified ? computeRoutePlan() : null;
    const toolbarOpen = plan !== null && plan.rows.some((rowPlan) => rowPlan.row.id === state.selectedRowId);
    return `<div class="app-shell${toolbarOpen ? ' has-route-toolbar' : ''}">
    <header class="app-header">
      <div class="app-title">
        <h1>Grimoire Route Checker</h1>
        <p class="subtitle">Validate a Cookie Clicker Grimoire route against a game seed and starting cast count — with the exact seeded outcomes, magic math and GFD timing.</p>
      </div>
      <span class="version-pill">Cookie Clicker v2.058 model</span>
    </header>

    <div class="toolbar panel">
      <div class="toolbar-group">
        <label for="example-select" class="toolbar-label">Examples</label>
        <select id="example-select" data-role="example">${exampleOptions()}</select>
      </div>
      <div class="toolbar-actions">
        <button type="button" class="btn btn-primary" data-click="check">Check route</button>
        <button type="button" class="btn btn-ghost" data-click="clear-route">Clear route</button>
      </div>
      <p class="example-caption" id="example-caption">${selectedExampleDescription()}</p>
    </div>

    <main class="main-stack">
      ${renderStartSection()}
      ${renderRouteSection(plan)}
      <section id="result-region" aria-live="polite">${state.result ? renderResultPanel(state.result) : renderResultPlaceholder()}</section>
      ${renderAssumptions()}
    </main>

    <footer class="app-footer">
      <p>Grimoire Route Checker · deterministic offline simulation of Cookie Clicker v2.058 · built with TypeScript and no UI framework.</p>
      <p class="footer-small">Not affiliated with Orteil / Dashnet. Seed-based predictions are only as accurate as the model's documented assumptions.</p>
    </footer>
    ${renderRouteToolbar(plan)}
  </div>`;
}
function cssEscape(value) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
        return CSS.escape(value);
    return value.replace(/["\\]/g, '\\$&');
}
function render(opts = {}) {
    const active = document.activeElement instanceof HTMLElement && root.contains(document.activeElement)
        ? document.activeElement
        : null;
    // Restore focus by stable id / data attribute so re-rendering on a select,
    // checkbox, action move or example load doesn't drop keyboard users to <body>.
    let restoreSelector = opts.focusSelector ?? null;
    if (!restoreSelector && active) {
        if (active.id) {
            restoreSelector = `#${cssEscape(active.id)}`;
        }
        else if (active.dataset.startField) {
            restoreSelector = `[data-start-field="${cssEscape(active.dataset.startField)}"]`;
        }
    }
    const scrollY = window.scrollY;
    root.innerHTML = renderApp();
    window.scrollTo(0, scrollY);
    if (state.scrollToResult) {
        state.scrollToResult = false;
        const region = document.getElementById('result-region');
        region?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (opts.focusResult) {
        const heading = document.getElementById('result-heading');
        if (heading)
            heading.focus({ preventScroll: true });
    }
    else if (restoreSelector) {
        const el = root.querySelector(restoreSelector);
        el?.focus({ preventScroll: true });
    }
}
// ---------------------------------------------------------------------------
// State mutation helpers
// ---------------------------------------------------------------------------
function resetSelectedExample() {
    state.selectedExample = '';
    const select = document.getElementById('example-select');
    if (select)
        select.value = '';
    const caption = document.getElementById('example-caption');
    if (caption)
        caption.textContent = '';
}
function runCheck() {
    const plan = computeRoutePlan();
    state.result = withReachabilityProblems(plan);
    state.scrollToResult = true;
    // Checking is a click outside any nested tooltip: close the tooltip but keep
    // the selected cell and its sticky toolbar open.
    state.toolbarPanel = null;
    render({ focusResult: true });
}
function loadExampleById(id) {
    const example = getExample(id);
    if (!example)
        return;
    state.start = configToStartForm(example.config);
    state.nextRowId = 1;
    state.nextActionId = 1;
    state.rows = rowsFromFlatActions(example.route);
    state.selectedExample = id;
    state.selectedRowId = null;
    state.modifyActionId = null;
    state.toolbarPanel = null;
    state.armedTool = null;
    state.toolbarNotice = null;
    state.result = withReachabilityProblems(computeRoutePlan());
    state.scrollToResult = true;
    render();
}
// ---------------------------------------------------------------------------
// Persistence, export codes and import prompts
// ---------------------------------------------------------------------------
const STORAGE_KEY = 'grimoire-route-checker:state';
const STORAGE_VERSION = 2;
const EXPORT_CODE_PREFIX = 'GRC2.';
const START_STRING_FIELDS = [
    'seed',
    'startingCastCount',
    'towerLevel',
    'metamax',
    'initialTowerCount',
    'initialMagic',
    'expectedCf',
    'expectedBs',
    'expectedEf',
];
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isOneOf(value, allowed) {
    return typeof value === 'string' && allowed.includes(value);
}
function cloneStartForm(start) {
    return {
        ...start,
        startingCookies: start.startingCookies.map((cookie) => ({ ...cookie })),
    };
}
function normalizeStartForm(raw) {
    if (!isRecord(raw))
        return null;
    const base = defaultStart();
    const start = defaultStart();
    for (const field of START_STRING_FIELDS) {
        const value = raw[field];
        if (typeof value === 'string') {
            start[field] = value;
        }
        else if (value === undefined) {
            start[field] = base[field];
        }
        else {
            return null;
        }
    }
    const diBuff = raw.diBuff;
    if (diBuff === undefined)
        start.diBuff = base.diBuff;
    else if (isOneOf(diBuff, ['none', 'adept', 'inept']))
        start.diBuff = diBuff;
    else
        return null;
    const otherActiveBuffs = raw.otherActiveBuffs;
    if (otherActiveBuffs === undefined)
        start.otherActiveBuffs = base.otherActiveBuffs;
    else if (typeof otherActiveBuffs === 'boolean')
        start.otherActiveBuffs = otherActiveBuffs;
    else
        return null;
    const dragonflightActive = raw.dragonflightActive;
    if (dragonflightActive === undefined)
        start.dragonflightActive = base.dragonflightActive;
    else if (typeof dragonflightActive === 'boolean')
        start.dragonflightActive = dragonflightActive;
    else
        return null;
    const startingCookies = raw.startingCookies;
    if (startingCookies === undefined) {
        start.startingCookies = [];
    }
    else if (!Array.isArray(startingCookies)) {
        return null;
    }
    else {
        for (const rawCookie of startingCookies) {
            if (!isRecord(rawCookie))
                return null;
            const type = rawCookie.type;
            if (type !== 'golden' && type !== 'wrath')
                return null;
            const allowed = STARTING_OUTCOME_OPTIONS[type].map((option) => option.value);
            if (!isOneOf(rawCookie.outcome, allowed))
                return null;
            start.startingCookies.push({ type, outcome: rawCookie.outcome });
        }
    }
    return start;
}
function isOutcomeFilter(value) {
    return (value === 'any' ||
        (typeof value === 'string' && Object.prototype.hasOwnProperty.call(OUTCOME_LABELS, value)));
}
function normalizeAction(raw) {
    if (!isRecord(raw))
        return null;
    switch (raw.type) {
        case 'cast':
            if (typeof raw.spell !== 'string' ||
                !Object.prototype.hasOwnProperty.call(SPELLS, raw.spell)) {
                return null;
            }
            return { type: 'cast', spell: raw.spell };
        case 'gfd-resolve':
            return { type: 'gfd-resolve' };
        case 'gfd-skip':
            return { type: 'gfd-skip' };
        case 'refill-magic':
            return { type: 'refill-magic' };
        case 'click-onscreen': {
            const cookieType = raw.cookieType;
            if (cookieType !== 'any' && cookieType !== 'golden' && cookieType !== 'wrath')
                return null;
            const outcomeFilter = raw.outcomeFilter;
            if (!isOutcomeFilter(outcomeFilter))
                return null;
            const order = raw.order;
            if (order !== 'oldest' && order !== 'newest')
                return null;
            return { type: 'click-onscreen', cookieType, outcomeFilter, order };
        }
        case 'change-towers': {
            // The UI stores an unparsable/empty tower count as NaN; JSON cannot
            // represent NaN, so export it as null and restore it as NaN.
            const value = raw.amount;
            let amount;
            if (value === null || value === undefined) {
                amount = Number.NaN;
            }
            else if (typeof value === 'number') {
                amount = Number.isFinite(value) ? value : Number.NaN;
            }
            else if (typeof value === 'string') {
                const parsed = value.trim() === '' ? Number.NaN : Number(value);
                amount = Number.isFinite(parsed) ? parsed : Number.NaN;
            }
            else {
                return null;
            }
            return { type: 'change-towers', amount };
        }
        case 'change-season': {
            const season = raw.season;
            if (!isOneOf(season, SEASON_OPTIONS.map((option) => option.value)))
                return null;
            return { type: 'change-season', season };
        }
        case 'change-auras': {
            const auras = raw.auras;
            if (!isOneOf(auras, AURA_OPTIONS.map((option) => option.value)))
                return null;
            return { type: 'change-auras', auras };
        }
        default:
            return null;
    }
}
function normalizeSnapshot(raw) {
    if (!isRecord(raw) || raw.version !== STORAGE_VERSION)
        return null;
    const start = normalizeStartForm(raw.start);
    if (!start)
        return null;
    if (!Array.isArray(raw.rows) || raw.rows.length === 0)
        return null;
    const rows = [];
    for (const rawRow of raw.rows) {
        if (!Array.isArray(rawRow))
            return null;
        const actions = [];
        for (let index = 0; index < rawRow.length; index += 1) {
            const action = normalizeAction(rawRow[index]);
            if (!action)
                return null;
            // A cast must be the last action in its cell (and therefore one cast max).
            if (action.type === 'cast' && index !== rawRow.length - 1)
                return null;
            actions.push(action);
        }
        rows.push(actions);
    }
    return {
        start,
        rows,
        selectedExample: typeof raw.selectedExample === 'string' ? raw.selectedExample : '',
        checked: typeof raw.checked === 'boolean' ? raw.checked : false,
        assumptionsOpen: typeof raw.assumptionsOpen === 'boolean' ? raw.assumptionsOpen : false,
    };
}
function snapshotState() {
    return {
        start: cloneStartForm(state.start),
        rows: state.rows.map((row) => row.actions.map((entry) => cloneAction(entry.action))),
        selectedExample: state.selectedExample,
        checked: state.result !== null,
        assumptionsOpen: state.assumptionsOpen,
    };
}
function applySnapshot(snapshot) {
    state.start = cloneStartForm(snapshot.start);
    state.nextActionId = 1;
    state.nextRowId = 1;
    state.rows = snapshot.rows.map((actions) => ({
        id: state.nextRowId++,
        actions: actions.map((action) => ({
            id: state.nextActionId++,
            action: cloneAction(action),
        })),
    }));
    state.selectedExample =
        snapshot.selectedExample && getExample(snapshot.selectedExample)
            ? snapshot.selectedExample
            : '';
    state.assumptionsOpen = snapshot.assumptionsOpen;
    state.scrollToResult = false;
    // Selection and the sticky toolbar are intentionally not restored on reload.
    state.selectedRowId = null;
    state.modifyActionId = null;
    state.toolbarPanel = null;
    state.armedTool = null;
    state.toolbarNotice = null;
    // Recompute the result on restore/import instead of storing the (large and
    // version-specific) simulation result in the saved state or export code.
    state.result = snapshot.checked ? withReachabilityProblems(computeRoutePlan()) : null;
}
function savePersistedState() {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, ...snapshotState() }));
    }
    catch {
        // Storage can be unavailable or full (private mode, quota). The app still
        // works; only refresh-time restoration is lost.
    }
}
function restorePersistedState() {
    try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        if (!stored)
            return;
        let parsed;
        try {
            parsed = JSON.parse(stored);
        }
        catch {
            window.localStorage.removeItem(STORAGE_KEY);
            return;
        }
        const snapshot = normalizeSnapshot(parsed);
        if (snapshot)
            applySnapshot(snapshot);
        else
            window.localStorage.removeItem(STORAGE_KEY);
    }
    catch {
        // Ignore unreadable storage and keep the defaults.
    }
}
function encodeBase64Url(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1)
        binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeBase64Url(encoded) {
    try {
        const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
        const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1)
            bytes[i] = binary.charCodeAt(i);
        return new TextDecoder().decode(bytes);
    }
    catch {
        return null;
    }
}
function encodeExportCode() {
    return `${EXPORT_CODE_PREFIX}${encodeBase64Url(JSON.stringify({ version: STORAGE_VERSION, ...snapshotState() }))}`;
}
function parseExportCode(code) {
    const compact = code.replace(/\s+/g, '');
    if (!compact)
        return null;
    const payload = compact.startsWith(EXPORT_CODE_PREFIX)
        ? compact.slice(EXPORT_CODE_PREFIX.length)
        : compact;
    const json = decodeBase64Url(payload);
    if (json === null)
        return null;
    try {
        return normalizeSnapshot(JSON.parse(json));
    }
    catch {
        return null;
    }
}
async function copyTextToClipboard(text) {
    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            return true;
        }
    }
    catch {
        // Permission denied or an insecure context; use the selection fallback.
    }
    const helper = document.createElement('textarea');
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let copied = false;
    try {
        helper.value = text;
        helper.setAttribute('readonly', '');
        helper.setAttribute('aria-hidden', 'true');
        helper.style.position = 'fixed';
        helper.style.top = '0';
        helper.style.left = '0';
        helper.style.opacity = '0';
        helper.style.pointerEvents = 'none';
        document.body.appendChild(helper);
        helper.focus();
        helper.select();
        helper.setSelectionRange(0, helper.value.length);
        copied = document.execCommand('copy');
    }
    catch {
        copied = false;
    }
    finally {
        helper.remove();
        previousFocus?.focus({ preventScroll: true });
    }
    return copied;
}
function setTransferStatus(message, tone = '') {
    const status = document.getElementById('route-transfer-status');
    if (!status)
        return;
    status.textContent = message;
    status.dataset.tone = tone;
}
function removeDialog(dialog) {
    try {
        if (dialog.open) {
            if (typeof dialog.close === 'function')
                dialog.close();
            else
                dialog.removeAttribute('open');
        }
    }
    catch {
        // ignore
    }
    dialog.remove();
}
function focusImportCodeButton() {
    root.querySelector('[data-click="import-code"]')?.focus({ preventScroll: true });
}
function openImportDialog() {
    document
        .querySelectorAll('dialog[data-role="transfer-dialog"]')
        .forEach((existing) => removeDialog(existing));
    const dialog = document.createElement('dialog');
    dialog.className = 'code-dialog';
    dialog.dataset.role = 'transfer-dialog';
    dialog.setAttribute('aria-labelledby', 'transfer-dialog-title');
    dialog.innerHTML = `<div class="code-dialog-body">
      <h2 id="transfer-dialog-title">Import route code</h2>
      <p class="hint">Paste an exported code to restore the start state, route and check result. This replaces the current route.</p>
      <label class="sr-only" for="import-code-input">Exported route code</label>
      <textarea id="import-code-input" class="code-input" rows="4" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="GRC2.…"></textarea>
      <p class="code-dialog-error" id="import-code-error" role="alert" hidden></p>
      <div class="code-dialog-actions">
        <button type="button" class="btn btn-ghost" data-dialog-action="cancel">Cancel</button>
        <button type="button" class="btn btn-primary" data-dialog-action="import">Import route</button>
      </div>
    </div>`;
    document.body.appendChild(dialog);
    try {
        if (typeof dialog.showModal === 'function')
            dialog.showModal();
        else
            dialog.setAttribute('open', '');
    }
    catch {
        dialog.setAttribute('open', '');
    }
    const input = dialog.querySelector('#import-code-input');
    const error = dialog.querySelector('#import-code-error');
    const showError = (message) => {
        if (!error)
            return;
        error.textContent = message;
        error.hidden = false;
    };
    const close = () => {
        removeDialog(dialog);
        focusImportCodeButton();
    };
    dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        close();
    });
    dialog.addEventListener('click', (event) => {
        const button = event.target?.closest('[data-dialog-action]');
        if (!button)
            return;
        const action = button.dataset.dialogAction;
        if (action === 'cancel') {
            close();
            return;
        }
        if (action !== 'import')
            return;
        const code = input?.value ?? '';
        if (code.trim() === '') {
            showError('Paste an exported route code first.');
            input?.focus();
            return;
        }
        const snapshot = parseExportCode(code);
        if (!snapshot) {
            showError('That code could not be read. Paste the full code produced by Export code.');
            input?.focus();
            return;
        }
        removeDialog(dialog);
        applySnapshot(snapshot);
        render({ focusSelector: '[data-click="import-code"]' });
        setTransferStatus('Route imported.', 'success');
        savePersistedState();
    });
    input?.addEventListener('keydown', (event) => {
        // Codes are single-line; Enter (or Ctrl/Cmd+Enter) confirms, Shift+Enter
        // still inserts a newline for pasted multi-line chunks.
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            dialog.querySelector('[data-dialog-action="import"]')?.click();
        }
    });
    input?.focus();
}
function openExportDialog(code) {
    document
        .querySelectorAll('dialog[data-role="transfer-dialog"]')
        .forEach((existing) => removeDialog(existing));
    const dialog = document.createElement('dialog');
    dialog.className = 'code-dialog';
    dialog.dataset.role = 'transfer-dialog';
    dialog.setAttribute('aria-labelledby', 'transfer-dialog-title');
    dialog.innerHTML = `<div class="code-dialog-body">
      <h2 id="transfer-dialog-title">Export code</h2>
      <p class="hint">Automatic copying was blocked. Select the code below and copy it manually.</p>
      <label class="sr-only" for="export-code-output">Exported route code</label>
      <textarea id="export-code-output" class="code-input" rows="4" readonly spellcheck="false">${esc(code)}</textarea>
      <div class="code-dialog-actions">
        <button type="button" class="btn btn-ghost" data-dialog-action="close">Close</button>
      </div>
    </div>`;
    document.body.appendChild(dialog);
    try {
        if (typeof dialog.showModal === 'function')
            dialog.showModal();
        else
            dialog.setAttribute('open', '');
    }
    catch {
        dialog.setAttribute('open', '');
    }
    const output = dialog.querySelector('#export-code-output');
    const close = () => {
        removeDialog(dialog);
        root.querySelector('[data-click="export-code"]')?.focus({ preventScroll: true });
    };
    dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        close();
    });
    dialog.addEventListener('click', (event) => {
        const button = event.target?.closest('[data-dialog-action]');
        if (button?.dataset.dialogAction === 'close')
            close();
    });
    output?.focus();
    output?.select();
}
function handleExportCode() {
    const code = encodeExportCode();
    const showManualCopy = () => {
        setTransferStatus('Copy failed — copy the code from the dialog.', 'error');
        openExportDialog(code);
    };
    void copyTextToClipboard(code).then((copied) => {
        if (copied) {
            setTransferStatus('Exported code copied to clipboard.', 'success');
            return;
        }
        showManualCopy();
    }, showManualCopy);
}
// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------
function clearToolbarState() {
    state.selectedRowId = null;
    state.modifyActionId = null;
    state.toolbarPanel = null;
    state.armedTool = null;
    state.toolbarNotice = null;
}
/** Close only the nested Add/Modify tooltip, leaving the selected cell intact. */
function closeToolbarPanelDom(focusToggle = false) {
    const panel = state.toolbarPanel;
    if (panel === null)
        return;
    state.toolbarPanel = null;
    root.querySelector('.toolbar-popover')?.remove();
    document.getElementById('route-toolbar-add')?.setAttribute('aria-expanded', 'false');
    document
        .getElementById('route-toolbar-modify')
        ?.setAttribute('aria-expanded', 'false');
    if (focusToggle) {
        document
            .getElementById(panel === 'add' ? 'route-toolbar-add' : 'route-toolbar-modify')
            ?.focus({ preventScroll: true });
    }
}
function rowCastOrderValid(row) {
    const castIndexes = row.actions
        .map((entry, index) => (entry.action.type === 'cast' ? index : -1))
        .filter((index) => index !== -1);
    return castIndexes.length <= 1 && (castIndexes.length === 0 || castIndexes[0] === row.actions.length - 1);
}
function applyArmedTool(row, actionIndex) {
    const entry = row.actions[actionIndex];
    if (!entry)
        return;
    const tool = state.armedTool;
    if (!tool)
        return;
    if (tool === 'delete') {
        row.actions.splice(actionIndex, 1);
        if (state.modifyActionId === entry.id)
            state.modifyActionId = null;
        state.armedTool = null;
        state.toolbarNotice = null;
        state.result = null;
        resetSelectedExample();
        render({ focusSelector: `#plan-cell-${row.id}` });
        return;
    }
    const neighborIndex = tool === 'swap-left' ? actionIndex - 1 : actionIndex + 1;
    if (neighborIndex < 0 || neighborIndex >= row.actions.length) {
        state.armedTool = null;
        state.toolbarNotice = 'There is no action to swap with on that side.';
        render();
        return;
    }
    const neighbor = row.actions[neighborIndex];
    row.actions[actionIndex] = neighbor;
    row.actions[neighborIndex] = entry;
    if (!rowCastOrderValid(row)) {
        row.actions[actionIndex] = entry;
        row.actions[neighborIndex] = neighbor;
        state.armedTool = null;
        state.toolbarNotice = 'That swap would put a cast before another action. Casts must stay last.';
        render();
        return;
    }
    state.armedTool = null;
    state.toolbarNotice = null;
    state.result = null;
    resetSelectedExample();
    render({ focusSelector: `#plan-cell-${row.id}` });
}
function clearRoute() {
    state.nextRowId = 1;
    state.nextActionId = 1;
    state.rows = [
        { id: state.nextRowId++, actions: [] },
        { id: state.nextRowId++, actions: [] },
    ];
    state.selectedExample = '';
    state.result = null;
    state.scrollToResult = false;
    clearToolbarState();
    render({ focusSelector: '#example-select' });
}
function handleClick(event) {
    const target = event.target?.closest('[data-click]');
    if (!target)
        return;
    const action = target.dataset.click;
    switch (action) {
        case 'check':
            runCheck();
            return;
        case 'clear-route':
            clearRoute();
            return;
        case 'select-cell': {
            const rowId = Number(target.dataset.rowId);
            const rowIndex = findRowIndex(rowId);
            if (rowIndex === -1)
                return;
            state.selectedRowId = rowId;
            state.modifyActionId = null;
            state.toolbarPanel = null;
            state.armedTool = null;
            state.toolbarNotice = null;
            if (rowIndex === state.rows.length - 1) {
                state.rows.push(createRowForm());
                resetSelectedExample();
                state.result = null;
            }
            render();
            return;
        }
        case 'action-chip': {
            const actionId = Number(target.dataset.actionId);
            const rowId = Number(target.dataset.rowId);
            const location = findActionById(actionId);
            if (!location || location.row.id !== rowId)
                return;
            if (state.armedTool && state.selectedRowId === rowId) {
                applyArmedTool(location.row, location.actionIndex);
                return;
            }
            state.selectedRowId = rowId;
            state.armedTool = null;
            state.toolbarNotice = null;
            state.toolbarPanel = 'modify';
            state.modifyActionId = actionId;
            render();
            return;
        }
        case 'toolbar-add-toggle': {
            if (state.selectedRowId === null || findRowIndex(state.selectedRowId) === -1)
                return;
            state.armedTool = null;
            state.toolbarNotice = null;
            if (state.toolbarPanel === 'add') {
                state.toolbarPanel = null;
            }
            else {
                state.toolbarPanel = 'add';
                state.modifyActionId = null;
            }
            render();
            return;
        }
        case 'toolbar-modify-toggle': {
            const row = state.rows.find((item) => item.id === state.selectedRowId);
            if (!row || row.actions.length === 0)
                return;
            state.armedTool = null;
            state.toolbarNotice = null;
            if (state.toolbarPanel === 'modify') {
                state.toolbarPanel = null;
            }
            else {
                state.toolbarPanel = 'modify';
                if (state.modifyActionId === null ||
                    !row.actions.some((entry) => entry.id === state.modifyActionId)) {
                    state.modifyActionId = null;
                }
            }
            render();
            return;
        }
        case 'pick-modify-action': {
            const actionId = Number(target.dataset.actionId);
            const location = findActionById(actionId);
            if (!location || location.row.id !== state.selectedRowId)
                return;
            state.toolbarPanel = 'modify';
            state.modifyActionId = actionId;
            render();
            return;
        }
        case 'add-action-bubble': {
            const type = target.dataset.actionType;
            const row = state.rows.find((item) => item.id === state.selectedRowId);
            if (!type || !(type in ACTION_TYPE_LABEL) || !row)
                return;
            if (type === 'cast' && rowHasCast(row))
                return;
            const entry = { id: state.nextActionId++, action: defaultAction(type) };
            if (type === 'cast') {
                row.actions.push(entry);
            }
            else {
                const castIndex = row.actions.findIndex((item) => item.action.type === 'cast');
                if (castIndex === -1)
                    row.actions.push(entry);
                else
                    row.actions.splice(castIndex, 0, entry);
            }
            state.modifyActionId = null;
            state.armedTool = null;
            state.toolbarNotice = null;
            state.result = null;
            resetSelectedExample();
            render();
            return;
        }
        case 'arm-tool': {
            const tool = target.dataset.tool;
            const row = state.rows.find((item) => item.id === state.selectedRowId);
            if (!tool || !row || row.actions.length === 0)
                return;
            state.toolbarPanel = null;
            state.modifyActionId = null;
            state.armedTool = state.armedTool === tool ? null : tool;
            state.toolbarNotice = null;
            render();
            return;
        }
        case 'toolbar-close': {
            const rowId = state.selectedRowId;
            clearToolbarState();
            render({ focusSelector: rowId ? `#plan-cell-${rowId}` : undefined });
            return;
        }
        case 'remove-last-row': {
            if (state.rows.length <= 1)
                return;
            const removed = state.rows.pop();
            if (state.selectedRowId === removed.id) {
                const newLast = state.rows[state.rows.length - 1];
                state.selectedRowId = newLast.id;
                state.modifyActionId = null;
            }
            state.toolbarPanel = null;
            state.armedTool = null;
            state.toolbarNotice = null;
            state.result = null;
            resetSelectedExample();
            const selectedRowId = state.selectedRowId;
            render({
                focusSelector: selectedRowId !== null ? `#plan-cell-${selectedRowId}` : '#remove-last-row',
            });
            return;
        }
        case 'add-start-cookie': {
            const type = target.dataset.cookieType === 'wrath' ? 'wrath' : 'golden';
            state.start.startingCookies.push({ type, outcome: 'other' });
            resetSelectedExample();
            state.result = null;
            render({ focusSelector: `#cookie-${state.start.startingCookies.length - 1}-type` });
            return;
        }
        case 'remove-start-cookie': {
            const index = Number(target.dataset.index);
            if (!Number.isInteger(index) || index < 0 || index >= state.start.startingCookies.length) {
                return;
            }
            state.start.startingCookies.splice(index, 1);
            resetSelectedExample();
            state.result = null;
            const nextIndex = Math.min(index, state.start.startingCookies.length - 1);
            const focusSelector = state.start.startingCookies.length > 0
                ? `#cookie-${nextIndex}-type`
                : '[data-click="add-start-cookie"][data-cookie-type="golden"]';
            render({ focusSelector });
            return;
        }
        case 'scroll-action': {
            event.preventDefault();
            const index = Number(target.dataset.index);
            const chip = document.getElementById(`action-${index}`);
            if (chip) {
                chip.scrollIntoView({ behavior: 'smooth', block: 'center' });
                chip.classList.add('flash');
                window.setTimeout(() => chip.classList.remove('flash'), 1400);
                chip.focus({ preventScroll: true });
            }
            return;
        }
        case 'export-code':
            handleExportCode();
            return;
        case 'import-code':
            openImportDialog();
            return;
        default:
            return;
    }
}
function handleInput(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement))
        return;
    if (!(target instanceof HTMLInputElement))
        return;
    if (target.type === 'checkbox')
        return; // handled on change
    const startField = target.dataset.startField;
    if (startField) {
        const value = target.value;
        switch (startField) {
            case 'seed':
            case 'startingCastCount':
            case 'towerLevel':
            case 'metamax':
            case 'initialTowerCount':
            case 'initialMagic':
            case 'expectedCf':
            case 'expectedBs':
            case 'expectedEf':
                state.start[startField] = value;
                break;
            default:
                return;
        }
        resetSelectedExample();
        state.result = null;
        if (state.start.seed.trim() === '')
            clearToolbarState();
        // Target only the derived DOM so this start-state input keeps focus and
        // its caret position while the numbers are typed (no backwards input).
        updateStartHints();
        refreshRouteDom({ toolbar: true });
        return;
    }
    const actionIdRaw = target.dataset.actionId;
    const actionField = target.dataset.actionField;
    if (actionIdRaw !== undefined && actionField === 'amount') {
        const location = findActionById(Number(actionIdRaw));
        if (!location || location.entry.action.type !== 'change-towers')
            return;
        const raw = target.value.trim();
        location.entry.action.amount = raw === '' ? Number.NaN : Number(raw);
        resetSelectedExample();
        state.result = null;
        // Leave the toolbar (and its focused number input) in place; only the
        // table chip, result placeholder and picker label need refreshing.
        refreshRouteDom({ toolbar: false });
        updateModifyPickerLabel(location.entry);
        return;
    }
}
function handleChange(event) {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement))
        return;
    // Examples
    if (target instanceof HTMLSelectElement && target.dataset.role === 'example') {
        const id = target.value;
        if (id)
            loadExampleById(id);
        else {
            state.selectedExample = '';
            state.result = null;
            render();
        }
        return;
    }
    // Start fields
    const startField = target.dataset.startField;
    if (startField) {
        if (target instanceof HTMLInputElement && target.type === 'checkbox') {
            state.start[startField] = target.checked;
        }
        else if (target instanceof HTMLSelectElement && startField === 'diBuff') {
            state.start.diBuff = target.value;
        }
        else {
            return;
        }
        resetSelectedExample();
        state.result = null;
        if (state.start.seed.trim() === '')
            clearToolbarState();
        render();
        return;
    }
    // Starting onscreen cookie rows
    const cookieIndexRaw = target.dataset.cookieIndex;
    if (cookieIndexRaw !== undefined) {
        const index = Number(cookieIndexRaw);
        const cookie = state.start.startingCookies[index];
        if (!cookie)
            return;
        const field = target.dataset.cookieField;
        if (field === 'type') {
            cookie.type = target.value === 'wrath' ? 'wrath' : 'golden';
            const allowed = STARTING_OUTCOME_OPTIONS[cookie.type].map((o) => o.value);
            if (!allowed.includes(cookie.outcome))
                cookie.outcome = 'other';
        }
        else if (field === 'outcome') {
            cookie.outcome = target.value;
        }
        else {
            return;
        }
        resetSelectedExample();
        state.result = null;
        render();
        return;
    }
    // Modify-toolbar action parameters
    const actionIdRaw = target.dataset.actionId;
    if (actionIdRaw !== undefined) {
        const location = findActionById(Number(actionIdRaw));
        if (!location)
            return;
        const field = target.dataset.actionField;
        const action = location.entry.action;
        if (action.type === 'cast' && field === 'spell') {
            action.spell = target.value;
        }
        else if (action.type === 'click-onscreen') {
            if (field === 'cookieType')
                action.cookieType = target.value;
            else if (field === 'outcomeFilter')
                action.outcomeFilter = target.value;
            else if (field === 'order')
                action.order = target.value;
            else
                return;
        }
        else if (action.type === 'change-season' && field === 'season') {
            action.season = target.value;
        }
        else if (action.type === 'change-auras' && field === 'auras') {
            action.auras = target.value;
        }
        else {
            return;
        }
        resetSelectedExample();
        state.result = null;
        render();
        return;
    }
}
// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
// Restore before the first render so a refresh brings back the start state,
// route, check result and disclosure state.
restorePersistedState();
root.addEventListener('click', (event) => {
    handleClick(event);
    savePersistedState();
});
root.addEventListener('input', (event) => {
    handleInput(event);
    savePersistedState();
});
root.addEventListener('change', (event) => {
    handleChange(event);
    savePersistedState();
});
root.addEventListener('keydown', (event) => {
    const target = event.target;
    if ((event.key === 'Enter' || event.key === ' ') &&
        target instanceof HTMLElement &&
        target.matches('[data-click="select-cell"]')) {
        event.preventDefault();
        target.click();
    }
});
root.addEventListener('toggle', (event) => {
    const el = event.target;
    if (el instanceof HTMLDetailsElement && el.dataset.role === 'assumptions') {
        state.assumptionsOpen = el.open;
        savePersistedState();
    }
}, true);
// Nested tooltips (Add/Modify) close on an outside click or Escape, while the
// sticky toolbar itself stays open until its explicit Close button. The click
// target is checked by its original ancestry, so this still works after the
// root click handler has re-rendered the table.
document.addEventListener('click', (event) => {
    if (state.toolbarPanel === null)
        return;
    const target = event.target;
    if (!target)
        return;
    if (target.closest('.toolbar-popover') ||
        target.closest('[data-click="toolbar-add-toggle"]') ||
        target.closest('[data-click="toolbar-modify-toggle"]') ||
        target.closest('[data-click="action-chip"]')) {
        return;
    }
    state.armedTool = null;
    state.toolbarNotice = null;
    closeToolbarPanelDom();
});
document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape')
        return;
    if (document.querySelector('dialog[open]'))
        return;
    if (state.toolbarPanel !== null) {
        closeToolbarPanelDom(true);
    }
    else if (state.armedTool !== null) {
        state.armedTool = null;
        state.toolbarNotice = null;
        render();
        savePersistedState();
    }
});
render();
// Keep localStorage populated from the very first load (including defaults),
// so a refresh always restores exactly what is on screen.
savePersistedState();
// If the inline boot fallback was shown because the module loaded slowly, hide it.
const bootError = document.getElementById('boot-error');
if (bootError)
    bootError.hidden = true;
//# sourceMappingURL=app.js.map