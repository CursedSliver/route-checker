import {
  ASSUMPTIONS,
  AURA_OPTIONS,
  FPS,
  GFD_POOL_ORDER,
  OUTCOME_LABELS,
  SEASON_OPTIONS,
  SPELLS,
  SPELL_ORDER,
  STARTING_OUTCOME_OPTIONS,
  auraMultSI,
  autoTowerCountForMagic,
  computeMagicM,
  doesBackfire,
  drawFtHoFOutcome,
  formatMagic,
  getFailChance,
  getSpellCost,
  seededRandomForCast,
  simulateRoute,
  towerCountForMagicM,
  type ActionType,
  type AuraConfig,
  type ClickOrder,
  type ClickOutcomeFilter,
  type CookieType,
  type DiBuff,
  type FinalState,
  type Problem,
  type RouteAction,
  type RouteResult,
  type Season,
  type SpellId,
  type StartConfig,
  type StartingOutcome,
  type StartingCookieInput,
  type StepSummary,
  type TraceEvent,
  type UsefulCounts,
} from '../core/index.js';
import {
  actionLabel,
  auraLabel,
  clickFilterLabel,
  formatStandardForm,
  formatUsefulCounts,
  outcomeShort,
  seasonLabel,
} from '../core/labels.js';

// ---------------------------------------------------------------------------
// UI state
// ---------------------------------------------------------------------------

interface StartForm {
  seed: string;
  startingCastCount: string;
  towerLevel: string;
  metamax: string;
  initialTowerCount: string;
  initialMagic: string;
  expectedCf: string;
  expectedBs: string;
  expectedEf: string;
  diBuff: DiBuff;
  otherActiveBuffs: boolean;
  dragonflightActive: boolean;
  startingCookies: StartingCookieInput[];
}

interface ActionForm {
  id: number;
  action: RouteAction;
}

interface RowForm {
  id: number;
  actions: ActionForm[];
}

type ToolbarPanel = 'add' | 'modify' | null;
type ArmedTool = 'delete' | 'swap-left' | 'swap-right';

interface AppState {
  start: StartForm;
  rows: RowForm[];
  result: RouteResult | null;
  nextActionId: number;
  nextRowId: number;
  /** The right cell currently showing the sticky tools; null closes them. */
  selectedRowId: number | null;
  /** The action shown in the Modify parameter editor, if any. */
  modifyActionId: number | null;
  toolbarPanel: ToolbarPanel;
  armedTool: ArmedTool | null;
  toolbarNotice: string | null;
  /** After a render, scroll the result into view. */
  scrollToResult: boolean;
  /** Persist the Model & assumptions disclosure across re-renders. */
  assumptionsOpen: boolean;
  /** The last committed tower level, used to recompute split inputs. */
  committedTowerLevel: string;
  /** Whether the Modify popover's help box is open. */
  modifyInfoOpen: boolean;
}

interface RowPlan {
  row: RowForm;
  index: number;
  nominalCastCount: number;
  before: RouteResult;
  after: RouteResult;
  actions: ActionPlan[];
  /** True when the simulated route reaches this row at its nominal cast count. */
  reachable: boolean;
  actualCastCount: number | null;
  startValid: boolean;
}

interface ActionPlan {
  entry: ActionForm;
  /** 1-based position across the flattened route (matches result action indexes). */
  flatIndex: number;
  step?: StepSummary;
  events: TraceEvent[];
}

interface RoutePlan {
  rows: RowPlan[];
  result: RouteResult;
  startValid: boolean;
  startingCastCount: number | null;
}

const ACTION_TYPES: readonly { type: ActionType; label: string }[] = [
  { type: 'cast', label: 'Cast spell' },
  { type: 'gfd-resolve', label: 'GFD resolve (oldest pending)' },
  { type: 'gfd-skip', label: 'GFD skip (clear pending resolves)' },
  { type: 'refill-magic', label: 'Refill magic (+100, sugar lump)' },
  { type: 'click-onscreen', label: 'Click onscreen cookie' },
  { type: 'change-towers', label: 'Change tower count' },
  { type: 'wait', label: 'Wait frames' },
  { type: 'change-season', label: 'Change season' },
  { type: 'change-auras', label: 'Change dragon auras' },
];

const ACTION_TYPE_LABEL: Readonly<Record<ActionType, string>> = Object.fromEntries(
  ACTION_TYPES.map((a) => [a.type, a.label]),
) as Record<ActionType, string>;

function defaultStart(): StartForm {
  return {
    seed: '',
    startingCastCount: '',
    towerLevel: '',
    metamax: '',
    initialTowerCount: '',
    initialMagic: '',
    expectedCf: '',
    expectedBs: '',
    expectedEf: '',
    diBuff: 'none',
    otherActiveBuffs: false,
    dragonflightActive: false,
    startingCookies: [],
  };
}

function defaultAction(type: ActionType): RouteAction {
  switch (type) {
    case 'cast':
      return { type: 'cast', spell: 'fthof', zeroFrames: false };
    case 'gfd-resolve':
      return { type: 'gfd-resolve' };
    case 'gfd-skip':
      return { type: 'gfd-skip' };
    case 'refill-magic':
      return { type: 'refill-magic' };
    case 'click-onscreen':
      return {
        type: 'click-onscreen',
        outcomeFilter: 'any',
        spawnedOnly: false,
      };
    case 'change-towers':
      return { type: 'change-towers', amount: 12, auto: true };
    case 'wait':
      return { type: 'wait', frames: 1 };
    case 'change-season':
      return { type: 'change-season', season: 'valentines' };
    case 'change-auras':
      return { type: 'change-auras', auras: 'si_rb' };
  }
}

function cloneAction(action: RouteAction): RouteAction {
  return { ...action };
}

function makeState(): AppState {
  return {
    start: defaultStart(),
    rows: [
      { id: 1, actions: [] },
      { id: 2, actions: [] },
    ],
    result: null,
    nextActionId: 1,
    nextRowId: 3,
    selectedRowId: null,
    modifyActionId: null,
    toolbarPanel: null,
    armedTool: null,
    toolbarNotice: null,
    scrollToResult: false,
    assumptionsOpen: false,
    committedTowerLevel: '1',
    modifyInfoOpen: false,
  };
}

const state: AppState = makeState();

const rootElement = document.getElementById('app');
if (!rootElement) throw new Error('Missing #app element');
const root: HTMLElement = rootElement;

// ---------------------------------------------------------------------------
// Formatting / DOM helpers
// ---------------------------------------------------------------------------

const ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

function numOrNaN(value: string): number {
  const trimmed = value.trim();
  if (trimmed === '') return Number.NaN;
  return Number(trimmed);
}

function numOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return Number(trimmed);
}

function expectedNum(value: string): number {
  const trimmed = value.trim();
  if (trimmed === '') return 0;
  return Number(trimmed);
}

function optionHtml(value: string, label: string, selected: boolean): string {
  return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
}

function fieldHtml(opts: {
  id: string;
  label: string;
  control: string;
  /** Explanatory text shown on hover instead of inline under the control. */
  hint?: string;
  className?: string;
  fieldId?: string;
}): string {
  const tooltip = opts.hint ? ` data-tooltip="${esc(opts.hint)}"` : '';
  const fieldId = opts.fieldId ? ` id="${esc(opts.fieldId)}"` : '';
  return `<div class="field ${opts.className ?? ''}"${fieldId}${tooltip}>
    <label for="${esc(opts.id)}">${esc(opts.label)}</label>
    ${opts.control}
  </div>`;
}

/** Borderless inline checkbox (CF/EF expectations and active-buff flags). */
function inlineCheckboxHtml(opts: {
  id: string;
  field: string;
  label: string;
  checked: boolean;
  hint: string;
}): string {
  return `<label class="inline-item inline-check" data-tooltip="${esc(opts.hint)}">
    <input type="checkbox" id="${esc(opts.id)}" data-start-field="${esc(opts.field)}" ${opts.checked ? 'checked' : ''} />
    <span>${esc(opts.label)}</span>
  </label>`;
}

/** Borderless inline label + control on the same line. */
function inlineControlHtml(opts: {
  id: string;
  label: string;
  control: string;
  hint: string;
}): string {
  return `<div class="inline-item inline-control" data-tooltip="${esc(opts.hint)}">
    <label for="${esc(opts.id)}">${esc(opts.label)}</label>
    ${opts.control}
  </div>`;
}

// ---------------------------------------------------------------------------
// Tooltips
// ---------------------------------------------------------------------------

let tooltipElement: HTMLElement | null = null;
let activeTooltipTarget: HTMLElement | null = null;
let hoveredTooltipTarget: HTMLElement | null = null;
let shiftHeldForTooltips = false;

function ensureTooltipElement(): HTMLElement {
  if (tooltipElement && tooltipElement.isConnected) return tooltipElement;
  const el = document.createElement('div');
  el.id = 'app-tooltip';
  el.className = 'app-tooltip';
  el.setAttribute('role', 'tooltip');
  el.hidden = true;
  document.body.appendChild(el);
  tooltipElement = el;
  return el;
}

function hideTooltip(): void {
  activeTooltipTarget = null;
  if (tooltipElement) tooltipElement.hidden = true;
}

function positionTooltip(target: HTMLElement): void {
  const tip = ensureTooltipElement();
  const gap = 8;
  const viewportPadding = 10;
  const targetRect = target.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  let left = targetRect.left;
  if (left + tipRect.width > window.innerWidth - viewportPadding) {
    left = window.innerWidth - viewportPadding - tipRect.width;
  }
  left = Math.max(viewportPadding, left);
  let top = targetRect.bottom + gap;
  if (top + tipRect.height > window.innerHeight - viewportPadding) {
    const above = targetRect.top - gap - tipRect.height;
    top = above >= viewportPadding ? above : Math.max(viewportPadding, window.innerHeight - viewportPadding - tipRect.height);
  }
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function showTooltip(target: HTMLElement): void {
  if (shiftHeldForTooltips) return;
  const html = target.getAttribute('data-tooltip');
  if (!html) return;
  const tip = ensureTooltipElement();
  tip.innerHTML = html;
  tip.hidden = false;
  activeTooltipTarget = target;
  positionTooltip(target);
}

function refreshTooltipContent(): void {
  if (!activeTooltipTarget || shiftHeldForTooltips) return;
  if (!activeTooltipTarget.isConnected) {
    hideTooltip();
    return;
  }
  const html = activeTooltipTarget.getAttribute('data-tooltip');
  if (!html) {
    hideTooltip();
    return;
  }
  const tip = ensureTooltipElement();
  tip.innerHTML = html;
  tip.hidden = false;
  positionTooltip(activeTooltipTarget);
}

function tooltipTargetFrom(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element ? node.closest<HTMLElement>('[data-tooltip]') : null;
}

function initTooltips(): void {
  ensureTooltipElement();
  document.addEventListener('pointerover', (event) => {
    const target = tooltipTargetFrom(event.target);
    if (!target) return;
    hoveredTooltipTarget = target;
    showTooltip(target);
  });
  document.addEventListener('pointerout', (event) => {
    const target = tooltipTargetFrom(event.target);
    if (!target) return;
    const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (related && target.contains(related)) return;
    if (hoveredTooltipTarget === target) hoveredTooltipTarget = null;
    if (activeTooltipTarget === target) hideTooltip();
  });
  document.addEventListener('pointerdown', () => hideTooltip(), true);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Shift') return;
    shiftHeldForTooltips = true;
    hideTooltip();
  });
  document.addEventListener('keyup', (event) => {
    if (event.key !== 'Shift') return;
    shiftHeldForTooltips = false;
    if (hoveredTooltipTarget?.isConnected) showTooltip(hoveredTooltipTarget);
  });
  window.addEventListener('blur', () => {
    shiftHeldForTooltips = false;
    hoveredTooltipTarget = null;
    hideTooltip();
  });
  const reposition = (): void => {
    if (activeTooltipTarget) positionTooltip(activeTooltipTarget);
  };
  window.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);
}

// ---------------------------------------------------------------------------
// Useful buff display helpers
// ---------------------------------------------------------------------------

function usefulYesNo(count: number): string {
  return count > 0 ? 'YES' : 'NO';
}

function usefulValue(key: 'cf' | 'bs' | 'ef', count: number): string {
  return key === 'bs' ? String(count) : usefulYesNo(count);
}

function usefulConclusion(counts: UsefulCounts): string {
  return `CF ${usefulYesNo(counts.cf)} · BS ${counts.bs} · EF ${usefulYesNo(counts.ef)}`;
}

// ---------------------------------------------------------------------------
// Start form -> StartConfig
// ---------------------------------------------------------------------------

function buildStartConfig(start: StartForm): StartConfig {
  return {
    seed: start.seed,
    startingCastCount: numOrNaN(start.startingCastCount),
    towerLevel: numOrNaN(start.towerLevel),
    metamax: numOrNaN(start.metamax),
    initialTowerCount: numOrNull(start.initialTowerCount),
    initialMagic: numOrNull(start.initialMagic),
    expected: {
      cf: expectedNum(start.expectedCf) > 0 ? 1 : 0,
      bs: expectedNum(start.expectedBs),
      ef: expectedNum(start.expectedEf) > 0 ? 1 : 0,
    },
    diBuff: start.diBuff,
    otherActiveBuffs: start.otherActiveBuffs,
    dragonflightActive: start.dragonflightActive,
    startingCookies: start.startingCookies.map((c) => ({ ...c })),
  };
}

function startTowerLevel(): number {
  return numOrNaN(state.start.towerLevel);
}

function startMetamax(): number {
  return numOrNaN(state.start.metamax);
}

/** Effective initial tower count (blank means metamax). */
function startInitialTowers(): number {
  const raw = state.start.initialTowerCount.trim();
  return raw === '' ? startMetamax() : Number(raw);
}

function magicMText(towers: number, level: number): string {
  if (!Number.isInteger(towers) || towers < 0) return '';
  if (!Number.isInteger(level) || level < 1) return '';
  return String(computeMagicM(towers, level));
}

function metamaxMagicText(): string {
  return magicMText(startMetamax(), startTowerLevel());
}

function initialTowersMagicText(): string {
  return magicMText(startInitialTowers(), startTowerLevel());
}

function createRowForm(): RowForm {
  return { id: state.nextRowId++, actions: [] };
}

function rowHasCast(row: RowForm): boolean {
  return row.actions.some((entry) => entry.action.type === 'cast');
}

function findRowIndex(rowId: number): number {
  return state.rows.findIndex((row) => row.id === rowId);
}

function findActionById(
  actionId: number,
): { row: RowForm; rowIndex: number; actionIndex: number; entry: ActionForm } | null {
  for (let rowIndex = 0; rowIndex < state.rows.length; rowIndex += 1) {
    const row = state.rows[rowIndex]!;
    const actionIndex = row.actions.findIndex((entry) => entry.id === actionId);
    if (actionIndex !== -1) {
      return { row, rowIndex, actionIndex, entry: row.actions[actionIndex]! };
    }
  }
  return null;
}


/**
 * Simulate the row plan. The prefix state before each row gives its cast count,
 * magic, towers and reachability. The last prefix result is the full route.
 */
function computeRoutePlan(): RoutePlan {
  const config = buildStartConfig(state.start);
  const initial = simulateRoute(config, []);
  const startCountRaw = numOrNaN(state.start.startingCastCount);
  const startingCastCount = Number.isFinite(startCountRaw) ? startCountRaw : null;
  const startValid = Boolean(initial.startSummary);

  let before = initial;
  let flatCount = 0;
  const flat: RouteAction[] = [];
  const rows: RowPlan[] = state.rows.map((row, index) => {
    const nominalCastCount =
      startingCastCount !== null ? startingCastCount + index : Number.NaN;
    const actualCastCount = before.finalState?.spellsCastTotal ?? null;
    const reachable =
      startValid &&
      Number.isFinite(nominalCastCount) &&
      actualCastCount === nominalCastCount;
    let after = before;
    if (row.actions.length > 0) {
      flat.push(...row.actions.map((entry) => entry.action));
      after = simulateRoute(config, flat);
    }
    const actions: ActionPlan[] = row.actions.map((entry, actionIndex) => {
      const flatIndex = flatCount + actionIndex + 1;
      return {
        entry,
        flatIndex,
        step: after.steps[flatIndex - 1],
        events: after.events.filter((event) => event.actionIndex === flatIndex),
      };
    });
    flatCount += row.actions.length;
    const plan: RowPlan = {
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
    result: rows.length > 0 ? rows[rows.length - 1]!.after : initial,
    startValid,
    startingCastCount,
  };
}

/** Add Check-route problems for action rows the simulated route cannot reach. */
function withReachabilityProblems(plan: RoutePlan): RouteResult {
  const base = plan.result;
  if (!base.startSummary) return base;
  const extra: Problem[] = [];
  for (const rowPlan of plan.rows) {
    if (rowPlan.actions.length === 0 || rowPlan.reachable) continue;
    const first = rowPlan.actions[0]!;
    extra.push({
      scope: 'action',
      actionIndex: first.flatIndex,
      actionLabel: actionLabel(first.entry.action),
      message:
        `Row ${rowPlan.index + 1}'s actions are unreachable: the route reaches cast count ` +
        `${rowPlan.actualCastCount ?? 'unknown'} at the start of that row, but the row is planned ` +
        `for cast count ${rowPlan.nominalCastCount}. Add an incrementing cast in an earlier row.`,
    });
  }
  if (extra.length === 0) return base;
  const resultProblems = base.problems.filter((problem) => problem.scope === 'result');
  const otherProblems = base.problems.filter((problem) => problem.scope !== 'result');
  return {
    ...base,
    status: 'FAILING',
    problems: [...otherProblems, ...extra, ...resultProblems],
  };
}

// ---------------------------------------------------------------------------
// Live hints
// ---------------------------------------------------------------------------

interface ExpectedSummary {
  text: string;
  total: number;
  valid: boolean;
}

function expectedSummary(start: StartForm): ExpectedSummary {
  const rawBs = start.expectedBs;
  const bs = expectedNum(rawBs);
  const bsValid = rawBs.trim() === '' || (Number.isInteger(bs) && bs >= 0);
  if (!bsValid) return { text: 'invalid expected counts', total: 0, valid: false };
  const cf = expectedNum(start.expectedCf) > 0 ? 1 : 0;
  const ef = expectedNum(start.expectedEf) > 0 ? 1 : 0;
  const total = cf + (Number.isFinite(bs) && bs > 0 ? bs : 0) + ef;
  return { text: `${total} total`, total, valid: true };
}

const INITIAL_MAGIC_FIELD_HINT =
  'Leave blank to start at full magic. Fractions are allowed (magic regenerates in fractions).';

function initialMagicTooltip(start: StartForm): string {
  return `${INITIAL_MAGIC_FIELD_HINT}<br><br>${magicHintText(start)}`;
}

function metamaxDefault(metamax: number): string {
  return Number.isInteger(metamax) && metamax >= 1 ? String(metamax) : 'metamax';
}

function initialTowersHint(metamax: number): string {
  return `Leave the tower side blank to start at metamax (${metamaxDefault(metamax)}). The left side is this count's max magic; the right side is the tower count. Requesting a max magic above the metamax clamps to the metamax.`;
}

function towersPlaceholder(_metamax: number): string {
  return 'tower count';
}

function magicFieldPlaceholder(_magicM: number | null): string {
  return 'magic';
}

function magicHintText(start: StartForm): string {
  const level = numOrNaN(start.towerLevel);
  const metamax = numOrNaN(start.metamax);
  const initTowerRaw = start.initialTowerCount.trim();
  const initTower = initTowerRaw === '' ? metamax : Number(initTowerRaw);
  const initMagicRaw = start.initialMagic.trim();

  if (
    !Number.isInteger(level) ||
    level < 1 ||
    !Number.isInteger(initTower) ||
    initTower < 0
  ) {
    return 'Enter a whole-number tower level (≥ 1) and metamax (or a valid initial tower count) to preview max magic.';
  }

  const magicM = computeMagicM(initTower, level);
  const parts: string[] = [
    `Initial towers ${initTower} at level ${level} → max magic <strong>${magicM}</strong>.`,
  ];
  if (initTowerRaw === '') parts.push('Initial towers default to metamax.');
  if (Number.isInteger(metamax) && metamax >= 1 && initTower > metamax) {
    parts.push('<span class="warn-text">Initial towers exceed metamax.</span>');
  }
  if (Number.isInteger(metamax) && metamax < 1) {
    parts.push('<span class="warn-text">Metamax must be at least 1.</span>');
  }
  if (initMagicRaw === '') {
    parts.push(`Initial magic defaults to full (${magicM}).`);
  } else {
    const v = Number(initMagicRaw);
    if (!Number.isFinite(v)) {
      parts.push('<span class="warn-text">Initial magic is not a number.</span>');
    } else if (v < 0) {
      parts.push(`<span class="warn-text">Initial magic ${esc(formatMagic(v))} is negative and cannot start below 0.</span>`);
    } else {
      parts.push(
        `Initial magic override: ${esc(formatMagic(v))}${v > magicM ? ' <span class="warn-text">(above max)</span>' : ''}.`,
      );
    }
  }
  return parts.join(' ');
}

function updateStartHints(): void {
  const start = state.start;
  const totalEl = document.getElementById('expected-total');
  if (totalEl) totalEl.textContent = expectedSummary(start).text;

  const metamax = numOrNaN(start.metamax);
  const towersField = document.getElementById('start-initial-towers-field');
  if (towersField) {
    towersField.setAttribute('data-tooltip', esc(initialTowersHint(metamax)));
    refreshTooltipContent();
  }

  const magicField = document.getElementById('start-initial-magic-field');
  if (magicField) {
    magicField.setAttribute('data-tooltip', initialMagicTooltip(start));
    refreshTooltipContent();
  }

  const initTowerRaw = start.initialTowerCount.trim();
  const initTower = initTowerRaw === '' ? metamax : Number(initTowerRaw);
  const level = numOrNaN(start.towerLevel);
  const canCompute =
    Number.isInteger(level) && level >= 1 && Number.isInteger(initTower) && initTower >= 0;
  const magicM = canCompute ? computeMagicM(initTower, level) : null;

  const towerInput = document.getElementById('start-initial-towers') as HTMLInputElement | null;
  if (towerInput) {
    towerInput.placeholder = towersPlaceholder(metamax);
  }
  const magicInput = document.getElementById('start-initial-magic') as HTMLInputElement | null;
  if (magicInput) {
    magicInput.placeholder = magicFieldPlaceholder(magicM);
  }

  // Keep the other half of each split input in sync without ever overwriting
  // the field the user is currently typing in.
  const activeId =
    document.activeElement instanceof HTMLElement ? document.activeElement.id : '';
  const setIfNotActive = (id: string, value: string): void => {
    if (activeId === id) return;
    const input = document.getElementById(id) as HTMLInputElement | null;
    if (input) input.value = value;
  };
  setIfNotActive('start-metamax-magic', metamaxMagicText());
  setIfNotActive('start-initial-towers-magic', initialTowersMagicText());
}

// ---------------------------------------------------------------------------
// Rendering: start section
// ---------------------------------------------------------------------------

function renderExpectedTotal(start: StartForm): string {
  return expectedSummary(start).text;
}

function renderStartSection(): string {
  const s = state.start;
  const metamax = numOrNaN(s.metamax);
  const level = numOrNaN(s.towerLevel);
  const initTowerRaw = s.initialTowerCount.trim();
  const initTower = initTowerRaw === '' ? metamax : Number(initTowerRaw);
  const canCompute =
    Number.isInteger(level) && level >= 1 && Number.isInteger(initTower) && initTower >= 0;
  const magicM = canCompute ? computeMagicM(initTower, level) : null;
  const towerPlaceholder = towersPlaceholder(metamax);
  const magicPlaceholder = magicFieldPlaceholder(magicM);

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
          <select id="cookie-${index}-type" data-cookie-index="${index}" data-cookie-field="type" data-tooltip="${esc('Type of this starting onscreen cookie: golden or wrath.')}" aria-label="Starting cookie ${index + 1} type">
            ${optionHtml('golden', 'Golden cookie', cookie.type === 'golden')}
            ${optionHtml('wrath', 'Wrath cookie', cookie.type === 'wrath')}
          </select>
        </label>
        <label class="inline-field" for="cookie-${index}-outcome">
          <span>Outcome</span>
          <select id="cookie-${index}-outcome" data-cookie-index="${index}" data-cookie-field="outcome" data-tooltip="${esc('Outcome of this starting cookie. Clicking a CF/BS/EF cookie counts as that useful buff.')}" aria-label="Starting cookie ${index + 1} outcome">
            ${outcomeOptions}
          </select>
        </label>
        <button type="button" class="btn btn-small btn-ghost" data-click="remove-start-cookie" data-index="${index}" data-tooltip="${esc('Remove this starting onscreen cookie.')}" aria-label="Remove starting cookie ${index + 1}">Remove</button>
      </div>`;
    })
    .join('');

  return `<section class="panel" aria-labelledby="start-heading">
    <div class="panel-head">
      <div>
        <h2 id="start-heading" data-tooltip="${esc('Routes begin at frame 0. The initial max magic is computed for the initial tower count and level; season starts as none and auras as none (use route actions to change them).')}"><span class="step-num">1</span> Start state</h2>
      </div>
    </div>

    <div class="field-grid">
      ${fieldHtml({
        id: 'start-seed',
        label: 'Seed',
        control: `<input id="start-seed" type="text" data-start-field="seed" value="${esc(s.seed)}" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="seed" />`,
        hint: 'Game seed (usually 5 lowercase letters). The spell RNG is seeded with <code>seed + "/" + cast count</code>; any non-empty string is accepted.',
      })}
      ${fieldHtml({
        id: 'start-cast-count',
        label: 'Starting cast count',
        control: `<input id="start-cast-count" type="number" min="0" step="1" data-start-field="startingCastCount" value="${esc(s.startingCastCount)}" placeholder="count" inputmode="numeric" />`,
        hint: 'All-time <code>spellsCastTotal</code> before the first action — this is the count that seeds the RNG.',
      })}
      ${fieldHtml({
        id: 'start-tower-level',
        label: 'Tower level',
        control: `<input id="start-tower-level" type="number" min="1" step="1" data-start-field="towerLevel" value="${esc(s.towerLevel)}" placeholder="level" inputmode="numeric" />`,
        hint: 'Wizard tower level (10 is the usual maximum shown in routing tables; the formula works for any level ≥ 1).',
      })}
      ${fieldHtml({
        id: 'start-metamax',
        label: 'Metamax',
        control: `<div class="split-input" role="group" aria-label="Metamax: max magic and tower count">
          <label class="sr-only" for="start-metamax-magic">Metamax max magic</label>
          <input id="start-metamax-magic" type="number" min="0" step="1" data-start-field="metamaxMagic" value="${esc(metamaxMagicText())}" placeholder="max magic" inputmode="numeric" aria-label="Metamax max magic" />
          <span class="split-divider" aria-hidden="true"></span>
          <input id="start-metamax" type="number" min="1" step="1" data-start-field="metamax" value="${esc(s.metamax)}" placeholder="tower count" inputmode="numeric" aria-label="Metamax tower count" />
        </div>`,
        hint: 'Highest affordable wizard tower count (right) and its max magic (left). The two sides update each other for the current tower level; requesting an unreachable max magic picks the lowest achievable max magic above it.',
      })}
      ${fieldHtml({
        id: 'start-initial-towers',
        label: 'Initial towers (optional)',
        control: `<div class="split-input" role="group" aria-label="Initial towers: max magic and tower count">
          <label class="sr-only" for="start-initial-towers-magic">Initial towers max magic</label>
          <input id="start-initial-towers-magic" type="number" min="0" step="1" data-start-field="initialTowersMagic" value="${esc(initialTowersMagicText())}" placeholder="max magic" inputmode="numeric" aria-label="Initial towers max magic" />
          <span class="split-divider" aria-hidden="true"></span>
          <input id="start-initial-towers" type="number" min="0" step="1" data-start-field="initialTowerCount" value="${esc(s.initialTowerCount)}" placeholder="${esc(towerPlaceholder)}" inputmode="numeric" aria-label="Initial tower count" />
        </div>`,
        hint: initialTowersHint(metamax),
        fieldId: 'start-initial-towers-field',
      })}
      ${fieldHtml({
        id: 'start-initial-magic',
        label: 'Initial magic',
        control: `<input id="start-initial-magic" type="number" min="0" step="any" data-start-field="initialMagic" value="${esc(s.initialMagic)}" placeholder="${esc(magicPlaceholder)}" inputmode="decimal" />`,
        hint: initialMagicTooltip(s),
        fieldId: 'start-initial-magic-field',
      })}
    </div>

    <div class="subsection">
      <div class="subsection-head">
        <h3 data-tooltip="${esc('Only CF (Click Frenzy), BS (Building Special) and EF (Elder Frenzy) are useful buffs. CF and EF do not stack with themselves, so they are yes/no. BS stacks, so enter how many you expect. Buffs count only when actually granted by clicking a golden/wrath cookie. Pre-existing active buffs (DI, other buffs, Dragonflight) do not count; starting onscreen cookies do count when clicked.')}">Expected useful buffs</h3>
        <span class="total-chip" id="expected-total">${renderExpectedTotal(s)}</span>
      </div>
      <div class="inline-grid">
        ${inlineCheckboxHtml({
          id: 'expected-cf',
          field: 'expectedCf',
          label: 'CF — Click Frenzy',
          checked: expectedNum(s.expectedCf) > 0,
          hint: 'Click Frenzy does not stack with itself, so this is a yes/no expectation (checked = expect at least one CF).',
        })}
        ${inlineControlHtml({
          id: 'expected-bs',
          label: 'BS — Building Special',
          control: `<input id="expected-bs" type="number" min="0" step="1" placeholder="count" data-start-field="expectedBs" value="${esc(s.expectedBs)}" inputmode="numeric" />`,
          hint: 'Building Special stacks with itself, so enter the expected number of BS buffs.',
        })}
        ${inlineCheckboxHtml({
          id: 'expected-ef',
          field: 'expectedEf',
          label: 'EF — Elder Frenzy',
          checked: expectedNum(s.expectedEf) > 0,
          hint: 'Elder Frenzy does not stack with itself, so this is a yes/no expectation (checked = expect at least one EF).',
        })}
      </div>
    </div>

    <div class="subsection">
      <h3 data-tooltip="${esc("DI buffs change spell backfire chances. The other checkboxes also affect whether Stretch Time resolves or fizzles (it refunds only with zero active buffs). Active buffs are not expiry-tracked.")}">Active buffs at start</h3>
      <div class="inline-grid">
        ${inlineControlHtml({
          id: 'start-di-buff',
          label: 'Diminish Ineptitude buff',
          control: `<select id="start-di-buff" data-start-field="diBuff">
            ${optionHtml('none', 'None / no DI buff', s.diBuff === 'none')}
            ${optionHtml('adept', 'Magic adept (DI succeeded — ×0.1 backfire)', s.diBuff === 'adept')}
            ${optionHtml('inept', 'Magic inept (DI backfired — ×5 backfire)', s.diBuff === 'inept')}
          </select>`,
          hint: 'Relevant to spell backfire chance (all spells) and to Stretch Time (either DI buff is an active buff).',
        })}
        ${inlineCheckboxHtml({
          id: 'start-other-buffs',
          field: 'otherActiveBuffs',
          label: 'Any other active buffs at start',
          checked: s.otherActiveBuffs,
          hint: 'e.g. Frenzy, Clot, a starting CF/BS/EF buff. Makes Stretch Time non-refunding. Non-useful buffs are otherwise not named or tracked.',
        })}
        ${inlineCheckboxHtml({
          id: 'start-dragonflight',
          field: 'dragonflightActive',
          label: 'Dragonflight buff active at start',
          checked: s.dragonflightActive,
          hint: 'Removes Click Frenzy from FtHoF outcome pools and counts as an active buff for Stretch Time.',
        })}
      </div>
    </div>

    <div class="subsection">
      <div class="subsection-head">
        <h3 data-tooltip="${esc('Each onscreen golden or wrath cookie adds +15% to Force the Hand of Fate\'s backfire chance. Specify each cookie\'s type and outcome: clicking a starting CF/BS/EF cookie counts as that useful buff. A starting "Other" cookie gives no useful buff and no active buff (unlike a spawned Frenzy/Cookie Storm/Clot/Cursed Finger cookie, which activates its buff when clicked).')}">Onscreen cookies at start</h3>
        <span class="total-chip">${goldenCount} golden · ${wrathCount} wrath · ${goldenCount + wrathCount} total</span>
      </div>
      <div class="start-cookie-list">
        ${cookieRows || '<p class="empty-note">No onscreen cookies at start.</p>'}
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-small" data-click="add-start-cookie" data-cookie-type="golden" data-tooltip="${esc('Add an onscreen golden cookie at start.')}">+ Add golden cookie</button>
        <button type="button" class="btn btn-small" data-click="add-start-cookie" data-cookie-type="wrath" data-tooltip="${esc('Add an onscreen wrath cookie at start.')}">+ Add wrath cookie</button>
      </div>
    </div>
  </section>`;
}

// ---------------------------------------------------------------------------
// Rendering: route table and cell toolbar
// ---------------------------------------------------------------------------

function renderSpellOptions(selected: SpellId): string {
  return SPELL_ORDER.map((id) => {
    const s = SPELLS[id];
    return optionHtml(id, `${s.name} (${s.abbr})`, id === selected);
  }).join('');
}

function renderAuraNote(aura: AuraConfig): string {
  const mult = auraMultSI(aura);
  const cost = 1 - 0.1 * mult;
  const fail = 1 + 0.1 * mult;
  return `Supreme Intellect auraMult = ${mult}: spell cost ×${cost.toFixed(2)}, base backfire ×${fail.toFixed(2)}.`;
}

function actionTypeClass(type: ActionType): string {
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
    case 'wait':
      return 'type-wait';
    case 'change-season':
      return 'type-season';
    case 'change-auras':
      return 'type-auras';
  }
}

function outcomeClassForLabel(label: string): string {
  if (label === 'Click Frenzy') return 'o-cf';
  if (label === 'Building Special') return 'o-bs';
  if (label === 'Elder Frenzy') return 'o-ef';
  return 'o-neutral';
}

function outcomeClassForLabels(labels: readonly string[]): string {
  const classes = new Set(labels.map(outcomeClassForLabel));
  const useful = [...classes].filter((value) => value !== 'o-neutral');
  return useful.length === 1 && classes.size === useful.length ? useful[0]! : 'o-neutral';
}

interface PredictionState {
  aura: AuraConfig;
  activeBuffs: readonly string[];
  onscreenCount: number;
}

/** Shorthand for a hypothetical FtHoF cast at a cast count/season. */
function fthofOutcomeShort(
  seed: string,
  castCount: number,
  season: Season,
  state: PredictionState,
): string {
  const rng = seededRandomForCast(seed, castCount);
  const failChance = getFailChance('fthof', {
    aura: state.aura,
    hasMagicAdept: state.activeBuffs.includes('Magic adept'),
    hasMagicInept: state.activeBuffs.includes('Magic inept'),
    onscreenCount: state.onscreenCount,
  });
  const success = !doesBackfire(rng(), failChance);
  const drawn = drawFtHoFOutcome(
    rng,
    success,
    season,
    state.activeBuffs.includes('Dragonflight'),
  );
  return outcomeShort(drawn.outcome);
}

/**
 * GFD's chosen spell for a cast count, assuming every spell in the pool is
 * affordable (the route table's compact outcome summary).
 */
function gfdOutcomeShort(seed: string, castCount: number): string {
  const rng = seededRandomForCast(seed, castCount);
  const roll = rng();
  const index = Math.min(
    GFD_POOL_ORDER.length - 1,
    Math.max(0, Math.floor(roll * GFD_POOL_ORDER.length)),
  );
  const spell = GFD_POOL_ORDER[index];
  return spell ? SPELLS[spell].abbr : '?';
}

/**
 * The compact cast-column summary: "<no season> / <any season other than
 * Christmas> / <GFD outcome>", using community shorthands only.
 */
function renderCastOutcomeInfo(rowPlan: RowPlan): string {
  const start = rowPlan.before.startSummary;
  const empty =
    '<span class="cast-outcomes cast-outcomes-empty">— / — / —</span>' +
    '<span class="cast-roll cast-roll-empty">—</span>';
  if (
    !rowPlan.startValid ||
    !start ||
    !Number.isFinite(rowPlan.nominalCastCount)
  ) {
    return empty;
  }

  const castPlan = rowPlan.actions.find((action) => action.entry.action.type === 'cast');
  let prediction: PredictionState | null = null;
  if (castPlan?.step) {
    prediction = {
      aura: castPlan.step.aurasBefore,
      activeBuffs: castPlan.step.activeBuffsBefore,
      onscreenCount: castPlan.step.onscreenBefore,
    };
  } else {
    const f = rowPlan.before.finalState;
    if (f) {
      prediction = {
        aura: f.auras,
        activeBuffs: f.activeBuffs,
        onscreenCount: f.onscreen.length,
      };
    }
  }
  if (!prediction) {
    return empty;
  }

  const noSeason = fthofOutcomeShort(
    start.seed,
    rowPlan.nominalCastCount,
    'none',
    prediction,
  );
  const otherSeason = fthofOutcomeShort(
    start.seed,
    rowPlan.nominalCastCount,
    'valentines',
    prediction,
  );
  const gfd = gfdOutcomeShort(start.seed, rowPlan.nominalCastCount);
  const text = `${noSeason} / ${otherSeason} / G!${gfd}`;
  const tooltip =
    `Cast count ${rowPlan.nominalCastCount}: FtHoF outcome with no season / with any season other than Christmas / ` +
    `G! = GFD's chosen spell (all spells assumed castable).`;
  // The first draw after seedrandom is the roll that decides FtHoF backfire
  // and GFD spell selection.
  const roll = seededRandomForCast(start.seed, rowPlan.nominalCastCount)();
  return `<span class="cast-outcomes" data-tooltip="${esc(tooltip)}">${esc(text)}</span>
    <span class="cast-roll" data-tooltip="${esc('First roll after seedrandom — decides FtHoF backfire and GFD spell selection.')}">${roll.toFixed(8)}</span>`;
}

function standardFormChip(actionPlan: ActionPlan): string | null {
  const step = actionPlan.step;
  if (!step) return null;
  const action = actionPlan.entry.action;
  const magicChanged = Math.abs(step.magicAfter - step.magicBefore) > 1e-9;
  const maxMagicChanged = Math.abs(step.magicMAfter - step.magicMBefore) > 1e-9;
  if (action.type === 'refill-magic') return null;
  if (action.type !== 'change-towers' && !magicChanged && !maxMagicChanged) return null;
  return formatStandardForm(step.magicAfter, step.magicMAfter);
}

function startFormChipHtml(rowPlan: RowPlan): string {
  if (rowPlan.index !== 0) return '';
  const start = rowPlan.before.startSummary;
  if (!start) {
    return `<span class="route-chip start-chip" data-tooltip="${esc('Starting state (the start is invalid).')}">
      <span class="chip-main">0. Start</span>
      <span class="chip-state">— / —</span>
    </span>`;
  }
  const standard = formatStandardForm(start.initialMagic, start.initialMagicM);
  return `<span class="route-chip start-chip" data-tooltip="${esc(
    'Fixed starting state at the start of the first cast: magic / max magic. It cannot be moved or deleted.',
  )}">
    <span class="chip-main">0. Start</span>
    <span class="chip-state">${esc(standard)}</span>
  </span>`;
}

function iconSvg(name: 'delete' | 'left' | 'right' | 'close'): string {
  const paths: Record<typeof name, string> = {
    delete:
      '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/>',
    left: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    right: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  return `<svg class="tool-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}

function chipActionText(action: RouteAction, step?: StepSummary): string {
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
      if (action.cookieType === 'golden') return 'Click golden cookie';
      if (action.cookieType === 'wrath') return 'Click wrath cookie';
      if (action.spawnedOnly) return 'Click spawned cookie';
      return 'Click cookie';
    }
    case 'change-towers': {
      if (action.auto) {
        const towers = step ? step.towersAfter : action.amount;
        return Number.isFinite(towers) ? `Change towers to ${towers} (auto)` : 'Change towers (auto)';
      }
      return Number.isFinite(action.amount)
        ? `Change towers to ${action.amount}`
        : 'Change towers';
    }
    case 'wait':
      return `Wait ${Number.isFinite(action.frames) ? action.frames : '?'} frame${action.frames === 1 ? '' : 's'}`;
    case 'change-season':
      return `Change season to ${seasonLabel(action.season)}`;
    case 'change-auras':
      return `Change auras to ${auraLabel(action.auras)}`;
  }
}

function shortProblem(message: string): string {
  if (/requires .* magic, but only/i.test(message)) return 'Not enough magic';
  if (/no eligible spells/i.test(message)) return 'No eligible spells';
  if (/no cookie matches/i.test(message)) return 'No matching cookie';
  if (/Resolve without corresponding GFD/i.test(message)) return 'No pending GFD';
  if (/Cannot refill magic/i.test(message)) return 'Refill limit reached';
  if (/exceeds metamax/i.test(message)) return 'Above metamax';
  if (/Tower count is required|Tower count must be/i.test(message)) return 'Invalid tower count';
  if (/Invalid click-on-screen parameters/i.test(message)) return 'Invalid click filter';
  return 'Failed';
}

interface ChipOutcome {
  text: string;
  className: string;
}

function firstSpawnedOutcome(events: readonly TraceEvent[]): ChipOutcome | null {
  for (const event of events) {
    const match = /spawned (?:golden|wrath) cookie: ([^.]+)\./.exec(event.detail ?? '');
    if (match) {
      const label = match[1]!.trim();
      return { text: label, className: outcomeClassForLabel(label) };
    }
  }
  return null;
}

function describeActionChip(actionPlan: ActionPlan, rowPlan: RowPlan): ChipOutcome | null {
  const step = actionPlan.step;
  if (!rowPlan.startValid || !step) return null;
  if (step.problems.length > 0) {
    return { text: shortProblem(step.problems[0]!), className: 'o-fail' };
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
        if (match) return { text: `Chose ${match[1]!.trim()}`, className: 'o-neutral' };
      }
      if (step.castCountAfter === step.castCountBefore) {
        return { text: 'No effect — cast count unchanged', className: 'o-muted' };
      }
      return null;
    }
    case 'gfd-resolve': {
      const innerCasts = events.filter(
        (event) => event.kind === 'cast' && /GFD inner Cast /.test(event.title),
      );
      if (innerCasts.length === 0) return null;
      const parts: string[] = [];
      const outcomeLabels: string[] = [];
      for (const event of innerCasts) {
        const spellMatch = /^GFD inner Cast (.+?) \(row/.exec(event.title);
        const spell = spellMatch?.[1] ?? 'Spell';
        const spawnMatch = /spawned (?:golden|wrath) cookie: ([^.]+)\./.exec(event.detail ?? '');
        if (spawnMatch) {
          const label = spawnMatch[1]!.trim();
          outcomeLabels.push(label);
          parts.push(`${spell} → ${label}`);
        } else {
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
      if (!event) return null;
      const match = /Cleared (\d+) pending/.exec(event.detail ?? '');
      return {
        text: match ? `Cleared ${match[1]} pending` : 'Nothing pending',
        className: 'o-neutral',
      };
    }
    case 'refill-magic': {
      const event = events.find((item) => item.kind === 'refill');
      if (!event) return null;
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
      if (!match) return null;
      return { text: match[1]!, className: outcomeClassForLabel(match[1]!) };
    }
    case 'change-towers':
    case 'wait':
    case 'change-season':
    case 'change-auras':
      return null;
  }
}

function renderActionChip(
  actionPlan: ActionPlan,
  rowPlan: RowPlan,
  problemActions: Set<number>,
): string {
  const { entry, flatIndex, step } = actionPlan;
  const outcome = describeActionChip(actionPlan, rowPlan);
  const hasProblem = problemActions.has(flatIndex) || Boolean(step?.problems.length);
  const classes = ['route-chip', actionTypeClass(entry.action.type)];
  if (hasProblem) classes.push('has-problem');
  const titleParts = [`Action ${flatIndex}: ${actionLabel(entry.action)}`];
  if (step?.problems.length) titleParts.push(step.problems.join(' '));
  else if (outcome) titleParts.push(outcome.text);
  const accessible = outcome
    ? `Action ${flatIndex}: ${actionLabel(entry.action)}. Outcome: ${outcome.text}.`
    : `Action ${flatIndex}: ${actionLabel(entry.action)}.`;
  const stateChip = standardFormChip(actionPlan);
  return `<button type="button" class="${classes.join(' ')}" id="action-${flatIndex}" data-click="action-chip" data-action-id="${entry.id}" data-row-id="${rowPlan.row.id}" aria-label="${esc(accessible)}" data-tooltip="${esc(titleParts.join(' '))}">
    <span class="chip-main">${flatIndex}. ${esc(chipActionText(entry.action, step))}</span>${
      stateChip
        ? `<span class="chip-state">${esc(stateChip)}</span>`
        : ''
    }${
      outcome
        ? `<span class="chip-arrow" aria-hidden="true">→</span><span class="outcome-chip ${outcome.className}">${esc(outcome.text)}</span>`
        : ''
    }
  </button>`;
}

function renderFtHoFPrediction(
  finalState: FinalState,
  seed: string,
  castCount: number,
  season: Season,
): ChipOutcome {
  const rng = seededRandomForCast(seed, castCount);
  const failChance = getFailChance('fthof', {
    aura: finalState.auras,
    hasMagicAdept: finalState.activeBuffs.includes('Magic adept'),
    hasMagicInept: finalState.activeBuffs.includes('Magic inept'),
    onscreenCount: finalState.onscreen.length,
  });
  const success = !doesBackfire(rng(), failChance);
  const drawn = drawFtHoFOutcome(
    rng,
    success,
    season,
    finalState.activeBuffs.includes('Dragonflight'),
  );
  const label = OUTCOME_LABELS[drawn.outcome];
  return { text: label, className: outcomeClassForLabel(label) };
}

function renderPredictions(rowPlan: RowPlan): string {
  const stateValue = rowPlan.before.finalState;
  const seed = rowPlan.before.startSummary?.seed;
  if (!rowPlan.startValid || !stateValue || !seed || !Number.isFinite(rowPlan.nominalCastCount)) {
    return '<p class="cell-placeholder">Fix the start state to preview predictions.</p>';
  }
  const cost = getSpellCost('fthof', stateValue.magicM, stateValue.auras);
  const affordable = stateValue.magic >= cost;
  const currentSeason = stateValue.season;
  const predictions: { key: 'none' | 'valentines'; label: string; season: Season }[] = [
    { key: 'none', label: 'Default', season: 'none' },
    { key: 'valentines', label: "Valentine's", season: 'valentines' },
  ];
  const rows = predictions
    .map((prediction) => {
      const outcome = renderFtHoFPrediction(
        stateValue,
        seed,
        rowPlan.nominalCastCount,
        prediction.season,
      );
      const current = prediction.key === currentSeason;
      return `<div class="prediction-row${current ? ' is-current' : ''}">
        <span class="prediction-label">${esc(prediction.label)}</span>
        <span class="outcome-chip ${outcome.className}">${esc(outcome.text)}</span>
        ${current ? '<span class="current-tag">current season</span>' : ''}
      </div>`;
    })
    .join('');
  return `<div class="prediction-list">${rows}</div>${
    affordable
      ? ''
      : `<p class="prediction-warning">FtHoF costs ${cost} magic; this row currently has ${esc(formatMagic(stateValue.magic))}.</p>`
  }`;
}

function renderRowState(rowPlan: RowPlan): string {
  const castLabel = Number.isFinite(rowPlan.nominalCastCount)
    ? `Cast #${rowPlan.nominalCastCount}`
    : 'Cast #?';
  return `<div class="cast-count">${esc(castLabel)}</div>
    ${renderCastOutcomeInfo(rowPlan)}`;
}

function renderRouteRow(
  rowPlan: RowPlan,
  selected: boolean,
  problemActions: Set<number>,
): string {
  const row = rowPlan.row;
  const hasActions = rowPlan.actions.length > 0;
  const rowHasProblem = rowPlan.actions.some((action) => problemActions.has(action.flatIndex));
  const cellClasses = ['route-cell'];
  if (selected) cellClasses.push('is-selected');
  if (!rowPlan.reachable && rowPlan.startValid) cellClasses.push('is-unreached');
  if (rowHasProblem) cellClasses.push('has-problem');
  const cellStatus = rowPlan.startValid && !rowPlan.reachable
    ? `<div class="cell-status"><span class="unreached-badge" data-tooltip="${esc('The route is at cast count ' + (rowPlan.actualCastCount ?? '?') + ' when this row starts, but this row is planned for cast count ' + rowPlan.nominalCastCount + '. Add an incrementing cast above.')}">Not reached</span></div>`
    : '';
  const startChip = startFormChipHtml(rowPlan);
  const actionChips = rowPlan.actions.map((action) => renderActionChip(action, rowPlan, problemActions));
  const actionLine = hasActions
    ? `<div class="action-line" role="group" aria-label="Actions in execution order">${
        startChip ? `${startChip}<span class="chip-sep" aria-hidden="true">→</span>` : ''
      }${actionChips.join('<span class="chip-sep" aria-hidden="true">→</span>')}</div>`
    : startChip
      ? `<div class="start-line">${startChip}</div>${renderPredictions(rowPlan)}`
      : renderPredictions(rowPlan);
  const content = actionLine;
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

function actionNote(action: RouteAction): string {
  switch (action.type) {
    case 'cast':
      return "Cast cost and backfire chance use the magic max, auras and DI state at this frame. Each onscreen golden/wrath cookie adds +15% to FtHoF's backfire chance. A cast takes one frame by default; check 0-frames to make it instant. GFD schedules its chosen spell for 30 frames later; that inner spell has a 50% backfire floor.";
    case 'gfd-resolve':
      return 'Waits until the oldest unresolved GFD is due (cast frame + 30) and resolves <strong>strictly that one</strong> GFD. Other GFDs due in the same frame stay pending. <strong>Important:</strong> pending GFDs also auto-resolve at cast+30 whenever time advances to/past that frame (e.g. during a tower-count wait). If the GFD already auto-resolved, this action fails as an empty resolve — remove the redundant action or use GFD skip before the due frame instead. Fails if nothing is pending.';
    case 'gfd-skip':
      return 'Clears all still-pending GFD resolves (the save/reload skip). Cast counts and magic already spent on those GFD casts remain spent; no refunds. Harmless no-op if nothing is pending.';
    case 'refill-magic':
      return 'Adds +100 magic, capped at the current max magic. Instant: no frames pass. Up to <strong>two</strong> refills that actually apply are allowed per route (infinite sugar lumps assumed: normal + caramelized lump). As in the game, if magic is already at or above max (including a temporary GFD-refund overflow), the refill button does nothing, does not consume a refill, and is logged as skipped; a third actual refill fails the route.';
    case 'click-onscreen':
      return `Clicks the <strong>${esc(
        clickFilterLabel(
          action.cookieType ?? 'any',
          action.outcomeFilter,
          action.order ?? 'oldest',
          Boolean(action.spawnedOnly),
        ),
      )}</strong>. Fails if no onscreen cookie matches. Clicking consumes the cookie and reduces the onscreen count. With "Spawned in-route?" checked, starting cookies are ignored. Specific spawned outcomes can be targeted individually; <strong>Other / non-useful</strong> is a wildcard over all non-useful cookies. Clicking a spawned non-useful buff cookie still activates that buff (so Stretch Time no longer fizzles), whereas a starting "Other" cookie grants no active buff.`;
    case 'change-towers':
      return 'Sets the tower count immediately and waits for the next 5-frame max-magic update (5 frames at a tick, 1–4 at a non-tick; no time passes if the count is unchanged). Magic clamps to the new maximum at the update. Exceeding the metamax set above fails. The max-magic and tower-count sides update each other. With <strong>Auto</strong> checked, the tower count is the lowest one whose max magic holds the current magic at this point in the route.';
    case 'wait':
      return 'Advances the given number of frames. Magic regenerates every frame, max magic updates every 5 frames, and pending GFDs resolve when their due frame is reached.';
    case 'change-season':
      return "Instant and free. Valentine's adds one extra RNG draw during golden-cookie initialisation (a texture roll), shifting FtHoF outcomes. It affects direct FtHoF at cast time and GFD-selected FtHoF at resolve time.";
    case 'change-auras':
      return `Instant and free. ${esc(renderAuraNote(action.auras))} Two aura slots, fully trained dragon assumed (so Reality Bending contributes 0.1× Supreme Intellect).`;
  }
}

function renderActionEditor(actionPlan: ActionPlan): string {
  const action = actionPlan.entry.action;
  const actionId = actionPlan.entry.id;
  switch (action.type) {
    case 'cast':
      return `<div class="param-row">
          <label for="modify-action-spell">Spell</label>
          <select id="modify-action-spell" data-action-id="${actionId}" data-action-field="spell">
            ${renderSpellOptions(action.spell)}
          </select>
        </div>
        <div class="param-row param-check-row">
          <label class="inline-check" for="modify-action-zero-frames">
            <input type="checkbox" id="modify-action-zero-frames" data-action-id="${actionId}" data-action-field="zeroFrames" ${action.zeroFrames ? 'checked' : ''} />
            <span>0-frames</span>
          </label>
        </div>`;

    case 'gfd-resolve':
    case 'gfd-skip':
    case 'refill-magic':
      return '';

    case 'click-onscreen':
      return `<div class="param-row">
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
        <div class="param-row param-check-row">
          <label class="inline-check" for="modify-action-spawned-only">
            <input type="checkbox" id="modify-action-spawned-only" data-action-id="${actionId}" data-action-field="spawnedOnly" ${action.spawnedOnly ? 'checked' : ''} />
            <span>Spawned in-route?</span>
          </label>
        </div>`;

    case 'change-towers': {
      const level = startTowerLevel();
      const metamax = startMetamax();
      let towers = action.amount;
      if (action.auto) {
        const magicAtPoint = actionPlan.step?.magicBefore;
        if (magicAtPoint !== undefined && Number.isFinite(magicAtPoint)) {
          towers = autoTowerCountForMagic(magicAtPoint, level, metamax);
        }
      }
      const towerValue = Number.isFinite(towers) ? String(towers) : '';
      const maxMagic = magicMText(towers, level);
      const disabled = action.auto ? 'disabled' : '';
      return `<div class="param-row">
          <label for="modify-action-towers">Max magic / Tower count</label>
          <div class="split-input" role="group" aria-label="Max magic / Tower count">
            <label class="sr-only" for="modify-action-towers-magic">New max magic</label>
            <input id="modify-action-towers-magic" type="number" min="0" step="1" data-action-id="${actionId}" data-action-field="amountMagic" value="${esc(maxMagic)}" placeholder="max magic" inputmode="numeric" aria-label="New max magic" ${disabled} />
            <span class="split-divider" aria-hidden="true"></span>
            <input id="modify-action-towers" type="number" min="0" step="1" data-action-id="${actionId}" data-action-field="amount" value="${esc(towerValue)}" placeholder="tower count" inputmode="numeric" aria-label="New tower count" ${disabled} />
          </div>
        </div>
        <div class="param-row param-check-row">
          <label class="inline-check" for="modify-action-auto">
            <input type="checkbox" id="modify-action-auto" data-action-id="${actionId}" data-action-field="auto" ${action.auto ? 'checked' : ''} />
            <span>Auto</span>
          </label>
        </div>`;
    }

    case 'wait':
      return `<div class="param-row">
          <label for="modify-action-wait">Frames</label>
          <input id="modify-action-wait" type="number" min="0" step="1" data-action-id="${actionId}" data-action-field="frames" value="${esc(Number.isFinite(action.frames) ? String(action.frames) : '')}" inputmode="numeric" />
        </div>`;

    case 'change-season':
      return `<div class="param-row">
          <label for="modify-action-season">Season</label>
          <select id="modify-action-season" data-action-id="${actionId}" data-action-field="season">
            ${SEASON_OPTIONS.map((o) => optionHtml(o.value, o.label, o.value === action.season)).join('')}
          </select>
        </div>`;

    case 'change-auras':
      return `<div class="param-row">
          <label for="modify-action-auras">Dragon auras</label>
          <select id="modify-action-auras" data-action-id="${actionId}" data-action-field="auras">
            ${AURA_OPTIONS.map((o) => optionHtml(o.value, o.label, o.value === action.auras)).join('')}
          </select>
        </div>`;
  }
}

function renderRouteSection(plan: RoutePlan | null): string {
  const seedSpecified = state.start.seed.trim() !== '';
  const actionCount = state.rows.reduce((total, row) => total + row.actions.length, 0);
  const problemActions = new Set<number>();
  for (const problem of state.result?.problems ?? []) {
    if (problem.scope === 'action' && problem.actionIndex !== undefined) {
      problemActions.add(problem.actionIndex);
    }
  }
  const table =
    seedSpecified && plan
      ? `<div class="route-table-wrap">
          <table class="route-table">
            <caption class="sr-only">Route planner. Each row is a planned cast count with compact outcome predictions on the left and planned actions or FtHoF predictions on the right.</caption>
            <thead>
              <tr><th scope="col">Cast / outcomes</th><th scope="col">Prediction / planned actions</th></tr>
            </thead>
            <tbody>${plan.rows
              .map((rowPlan) =>
                renderRouteRow(rowPlan, state.selectedRowId === rowPlan.row.id, problemActions),
              )
              .join('')}</tbody>
          </table>
        </div>
        <div class="route-row-tools">
          <button type="button" class="btn btn-small btn-ghost" id="remove-last-row" data-click="remove-last-row" data-tooltip="${esc('Only the last row can be removed.')}" ${state.rows.length <= 1 ? 'disabled' : ''}>Remove last row</button>
        </div>`
      : `<p class="empty-note route-seed-note">Enter a game seed above to see the route table and live predictions.</p>`;

  return `<section class="panel" id="route-section" aria-labelledby="route-heading">
    <div class="panel-head">
      <div>
        <h2 id="route-heading" data-tooltip="${esc("Each row is one planner slot. The top row starts at the current all-time cast count; a cast is always the last action in its row. Click a right cell to open the tools, where adding a cast in a slot advances the route to the next cast count. Empty cells show live Default and Valentine's FtHoF predictions. Rows below a slot that did not advance are marked unreached and are reported by Check route if they contain actions.")}"><span class="step-num">2</span> Route</h2>
      </div>
      <span class="count-pill">${state.rows.length} row${state.rows.length === 1 ? '' : 's'} · ${actionCount} action${actionCount === 1 ? '' : 's'}</span>
    </div>

    ${table}

    <div class="route-footer">
      <button type="button" class="btn btn-primary btn-large" data-click="check" data-tooltip="${esc('Runs entirely in your browser against the v2.058 model.')}">Check route</button>
      <button type="button" class="btn btn-ghost" data-click="clear-route" data-tooltip="${esc('Removes every action and returns the route to two empty planning rows.')}">Clear route</button>
    </div>

    <div class="route-transfer" role="group" aria-label="Save and share this route">
      <span class="route-transfer-label">Save &amp; share</span>
      <button type="button" class="btn btn-small" data-click="export-code" data-tooltip="${esc('Copy the current start state and route as a GRC2 code.')}">Export code</button>
      <button type="button" class="btn btn-small" data-click="import-code" data-tooltip="${esc('Restore a saved start state, route and result from a GRC2 code.')}">Import code</button>
      <span class="route-transfer-status" id="route-transfer-status" role="status" aria-live="polite"></span>
    </div>
  </section>`;
}

function renderAddPopover(rowPlan: RowPlan): string {
  const hasCast = rowHasCast(rowPlan.row);
  const bubbles = ACTION_TYPES.map((actionType) => {
    const isCast = actionType.type === 'cast';
    const disabled = isCast && hasCast;
    const note = actionNote(defaultAction(actionType.type));
    return `<button type="button" class="add-bubble ${actionTypeClass(actionType.type)}" id="add-action-${actionType.type}" data-click="add-action-bubble" data-action-type="${actionType.type}" data-tooltip="${esc(note)}" ${disabled ? 'disabled' : ''}>
      <span class="add-bubble-plus" aria-hidden="true">+</span>
      <span>${esc(actionType.label)}</span>
    </button>`;
  }).join('');
  return `<div class="toolbar-popover" id="route-add-popover" role="dialog" aria-label="Add an action">
    <div class="popover-head">
      <h3 data-tooltip="${esc('Click a bubble to add that action. Non-cast actions are inserted before a cast; a cast is always last and only one cast fits per cell.')}">Add action</h3>
      <span class="popover-sub">Row ${rowPlan.index + 1} · cast #${Number.isFinite(rowPlan.nominalCastCount) ? rowPlan.nominalCastCount : '?'}</span>
    </div>
    <div class="add-bubbles">${bubbles}</div>
  </div>`;
}

function renderModifyPopover(rowPlan: RowPlan, selectedActionId: number | null): string {
  const infoButton = (disabled = false): string =>
    `<button type="button" class="info-btn" id="modify-info-toggle" data-click="toggle-modify-info" aria-expanded="${state.modifyInfoOpen}" aria-label="Action help" ${disabled ? 'disabled' : ''}>?</button>`;
  if (rowPlan.actions.length === 0) {
    const help = state.modifyInfoOpen
      ? `<div class="modify-info" role="note">This cell has no actions yet. Add one first.</div>`
      : '';
    return `<div class="toolbar-popover" id="route-modify-popover" role="dialog" aria-label="Modify current actions">
      <div class="popover-head">
        <h3>Modify current actions</h3>
        <div class="popover-head-right">${infoButton()}</div>
      </div>
      ${help}
    </div>`;
  }
  const picker = rowPlan.actions
    .map((actionPlan) => {
      const active = actionPlan.entry.id === selectedActionId;
      return `<button type="button" class="picker-chip ${actionTypeClass(actionPlan.entry.action.type)}${active ? ' is-active' : ''}" id="modify-pick-${actionPlan.entry.id}" data-click="pick-modify-action" data-action-id="${actionPlan.entry.id}" aria-pressed="${active}">
        <span class="picker-index" aria-hidden="true">${actionPlan.flatIndex}.</span>
        <span>${esc(chipActionText(actionPlan.entry.action, actionPlan.step))}</span>
      </button>`;
    })
    .join('');
  const selectedPlan = selectedActionId === null
    ? null
    : rowPlan.actions.find((actionPlan) => actionPlan.entry.id === selectedActionId) ?? null;
  const editor = selectedPlan
    ? `<div class="modify-editor">
        <div class="modify-editor-head">
          <h4>Action ${selectedPlan.flatIndex} parameters</h4>
          <span class="popover-sub">${esc(actionLabel(selectedPlan.entry.action))}</span>
        </div>
        ${renderActionEditor(selectedPlan)}
      </div>`
    : '';
  const help = state.modifyInfoOpen
    ? `<div class="modify-info" role="note">${
        selectedPlan
          ? actionNote(selectedPlan.entry.action)
          : 'Select an action above to see its help.'
      }</div>`
    : '';
  return `<div class="toolbar-popover" id="route-modify-popover" role="dialog" aria-label="Modify current actions">
    <div class="popover-head">
      <h3>Modify current actions</h3>
      <div class="popover-head-right">
        <span class="popover-sub">Row ${rowPlan.index + 1} · cast #${Number.isFinite(rowPlan.nominalCastCount) ? rowPlan.nominalCastCount : '?'}</span>
        ${infoButton()}
      </div>
    </div>
    ${help}
    <div class="modify-picker" role="group" aria-label="Actions in order">${picker}</div>
    ${editor}
  </div>`;
}

function renderRouteToolbar(plan: RoutePlan | null): string {
  if (!plan || !plan.rows.some((rowPlan) => rowPlan.row.id === state.selectedRowId)) return '';
  const rowPlan = plan.rows.find((rowPlan) => rowPlan.row.id === state.selectedRowId)!;
  const hasActions = rowPlan.actions.length > 0;
  const selectedActionExists =
    state.modifyActionId !== null &&
    rowPlan.actions.some((actionPlan) => actionPlan.entry.id === state.modifyActionId);
  const modifyActionId = selectedActionExists ? state.modifyActionId : null;
  const panel = state.toolbarPanel;
  const armed = state.armedTool;
  const armedHint =
    armed === 'delete'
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
        <button type="button" class="btn btn-small route-tool-btn" id="route-toolbar-add" data-click="toolbar-add-toggle" aria-expanded="${panel === 'add'}" aria-controls="route-add-popover" aria-haspopup="dialog" data-tooltip="${esc('Click a bubble to add that action. Non-cast actions are inserted before a cast; a cast is always last and only one cast fits per cell.')}">Add action</button>
        <button type="button" class="btn btn-small route-tool-btn" id="route-toolbar-modify" data-click="toolbar-modify-toggle" aria-expanded="${panel === 'modify'}" aria-controls="route-modify-popover" aria-haspopup="dialog" data-tooltip="${esc('Select an action above to open its parameter tooltip.')}" ${hasActions ? '' : 'disabled'}>Modify current actions</button>
        <button type="button" class="icon-btn route-tool-icon" id="route-toolbar-delete" data-click="arm-tool" data-tool="delete" aria-label="Delete an action" aria-pressed="${armed === 'delete'}" data-tooltip="${esc('Delete: click an action in this cell')}" ${hasActions ? '' : 'disabled'}>${iconSvg('delete')}</button>
        <button type="button" class="icon-btn route-tool-icon" id="route-toolbar-swap-left" data-click="arm-tool" data-tool="swap-left" aria-label="Swap an action with the action to its left" aria-pressed="${armed === 'swap-left'}" data-tooltip="${esc('Swap with left: click an action in this cell')}" ${hasActions ? '' : 'disabled'}>${iconSvg('left')}</button>
        <button type="button" class="icon-btn route-tool-icon" id="route-toolbar-swap-right" data-click="arm-tool" data-tool="swap-right" aria-label="Swap an action with the action to its right" aria-pressed="${armed === 'swap-right'}" data-tooltip="${esc('Swap with right: click an action in this cell')}" ${hasActions ? '' : 'disabled'}>${iconSvg('right')}</button>
        <button type="button" class="icon-btn route-toolbar-close" id="route-toolbar-close" data-click="toolbar-close" aria-label="Close cell tools" data-tooltip="${esc('Close cell tools.')}">${iconSvg('close')}</button>
      </div>
    </div>
  </section>`;
}

// ---------------------------------------------------------------------------
// Rendering: result
// ---------------------------------------------------------------------------

function statusInfo(result: RouteResult): {
  className: 'working' | 'failing';
  badge: string;
  title: string;
  description: string;
} {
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
    description:
      'One or more actions cannot be performed as written, or the useful buffs do not match. Every detected problem is listed below with its action.',
  };
}

function renderProblemItem(problem: Problem): string {
  let where = 'Result';
  let link = '';
  if (problem.scope === 'start') {
    where = 'Start state';
  } else if (problem.scope === 'action' && problem.actionIndex !== undefined) {
    where = `Action ${problem.actionIndex}${problem.actionLabel ? ` — ${problem.actionLabel}` : ''}`;
    link = `<a class="problem-link" href="#action-${problem.actionIndex}" data-click="scroll-action" data-index="${problem.actionIndex}">${esc(where)}</a>`;
  } else if (problem.scope === 'result') {
    where = 'Expected useful buffs';
  }
  return `<li class="problem-item">
    <div class="problem-where">${link || esc(where)}</div>
    <div class="problem-message">${esc(problem.message)}</div>
  </li>`;
}

function renderProblems(result: RouteResult): string {
  if (result.problems.length === 0) return '';
  return `<div class="problems">
    <h3><span aria-hidden="true">⚠</span> ${result.problems.length} problem${result.problems.length === 1 ? '' : 's'}</h3>
    <ol class="problem-list">${result.problems.map(renderProblemItem).join('')}</ol>
  </div>`;
}

function buffRow(
  label: string,
  expected: string,
  actual: string,
  match: boolean,
  isTotal = false,
): string {
  return `<tr class="${isTotal ? 'total-row' : ''}">
    <th scope="row">${esc(label)}</th>
    <td class="num">${esc(expected)}</td>
    <td class="num">${esc(actual)}</td>
    <td class="match-cell"><span class="match ${match ? 'match-ok' : 'match-bad'}">${match ? '✓' : '✗'}</span></td>
  </tr>`;
}

function renderBuffTable(result: RouteResult): string {
  const cfMatch = (result.expected.cf > 0) === (result.actual.cf > 0);
  const efMatch = (result.expected.ef > 0) === (result.actual.ef > 0);
  return `<div class="result-section">
    <h3 data-tooltip="${esc('Buffs are counted when a golden/wrath cookie is clicked. Spawned-but-unclicked cookies do not count. CF and EF are YES/NO because they do not stack with themselves; BS keeps its count.')}">Useful buffs</h3>
    <div class="table-scroll buff-table-scroll" tabindex="0" role="region" aria-label="Useful buffs table">
      <table class="buff-table">
        <thead>
          <tr><th scope="col">Buff</th><th scope="col">Expected</th><th scope="col">Actual</th><th scope="col">Match</th></tr>
        </thead>
        <tbody>
          ${buffRow('Click Frenzy (CF)', usefulValue('cf', result.expected.cf), usefulValue('cf', result.actual.cf), cfMatch)}
          ${buffRow('Building Special (BS)', String(result.expected.bs), String(result.actual.bs), result.expected.bs === result.actual.bs)}
          ${buffRow('Elder Frenzy (EF)', usefulValue('ef', result.expected.ef), usefulValue('ef', result.actual.ef), efMatch)}
          ${buffRow('Total', String(result.expectedTotal), String(result.actualTotal), result.expectedTotal === result.actualTotal, true)}
        </tbody>
      </table>
    </div>
  </div>`;
}

function statHtml(label: string, value: string, wide = false): string {
  return `<div class="stat${wide ? ' stat-wide' : ''}">
    <span class="stat-label">${esc(label)}</span>
    <span class="stat-value">${value}</span>
  </div>`;
}

function renderFinalState(result: RouteResult): string {
  const f = result.finalState;
  if (!f) return '';
  const refillsNote =
    f.refillsUsed > 0
      ? ` (refilled ${f.refillsUsed} time${f.refillsUsed === 1 ? '' : 's'})`
      : '';
  const seconds = formatMagic(f.frame / FPS);
  const buffsContent = f.activeBuffs.length
    ? `<div class="chip-list">${f.activeBuffs.map((b) => `<span class="buff-chip">${esc(b)}</span>`).join('')}</div>`
    : 'none';
  const onscreenStat = f.onscreen.length
    ? `<div class="stat stat-wide"><span class="stat-label">Onscreen cookies (${f.onscreen.length})</span><div class="stat-value"><div class="chip-list">${f.onscreen
        .map(
          (c) =>
            `<span class="cookie-chip cookie-${c.type}${c.usefulKind ? ` cookie-useful` : ''}">${esc(c.label)}</span>`,
        )
        .join('')}</div></div></div>`
    : '';
  const pendingStat = f.pendingGfds.length
    ? `<div class="stat stat-wide"><span class="stat-label">Pending GFD resolves (${f.pendingGfds.length})</span><div class="stat-value"><div class="chip-list">${f.pendingGfds
        .map(
          (p) =>
            `<span class="cookie-chip pending-chip">GFD #${p.seq}: ${esc(p.spellName)} — resolves ${p.dueFrame}</span>`,
        )
        .join('')}</div></div></div>`
    : '';

  return `<div class="result-section">
    <h3>Final state</h3>
    <div class="stat-grid">
      ${statHtml('Frame', `${f.frame} (${seconds}s)`)}
      ${statHtml('Final magic / max', `${esc(formatMagic(f.magic))} / ${f.magicM}${esc(refillsNote)}`)}
      ${onscreenStat}
      ${pendingStat}
      <div class="stat stat-wide"><span class="stat-label">Active buffs (no expiry tracking)</span><div class="stat-value${f.activeBuffs.length ? '' : ' muted'}">${buffsContent}</div></div>
    </div>
  </div>`;
}

function changeDisplay(before: string, after: string): string {
  return before === after ? before : `${before} → ${after}`;
}

function stepRow(step: StepSummary): string {
  const hasProblem = step.problems.length > 0;
  const frames = changeDisplay(String(step.frameStart), String(step.frameEnd));
  const problemMark = hasProblem
    ? '<span class="step-problem-mark" data-tooltip="This action has a problem"><span aria-hidden="true">⚠</span><span class="sr-only">Problem: </span></span> '
    : '';
  return `<tr class="${hasProblem ? 'step-problem' : ''}">
    <td class="num"><a href="#action-${step.index}" data-click="scroll-action" data-index="${step.index}">${step.index}</a></td>
    <td class="step-action">${problemMark}${esc(step.label)}</td>
    <td class="num">${frames}</td>
    <td class="num">${changeDisplay(esc(formatMagic(step.magicBefore)), esc(formatMagic(step.magicAfter)))}</td>
    <td class="num">${changeDisplay(String(step.magicMBefore), String(step.magicMAfter))}</td>
    <td class="num">${changeDisplay(String(step.towersBefore), String(step.towersAfter))}</td>
    <td class="num">${changeDisplay(String(step.castCountBefore), String(step.castCountAfter))}</td>
    <td class="num">${changeDisplay(String(step.onscreenBefore), String(step.onscreenAfter))}</td>
    <td class="num">${changeDisplay(String(step.pendingBefore), String(step.pendingAfter))}</td>
  </tr>`;
}

function renderSteps(result: RouteResult): string {
  if (result.steps.length === 0) {
    return `<details class="subdetails">
      <summary>Action summary (0 actions)</summary>
      <p class="empty-note">The route has no actions.</p>
    </details>`;
  }
  return `<details class="subdetails">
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

function traceStateText(event: TraceEvent): string | null {
  if (
    event.magic === undefined ||
    event.magicM === undefined ||
    event.onscreenCount === undefined ||
    event.pendingCount === undefined
  ) {
    return null;
  }
  const gcs = `${event.onscreenCount}GC${event.onscreenCount === 1 ? '' : 's'}`;
  return `${formatStandardForm(event.magic, event.magicM)}, ${gcs}, ${event.pendingCount} pending`;
}

function traceEventHtml(event: TraceEvent): string {
  const tone = event.tone ?? 'neutral';
  const state = traceStateText(event);
  return `<li class="trace-event trace-${tone}">
    <div class="trace-meta">
      <span class="chip frame-chip">frame ${event.frame}</span>
      ${event.actionIndex !== undefined ? `<span class="chip action-chip">row ${event.actionIndex}</span>` : ''}
      <span class="chip kind-chip kind-${esc(event.kind)}">${esc(event.kind)}</span>
    </div>
    <div class="trace-content">
      <strong>${esc(event.title)}</strong>
      ${event.detail ? `<p>${esc(event.detail)}</p>` : ''}
    </div>
    ${state ? `<span class="trace-state">${esc(state)}</span>` : ''}
  </li>`;
}

function renderTrace(result: RouteResult): string {
  return `<details class="subdetails">
    <summary>Simulation trace (${result.events.length} event${result.events.length === 1 ? '' : 's'})</summary>
    <ol class="trace-list">${result.events.map(traceEventHtml).join('')}</ol>
  </details>`;
}

function renderResultContext(result: RouteResult): string {
  const s = result.startSummary;
  if (!s) return '';
  return `<div class="result-context">
    <span><strong>Seed</strong> <code>${esc(s.seed)}</code></span>
    <span><strong>Start cast count</strong> <code>${s.startingCastCount}</code></span>
    <span><strong>Level</strong> ${s.towerLevel}</span>
    <span><strong>Metamax</strong> ${s.metamax}</span>
    <span><strong>Initial towers</strong> ${s.initialTowerCount}</span>
    <span><strong>Initial magic</strong> ${esc(formatMagic(s.initialMagic))} / ${s.initialMagicM}</span>
    <span><strong>Expected</strong> ${esc(usefulConclusion(s.expected))}</span>
  </div>`;
}

function renderResultPanel(result: RouteResult): string {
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
    ${hasSimulation ? renderSteps(result) : ''}
    ${hasSimulation ? renderTrace(result) : ''}
    ${hasSimulation && result.pendingGfds.length > 0
      ? `<p class="pending-note">Route ended with ${result.pendingGfds.length} unresolved GFD resolve${result.pendingGfds.length === 1 ? '' : 's'}. Pending GFDs at route end are allowed and were not resolved.</p>`
      : ''}
  </section>`;
}

function renderResultPlaceholder(): string {
  return `<section class="panel result-placeholder">
    <div class="placeholder-mark" aria-hidden="true">✓</div>
    <div>
      <h2>Result</h2>
      <p>Press <strong>Check route</strong> to simulate the route. You will get <strong>WORKING</strong> or <strong>FAILING</strong>, the detected problems with action numbers, expected vs actual useful buffs, and a frame-by-frame trace.</p>
    </div>
  </section>`;
}

function refreshResultRegionDom(): void {
  const region = document.getElementById('result-region');
  if (region) {
    region.innerHTML = state.result ? renderResultPanel(state.result) : renderResultPlaceholder();
  }
}

/**
 * Re-render the route table and result without replacing the focused form
 * control. Used while typing so the browser keeps the caret in the input.
 */
function refreshRouteDom(opts: { toolbar?: boolean } = {}): void {
  const seedSpecified = state.start.seed.trim() !== '';
  const plan = seedSpecified ? computeRoutePlan() : null;
  const routeSection = document.getElementById('route-section');
  if (routeSection) {
    const holder = document.createElement('div');
    holder.innerHTML = renderRouteSection(plan);
    const next = holder.firstElementChild;
    if (next) routeSection.replaceWith(next);
  }
  if (opts.toolbar) refreshToolbarDom(plan);
  root.querySelector('.app-shell')?.classList.toggle(
    'has-route-toolbar',
    Boolean(root.querySelector('.route-toolbar')),
  );
  refreshResultRegionDom();
}

function refreshToolbarDom(plan: RoutePlan | null): void {
  const existing = root.querySelector<HTMLElement>('.route-toolbar');
  const html = renderRouteToolbar(plan);
  if (existing) {
    if (html) {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      const next = holder.firstElementChild;
      if (next) existing.replaceWith(next);
    } else {
      existing.remove();
    }
  } else if (html) {
    root.querySelector('.app-shell')?.insertAdjacentHTML('beforeend', html);
  }
}

function updateModifyPickerLabel(entry: ActionForm): void {
  const picker = document.getElementById(`modify-pick-${entry.id}`);
  const spans = picker?.querySelectorAll('span');
  const label = spans && spans.length > 1 ? spans[spans.length - 1]! : null;
  if (label) label.textContent = chipActionText(entry.action);
}

function renderAssumptions(): string {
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



function renderApp(): string {
  const seedSpecified = state.start.seed.trim() !== '';
  const plan = seedSpecified ? computeRoutePlan() : null;
  const toolbarOpen =
    plan !== null && plan.rows.some((rowPlan) => rowPlan.row.id === state.selectedRowId);
  return `<div class="app-shell${toolbarOpen ? ' has-route-toolbar' : ''}">
    <header class="app-header">
      <div class="app-title">
        <h1 data-tooltip="${esc('Validate a Cookie Clicker Grimoire route against a game seed and starting cast count — with the exact seeded outcomes, magic math and GFD timing.')}">Grimoire Route Checker</h1>
      </div>
      <span class="version-pill">Cookie Clicker v2.058 model</span>
    </header>

    <main class="main-stack">
      ${renderStartSection()}
      ${renderRouteSection(plan)}
      <section id="result-region" aria-live="polite">${state.result ? renderResultPanel(state.result) : renderResultPlaceholder()}</section>
    </main>

    <footer class="app-footer">
      <p>Grimoire Route Checker · Not affiliated with Orteil / Dashnet</p>
    </footer>
    ${renderRouteToolbar(plan)}
  </div>`;
}

interface RenderOptions {
  /** Move keyboard focus to the result heading after rendering. */
  focusResult?: boolean;
  /** Explicit selector to focus after rendering (overrides automatic restore). */
  focusSelector?: string;
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return value.replace(/["\\]/g, '\\$&');
}

function render(opts: RenderOptions = {}): void {
  const active =
    document.activeElement instanceof HTMLElement && root.contains(document.activeElement)
      ? document.activeElement
      : null;

  // Restore focus by stable id / data attribute so re-rendering on a select,
  // checkbox or action move doesn't drop keyboard users to <body>.
  let restoreSelector: string | null = opts.focusSelector ?? null;
  if (!restoreSelector && active) {
    if (active.id) {
      restoreSelector = `#${cssEscape(active.id)}`;
    } else if (active.dataset.startField) {
      restoreSelector = `[data-start-field="${cssEscape(active.dataset.startField)}"]`;
    }
  }

  const scrollY = window.scrollY;
  hideTooltip();
  root.innerHTML = renderApp();
  window.scrollTo(0, scrollY);

  if (state.scrollToResult) {
    state.scrollToResult = false;
    const region = document.getElementById('result-region');
    region?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  if (opts.focusResult) {
    const heading = document.getElementById('result-heading');
    if (heading) heading.focus({ preventScroll: true });
  } else if (restoreSelector) {
    const el = root.querySelector<HTMLElement>(restoreSelector);
    el?.focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------------------
// State mutation helpers
// ---------------------------------------------------------------------------


function runCheck(): void {
  const plan = computeRoutePlan();
  state.result = withReachabilityProblems(plan);
  state.scrollToResult = true;
  // Checking is a click outside any nested tooltip: close the tooltip but keep
  // the selected cell and its sticky toolbar open.
  state.toolbarPanel = null;
  render({ focusResult: true });
}


// ---------------------------------------------------------------------------
// Persistence, export codes and import prompts
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'grimoire-route-checker:state';
const STORAGE_VERSION = 2;
const EXPORT_CODE_PREFIX = 'GRC2.';

/** The part of the app state that is saved, exported and restored. */
interface PersistedSnapshot {
  start: StartForm;
  /** One entry per route row, each containing that cell's actions in order. */
  rows: RouteAction[][];
  /** Whether a Check route result was on screen when the snapshot was taken. */
  checked: boolean;
  assumptionsOpen: boolean;
}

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
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function cloneStartForm(start: StartForm): StartForm {
  return {
    ...start,
    startingCookies: start.startingCookies.map((cookie) => ({ ...cookie })),
  };
}

function normalizeStartForm(raw: unknown): StartForm | null {
  if (!isRecord(raw)) return null;
  const base = defaultStart();
  const start = defaultStart();

  for (const field of START_STRING_FIELDS) {
    const value = raw[field];
    if (typeof value === 'string') {
      start[field] = value;
    } else if (value === undefined) {
      start[field] = base[field];
    } else {
      return null;
    }
  }

  const diBuff = raw.diBuff;
  if (diBuff === undefined) start.diBuff = base.diBuff;
  else if (isOneOf(diBuff, ['none', 'adept', 'inept'] as const)) start.diBuff = diBuff;
  else return null;

  const otherActiveBuffs = raw.otherActiveBuffs;
  if (otherActiveBuffs === undefined) start.otherActiveBuffs = base.otherActiveBuffs;
  else if (typeof otherActiveBuffs === 'boolean') start.otherActiveBuffs = otherActiveBuffs;
  else return null;

  const dragonflightActive = raw.dragonflightActive;
  if (dragonflightActive === undefined) start.dragonflightActive = base.dragonflightActive;
  else if (typeof dragonflightActive === 'boolean') start.dragonflightActive = dragonflightActive;
  else return null;

  const startingCookies = raw.startingCookies;
  if (startingCookies === undefined) {
    start.startingCookies = [];
  } else if (!Array.isArray(startingCookies)) {
    return null;
  } else {
    for (const rawCookie of startingCookies) {
      if (!isRecord(rawCookie)) return null;
      const type = rawCookie.type;
      if (type !== 'golden' && type !== 'wrath') return null;
      const allowed = STARTING_OUTCOME_OPTIONS[type].map((option) => option.value);
      if (!isOneOf(rawCookie.outcome, allowed)) return null;
      start.startingCookies.push({ type, outcome: rawCookie.outcome });
    }
  }

  return start;
}

function isOutcomeFilter(value: unknown): value is ClickOutcomeFilter {
  return (
    value === 'any' ||
    (typeof value === 'string' && Object.prototype.hasOwnProperty.call(OUTCOME_LABELS, value))
  );
}

function normalizeAction(raw: unknown): RouteAction | null {
  if (!isRecord(raw)) return null;
  switch (raw.type) {
    case 'cast':
      if (
        typeof raw.spell !== 'string' ||
        !Object.prototype.hasOwnProperty.call(SPELLS, raw.spell)
      ) {
        return null;
      }
      const zeroFrames = raw.zeroFrames;
      if (zeroFrames !== undefined && typeof zeroFrames !== 'boolean') return null;
      return { type: 'cast', spell: raw.spell as SpellId, zeroFrames: zeroFrames === true };

    case 'gfd-resolve':
      return { type: 'gfd-resolve' };

    case 'gfd-skip':
      return { type: 'gfd-skip' };

    case 'refill-magic':
      return { type: 'refill-magic' };

    case 'click-onscreen': {
      const cookieType = raw.cookieType;
      if (
        cookieType !== undefined &&
        cookieType !== 'any' &&
        cookieType !== 'golden' &&
        cookieType !== 'wrath'
      ) {
        return null;
      }
      const outcomeFilter = raw.outcomeFilter;
      if (!isOutcomeFilter(outcomeFilter)) return null;
      const order = raw.order;
      if (order !== undefined && order !== 'oldest' && order !== 'newest') return null;
      const spawnedOnly = raw.spawnedOnly;
      if (spawnedOnly !== undefined && typeof spawnedOnly !== 'boolean') return null;
      return {
        type: 'click-onscreen',
        outcomeFilter,
        spawnedOnly: spawnedOnly === true,
        ...(cookieType !== undefined ? { cookieType } : {}),
        ...(order !== undefined ? { order } : {}),
      };
    }

    case 'change-towers': {
      // The UI stores an unparsable/empty tower count as NaN; JSON cannot
      // represent NaN, so export it as null and restore it as NaN.
      const value = raw.amount;
      let amount: number;
      if (value === null || value === undefined) {
        amount = Number.NaN;
      } else if (typeof value === 'number') {
        amount = Number.isFinite(value) ? value : Number.NaN;
      } else if (typeof value === 'string') {
        const parsed = value.trim() === '' ? Number.NaN : Number(value);
        amount = Number.isFinite(parsed) ? parsed : Number.NaN;
      } else {
        return null;
      }
      const auto = raw.auto;
      if (auto !== undefined && typeof auto !== 'boolean') return null;
      return { type: 'change-towers', amount, auto: auto === true };
    }

    case 'wait': {
      const value = raw.frames;
      let frames: number;
      if (value === null || value === undefined) {
        frames = Number.NaN;
      } else if (typeof value === 'number') {
        frames = Number.isFinite(value) ? value : Number.NaN;
      } else if (typeof value === 'string') {
        const parsed = value.trim() === '' ? Number.NaN : Number(value);
        frames = Number.isFinite(parsed) ? parsed : Number.NaN;
      } else {
        return null;
      }
      return { type: 'wait', frames };
    }

    case 'change-season': {
      const season = raw.season;
      if (!isOneOf(season, SEASON_OPTIONS.map((option) => option.value))) return null;
      return { type: 'change-season', season };
    }

    case 'change-auras': {
      const auras = raw.auras;
      if (!isOneOf(auras, AURA_OPTIONS.map((option) => option.value))) return null;
      return { type: 'change-auras', auras };
    }

    default:
      return null;
  }
}

function normalizeSnapshot(raw: unknown): PersistedSnapshot | null {
  if (!isRecord(raw) || raw.version !== STORAGE_VERSION) return null;
  const start = normalizeStartForm(raw.start);
  if (!start) return null;
  if (!Array.isArray(raw.rows) || raw.rows.length === 0) return null;

  const rows: RouteAction[][] = [];
  for (const rawRow of raw.rows) {
    if (!Array.isArray(rawRow)) return null;
    const actions: RouteAction[] = [];
    for (let index = 0; index < rawRow.length; index += 1) {
      const action = normalizeAction(rawRow[index]);
      if (!action) return null;
      // A cast must be the last action in its cell (and therefore one cast max).
      if (action.type === 'cast' && index !== rawRow.length - 1) return null;
      actions.push(action);
    }
    rows.push(actions);
  }

  return {
    start,
    rows,
    checked: typeof raw.checked === 'boolean' ? raw.checked : false,
    assumptionsOpen: typeof raw.assumptionsOpen === 'boolean' ? raw.assumptionsOpen : false,
  };
}

function snapshotState(): PersistedSnapshot {
  return {
    start: cloneStartForm(state.start),
    rows: state.rows.map((row) => row.actions.map((entry) => cloneAction(entry.action))),
    checked: state.result !== null,
    assumptionsOpen: state.assumptionsOpen,
  };
}

function applySnapshot(snapshot: PersistedSnapshot): void {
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
  state.assumptionsOpen = snapshot.assumptionsOpen;
  state.committedTowerLevel = snapshot.start.towerLevel;
  state.modifyInfoOpen = false;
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

function savePersistedState(): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: STORAGE_VERSION, ...snapshotState() }),
    );
  } catch {
    // Storage can be unavailable or full (private mode, quota). The app still
    // works; only refresh-time restoration is lost.
  }
}

function restorePersistedState(): void {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(stored) as unknown;
    } catch {
      window.localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const snapshot = normalizeSnapshot(parsed);
    if (snapshot) applySnapshot(snapshot);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore unreadable storage and keep the defaults.
  }
}

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(encoded: string): string | null {
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function encodeExportCode(): string {
  return `${EXPORT_CODE_PREFIX}${encodeBase64Url(
    JSON.stringify({ version: STORAGE_VERSION, ...snapshotState() }),
  )}`;
}

function parseExportCode(code: string): PersistedSnapshot | null {
  const compact = code.replace(/\s+/g, '');
  if (!compact) return null;
  const payload = compact.startsWith(EXPORT_CODE_PREFIX)
    ? compact.slice(EXPORT_CODE_PREFIX.length)
    : compact;
  const json = decodeBase64Url(payload);
  if (json === null) return null;
  try {
    return normalizeSnapshot(JSON.parse(json) as unknown);
  } catch {
    return null;
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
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
  } catch {
    copied = false;
  } finally {
    helper.remove();
    previousFocus?.focus({ preventScroll: true });
  }
  return copied;
}

function setTransferStatus(message: string, tone: '' | 'success' | 'error' = ''): void {
  const status = document.getElementById('route-transfer-status');
  if (!status) return;
  status.textContent = message;
  status.dataset.tone = tone;
}

function removeDialog(dialog: HTMLDialogElement): void {
  try {
    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  } catch {
    // ignore
  }
  dialog.remove();
}

function focusImportCodeButton(): void {
  root.querySelector<HTMLElement>('[data-click="import-code"]')?.focus({ preventScroll: true });
}

function openImportDialog(): void {
  document
    .querySelectorAll<HTMLDialogElement>('dialog[data-role="transfer-dialog"]')
    .forEach((existing) => removeDialog(existing));

  const dialog = document.createElement('dialog');
  dialog.className = 'code-dialog';
  dialog.dataset.role = 'transfer-dialog';
  dialog.setAttribute('aria-labelledby', 'transfer-dialog-title');
  dialog.innerHTML = `<div class="code-dialog-body">
      <h2 id="transfer-dialog-title" data-tooltip="${esc('Paste an exported code to restore the start state, route and check result. This replaces the current route.')}">Import route code</h2>
      <label class="sr-only" for="import-code-input">Exported route code</label>
      <textarea id="import-code-input" class="code-input" rows="4" spellcheck="false" autocomplete="off" autocapitalize="off" data-tooltip="${esc('Paste an exported code to restore the start state, route and check result. This replaces the current route.')}" placeholder="GRC2.…"></textarea>
      <p class="code-dialog-error" id="import-code-error" role="alert" hidden></p>
      <div class="code-dialog-actions">
        <button type="button" class="btn btn-ghost" data-dialog-action="cancel" data-tooltip="${esc('Close this dialog without importing.')}">Cancel</button>
        <button type="button" class="btn btn-primary" data-dialog-action="import" data-tooltip="${esc('Import the pasted route code.')}">Import route</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);
  try {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  } catch {
    dialog.setAttribute('open', '');
  }

  const input = dialog.querySelector<HTMLTextAreaElement>('#import-code-input');
  const error = dialog.querySelector<HTMLElement>('#import-code-error');
  const showError = (message: string): void => {
    if (!error) return;
    error.textContent = message;
    error.hidden = false;
  };
  const close = (): void => {
    removeDialog(dialog);
    focusImportCodeButton();
  };

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLElement>('[data-dialog-action]');
    if (!button) return;
    const action = button.dataset.dialogAction;
    if (action === 'cancel') {
      close();
      return;
    }
    if (action !== 'import') return;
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
      dialog.querySelector<HTMLElement>('[data-dialog-action="import"]')?.click();
    }
  });
  input?.focus();
}

function openExportDialog(code: string): void {
  document
    .querySelectorAll<HTMLDialogElement>('dialog[data-role="transfer-dialog"]')
    .forEach((existing) => removeDialog(existing));

  const dialog = document.createElement('dialog');
  dialog.className = 'code-dialog';
  dialog.dataset.role = 'transfer-dialog';
  dialog.setAttribute('aria-labelledby', 'transfer-dialog-title');
  dialog.innerHTML = `<div class="code-dialog-body">
      <h2 id="transfer-dialog-title" data-tooltip="${esc('Automatic copying was blocked. Select the code below and copy it manually.')}">Export code</h2>
      <label class="sr-only" for="export-code-output">Exported route code</label>
      <textarea id="export-code-output" class="code-input" rows="4" readonly spellcheck="false" data-tooltip="${esc('Automatic copying was blocked. Select the code below and copy it manually.')}">${esc(code)}</textarea>
      <div class="code-dialog-actions">
        <button type="button" class="btn btn-ghost" data-dialog-action="close" data-tooltip="${esc('Close this dialog.')}">Close</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);
  try {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  } catch {
    dialog.setAttribute('open', '');
  }

  const output = dialog.querySelector<HTMLTextAreaElement>('#export-code-output');
  const close = (): void => {
    removeDialog(dialog);
    root.querySelector<HTMLElement>('[data-click="export-code"]')?.focus({ preventScroll: true });
  };
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLElement>('[data-dialog-action]');
    if (button?.dataset.dialogAction === 'close') close();
  });
  output?.focus();
  output?.select();
}

function handleExportCode(): void {
  const code = encodeExportCode();
  const showManualCopy = (): void => {
    setTransferStatus('Copy failed — copy the code from the dialog.', 'error');
    openExportDialog(code);
  };
  void copyTextToClipboard(code).then(
    (copied) => {
      if (copied) {
        setTransferStatus('Exported code copied to clipboard.', 'success');
        return;
      }
      showManualCopy();
    },
    showManualCopy,
  );
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

function clearToolbarState(): void {
  state.selectedRowId = null;
  state.modifyActionId = null;
  state.toolbarPanel = null;
  state.armedTool = null;
  state.toolbarNotice = null;
  state.modifyInfoOpen = false;
}

/** Close only the nested Add/Modify tooltip, leaving the selected cell intact. */
function closeToolbarPanelDom(focusToggle = false): void {
  const panel = state.toolbarPanel;
  if (panel === null) return;
  state.toolbarPanel = null;
  state.modifyInfoOpen = false;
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

function rowCastOrderValid(row: RowForm): boolean {
  const castIndexes = row.actions
    .map((entry, index) => (entry.action.type === 'cast' ? index : -1))
    .filter((index) => index !== -1);
  return castIndexes.length <= 1 && (castIndexes.length === 0 || castIndexes[0] === row.actions.length - 1);
}

function applyArmedTool(row: RowForm, actionIndex: number): void {
  const entry = row.actions[actionIndex];
  if (!entry) return;
  const tool = state.armedTool;
  if (!tool) return;
  if (tool === 'delete') {
    row.actions.splice(actionIndex, 1);
    if (state.modifyActionId === entry.id) state.modifyActionId = null;
    state.armedTool = null;
    state.toolbarNotice = null;
    state.result = null;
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
  const neighbor = row.actions[neighborIndex]!;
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
  render({ focusSelector: `#plan-cell-${row.id}` });
}

function clearRoute(): void {
  state.nextRowId = 1;
  state.nextActionId = 1;
  state.rows = [
    { id: state.nextRowId++, actions: [] },
    { id: state.nextRowId++, actions: [] },
  ];
  state.result = null;
  state.scrollToResult = false;
  clearToolbarState();
  render({ focusSelector: '[data-click="clear-route"]' });
}

function handleClick(event: MouseEvent): void {
  const target = (event.target as Element | null)?.closest<HTMLElement>('[data-click]');
  if (!target) return;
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
      if (rowIndex === -1) return;
      state.selectedRowId = rowId;
      state.modifyActionId = null;
      state.modifyInfoOpen = false;
      state.toolbarPanel = null;
      state.armedTool = null;
      state.toolbarNotice = null;
      if (rowIndex === state.rows.length - 1) {
        state.rows.push(createRowForm());
        state.result = null;
      }
      render();
      return;
    }

    case 'action-chip': {
      const actionId = Number(target.dataset.actionId);
      const rowId = Number(target.dataset.rowId);
      const location = findActionById(actionId);
      if (!location || location.row.id !== rowId) return;
      if (state.armedTool && state.selectedRowId === rowId) {
        applyArmedTool(location.row, location.actionIndex);
        return;
      }
      state.selectedRowId = rowId;
      state.armedTool = null;
      state.toolbarNotice = null;
      state.toolbarPanel = 'modify';
      state.modifyActionId = actionId;
      state.modifyInfoOpen = false;
      render();
      return;
    }

    case 'toolbar-add-toggle': {
      if (state.selectedRowId === null || findRowIndex(state.selectedRowId) === -1) return;
      state.armedTool = null;
      state.toolbarNotice = null;
      if (state.toolbarPanel === 'add') {
        state.toolbarPanel = null;
      } else {
        state.toolbarPanel = 'add';
        state.modifyActionId = null;
      }
      render();
      return;
    }

    case 'toolbar-modify-toggle': {
      const row = state.rows.find((item) => item.id === state.selectedRowId);
      if (!row || row.actions.length === 0) return;
      state.armedTool = null;
      state.toolbarNotice = null;
      if (state.toolbarPanel === 'modify') {
        state.toolbarPanel = null;
      } else {
        state.toolbarPanel = 'modify';
        if (
          state.modifyActionId === null ||
          !row.actions.some((entry) => entry.id === state.modifyActionId)
        ) {
          state.modifyActionId = null;
        }
      }
      render();
      return;
    }

    case 'pick-modify-action': {
      const actionId = Number(target.dataset.actionId);
      const location = findActionById(actionId);
      if (!location || location.row.id !== state.selectedRowId) return;
      state.toolbarPanel = 'modify';
      state.modifyActionId = actionId;
      state.modifyInfoOpen = false;
      render();
      return;
    }

    case 'toggle-modify-info': {
      state.modifyInfoOpen = !state.modifyInfoOpen;
      render();
      return;
    }

    case 'add-action-bubble': {
      const type = target.dataset.actionType as ActionType | undefined;
      const row = state.rows.find((item) => item.id === state.selectedRowId);
      if (!type || !(type in ACTION_TYPE_LABEL) || !row) return;
      if (type === 'cast' && rowHasCast(row)) return;
      const entry: ActionForm = { id: state.nextActionId++, action: defaultAction(type) };
      if (type === 'cast') {
        row.actions.push(entry);
      } else {
        const castIndex = row.actions.findIndex((item) => item.action.type === 'cast');
        if (castIndex === -1) row.actions.push(entry);
        else row.actions.splice(castIndex, 0, entry);
      }
      state.modifyActionId = null;
      state.armedTool = null;
      state.toolbarNotice = null;
      state.result = null;
      render();
      return;
    }

    case 'arm-tool': {
      const tool = target.dataset.tool as ArmedTool | undefined;
      const row = state.rows.find((item) => item.id === state.selectedRowId);
      if (!tool || !row || row.actions.length === 0) return;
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
      if (state.rows.length <= 1) return;
      const removed = state.rows.pop()!;
      if (state.selectedRowId === removed.id) {
        const newLast = state.rows[state.rows.length - 1]!;
        state.selectedRowId = newLast.id;
        state.modifyActionId = null;
      }
      state.toolbarPanel = null;
      state.armedTool = null;
      state.toolbarNotice = null;
      state.result = null;
      const selectedRowId = state.selectedRowId;
      render({
        focusSelector:
          selectedRowId !== null ? `#plan-cell-${selectedRowId}` : '#remove-last-row',
      });
      return;
    }

    case 'add-start-cookie': {
      const type = target.dataset.cookieType === 'wrath' ? 'wrath' : 'golden';
      state.start.startingCookies.push({ type, outcome: 'other' });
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
      state.result = null;
      const nextIndex = Math.min(index, state.start.startingCookies.length - 1);
      const focusSelector =
        state.start.startingCookies.length > 0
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

function findActionPlanById(actionId: number): ActionPlan | null {
  const plan = computeRoutePlan();
  for (const rowPlan of plan.rows) {
    const found = rowPlan.actions.find((actionPlan) => actionPlan.entry.id === actionId);
    if (found) return found;
  }
  return null;
}

function applyMetamaxMagicInput(raw: string): void {
  const target = Number(raw);
  const level = startTowerLevel();
  if (raw.trim() === '' || !Number.isFinite(target)) return;
  if (!Number.isInteger(level) || level < 1) return;
  const lookup = towerCountForMagicM(target, level);
  state.start.metamax = String(lookup.towers);
  const right = document.getElementById('start-metamax') as HTMLInputElement | null;
  if (right) right.value = String(lookup.towers);
}

function applyInitialTowersMagicInput(raw: string): void {
  const target = Number(raw);
  const level = startTowerLevel();
  if (raw.trim() === '' || !Number.isFinite(target)) return;
  if (!Number.isInteger(level) || level < 1) return;
  const metamax = startMetamax();
  const cap = Number.isInteger(metamax) && metamax >= 1 ? metamax : undefined;
  const lookup = towerCountForMagicM(target, level, { cap });
  state.start.initialTowerCount = String(lookup.towers);
  const right = document.getElementById('start-initial-towers') as HTMLInputElement | null;
  if (right) right.value = String(lookup.towers);
}

function applyChangeTowersMagicInput(actionId: number, raw: string): boolean {
  const location = findActionById(actionId);
  if (!location || location.entry.action.type !== 'change-towers') return false;
  const target = Number(raw);
  const level = startTowerLevel();
  if (raw.trim() === '' || !Number.isFinite(target)) return false;
  if (!Number.isInteger(level) || level < 1) return false;
  const metamax = startMetamax();
  const cap = Number.isInteger(metamax) && metamax >= 1 ? metamax : undefined;
  const lookup = towerCountForMagicM(target, level, { cap });
  location.entry.action.amount = lookup.towers;
  const right = document.getElementById('modify-action-towers') as HTMLInputElement | null;
  if (right) right.value = String(lookup.towers);
  return true;
}

/**
 * Recompute the metamax, initial towers and every change-towers action when
 * the tower level is committed. Max magic is preserved where possible; when a
 * split lookup cannot hit it exactly, the lowest achievable max magic above
 * the request is used, and the metamax caps the tower count.
 */
function commitTowerLevelChange(): void {
  const oldLevel = numOrNaN(state.committedTowerLevel);
  const newLevel = startTowerLevel();
  state.committedTowerLevel = state.start.towerLevel;
  if (
    !Number.isInteger(oldLevel) ||
    oldLevel < 1 ||
    !Number.isInteger(newLevel) ||
    newLevel < 1 ||
    oldLevel === newLevel
  ) {
    return;
  }

  const oldMetamax = startMetamax();
  let newMetamax = oldMetamax;
  if (Number.isInteger(oldMetamax) && oldMetamax >= 1) {
    const oldMetamaxMagic = computeMagicM(oldMetamax, oldLevel);
    const lookup = towerCountForMagicM(oldMetamaxMagic, newLevel);
    newMetamax = lookup.towers;
    state.start.metamax = String(newMetamax);
  }

  const initRaw = state.start.initialTowerCount.trim();
  if (initRaw !== '') {
    const oldInitTowers = Number(initRaw);
    if (Number.isInteger(oldInitTowers) && oldInitTowers >= 0) {
      const oldInitMagic = computeMagicM(oldInitTowers, oldLevel);
      const cap =
        Number.isInteger(newMetamax) && newMetamax >= 1 ? newMetamax : undefined;
      const lookup = towerCountForMagicM(oldInitMagic, newLevel, { cap });
      state.start.initialTowerCount = String(lookup.towers);
    }
  }

  for (const row of state.rows) {
    for (const entry of row.actions) {
      const action = entry.action;
      if (action.type !== 'change-towers') continue;
      if (!Number.isInteger(action.amount) || action.amount < 0) continue;
      const oldMaxMagic = computeMagicM(action.amount, oldLevel);
      const cap =
        Number.isInteger(newMetamax) && newMetamax >= 1 ? newMetamax : undefined;
      const lookup = towerCountForMagicM(oldMaxMagic, newLevel, { cap });
      action.amount = lookup.towers;
    }
  }
}

function handleInput(event: Event): void {
  const target = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  if (!(target instanceof HTMLElement)) return;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.type === 'checkbox') return; // handled on change

  const startField = target.dataset.startField;
  if (startField) {
    const value = target.value;
    if (startField === 'metamaxMagic') {
      applyMetamaxMagicInput(value);
    } else if (startField === 'initialTowersMagic') {
      applyInitialTowersMagicInput(value);
    } else {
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
          (state.start as unknown as Record<string, string>)[startField] = value;
          break;
        default:
          return;
      }
    }
    state.result = null;
    if (state.start.seed.trim() === '') clearToolbarState();
    // Target only the derived DOM so this start-state input keeps focus and
    // its caret position while the numbers are typed (no backwards input).
    updateStartHints();
    refreshRouteDom({ toolbar: true });
    return;
  }

  const actionIdRaw = target.dataset.actionId;
  const actionField = target.dataset.actionField;
  if (actionIdRaw !== undefined) {
    const actionId = Number(actionIdRaw);
    const location = findActionById(actionId);
    if (!location) return;
    if (actionField === 'amount' && location.entry.action.type === 'change-towers') {
      const raw = target.value.trim();
      location.entry.action.amount = raw === '' ? Number.NaN : Number(raw);
      const left = document.getElementById('modify-action-towers-magic') as HTMLInputElement | null;
      if (left) left.value = magicMText(location.entry.action.amount, startTowerLevel());
      state.result = null;
      // Leave the toolbar (and its focused number input) in place; only the
      // table chip, result placeholder and picker label need refreshing.
      refreshRouteDom({ toolbar: false });
      updateModifyPickerLabel(location.entry);
      return;
    }
    if (actionField === 'amountMagic' && location.entry.action.type === 'change-towers') {
      const applied = applyChangeTowersMagicInput(actionId, target.value);
      if (!applied) return;
      state.result = null;
      refreshRouteDom({ toolbar: false });
      updateModifyPickerLabel(location.entry);
      return;
    }
    if (actionField === 'frames' && location.entry.action.type === 'wait') {
      const raw = target.value.trim();
      location.entry.action.frames = raw === '' ? Number.NaN : Number(raw);
      state.result = null;
      refreshRouteDom({ toolbar: false });
      updateModifyPickerLabel(location.entry);
      return;
    }
  }
}

function handleChange(event: Event): void {
  const target = event.target as HTMLElement;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;

  // Start fields
  const startField = target.dataset.startField;
  if (startField) {
    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      if (startField === 'expectedCf' || startField === 'expectedEf') {
        state.start[startField] = target.checked ? '1' : '0';
      } else {
        (state.start as unknown as Record<string, boolean>)[startField] = target.checked;
      }
    } else if (target instanceof HTMLSelectElement && startField === 'diBuff') {
      state.start.diBuff = target.value as DiBuff;
    } else if (target instanceof HTMLInputElement) {
      if (startField === 'towerLevel') {
        state.start.towerLevel = target.value;
        commitTowerLevelChange();
      } else if (startField === 'metamaxMagic') {
        applyMetamaxMagicInput(target.value);
      } else if (startField === 'initialTowersMagic') {
        applyInitialTowersMagicInput(target.value);
      } else if (startField === 'metamax' || startField === 'initialTowerCount') {
        (state.start as unknown as Record<string, string>)[startField] = target.value;
      } else {
        return;
      }
    } else {
      return;
    }
    state.result = null;
    if (state.start.seed.trim() === '') clearToolbarState();
    render();
    return;
  }

  // Starting onscreen cookie rows
  const cookieIndexRaw = target.dataset.cookieIndex;
  if (cookieIndexRaw !== undefined) {
    const index = Number(cookieIndexRaw);
    const cookie = state.start.startingCookies[index];
    if (!cookie) return;
    const field = target.dataset.cookieField;
    if (field === 'type') {
      cookie.type = target.value === 'wrath' ? 'wrath' : 'golden';
      const allowed = STARTING_OUTCOME_OPTIONS[cookie.type].map((o) => o.value);
      if (!allowed.includes(cookie.outcome)) cookie.outcome = 'other';
    } else if (field === 'outcome') {
      cookie.outcome = target.value as StartingOutcome;
    } else {
      return;
    }
    state.result = null;
    render();
    return;
  }

  // Modify-toolbar action parameters
  const actionIdRaw = target.dataset.actionId;
  if (actionIdRaw !== undefined) {
    const location = findActionById(Number(actionIdRaw));
    if (!location) return;
    const field = target.dataset.actionField;
    const action = location.entry.action;
    if (action.type === 'cast' && field === 'spell') {
      action.spell = target.value as SpellId;
    } else if (action.type === 'cast' && field === 'zeroFrames' && target instanceof HTMLInputElement) {
      action.zeroFrames = target.checked;
    } else if (action.type === 'click-onscreen') {
      if (field === 'cookieType' && target instanceof HTMLSelectElement) {
        action.cookieType = target.value as 'any' | CookieType;
      } else if (field === 'outcomeFilter' && target instanceof HTMLSelectElement) {
        action.outcomeFilter = target.value as ClickOutcomeFilter;
      } else if (field === 'order' && target instanceof HTMLSelectElement) {
        action.order = target.value as ClickOrder;
      } else if (field === 'spawnedOnly' && target instanceof HTMLInputElement) {
        action.spawnedOnly = target.checked;
      } else {
        return;
      }
    } else if (action.type === 'change-towers' && field === 'auto' && target instanceof HTMLInputElement) {
      if (target.checked) {
        action.auto = true;
      } else {
        const plan = findActionPlanById(location.entry.id);
        const magicAtPoint = plan?.step?.magicBefore;
        if (magicAtPoint !== undefined && Number.isFinite(magicAtPoint)) {
          action.amount = autoTowerCountForMagic(
            magicAtPoint,
            startTowerLevel(),
            startMetamax(),
          );
        }
        action.auto = false;
      }
    } else if (action.type === 'change-towers' && field === 'amountMagic') {
      applyChangeTowersMagicInput(location.entry.id, target.value);
    } else if (action.type === 'change-towers' && field === 'amount') {
      const raw = target.value.trim();
      action.amount = raw === '' ? Number.NaN : Number(raw);
    } else if (action.type === 'wait' && field === 'frames') {
      const raw = target.value.trim();
      action.frames = raw === '' ? Number.NaN : Number(raw);
    } else if (action.type === 'change-season' && field === 'season') {
      action.season = target.value as Season;
    } else if (action.type === 'change-auras' && field === 'auras') {
      action.auras = target.value as AuraConfig;
    } else {
      return;
    }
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
  if (
    (event.key === 'Enter' || event.key === ' ') &&
    target instanceof HTMLElement &&
    target.matches('[data-click="select-cell"]')
  ) {
    event.preventDefault();
    target.click();
  }
});
root.addEventListener(
  'toggle',
  (event) => {
    const el = event.target;
    if (el instanceof HTMLDetailsElement && el.dataset.role === 'assumptions') {
      state.assumptionsOpen = el.open;
      savePersistedState();
    }
  },
  true,
);

// Nested tooltips (Add/Modify) close on an outside click or Escape, while the
// sticky toolbar itself stays open until its explicit Close button. The click
// target is checked by its original ancestry, so this still works after the
// root click handler has re-rendered the table.
document.addEventListener('click', (event) => {
  if (state.toolbarPanel === null) return;
  const target = event.target as Element | null;
  if (!target) return;
  if (
    target.closest('.toolbar-popover') ||
    target.closest('[data-click="toolbar-add-toggle"]') ||
    target.closest('[data-click="toolbar-modify-toggle"]') ||
    target.closest('[data-click="action-chip"]')
  ) {
    return;
  }
  state.armedTool = null;
  state.toolbarNotice = null;
  closeToolbarPanelDom();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (document.querySelector('dialog[open]')) return;
  if (state.toolbarPanel !== null) {
    closeToolbarPanelDom(true);
  } else if (state.armedTool !== null) {
    state.armedTool = null;
    state.toolbarNotice = null;
    render();
    savePersistedState();
  }
});

initTooltips();
render();
// Keep localStorage populated from the very first load (including defaults),
// so a refresh always restores exactly what is on screen.
savePersistedState();

// If the inline boot fallback was shown because the module loaded slowly, hide it.
const bootError = document.getElementById('boot-error');
if (bootError) bootError.hidden = true;
