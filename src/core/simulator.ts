/**
 * Event-driven Grimoire route simulator.
 *
 * The model is deliberately explicit and documented in `ASSUMPTIONS`. It is
 * built from the Cookie Clicker v2.058 source in `cookieclicker-src/`, the
 * FtHoF Planner v6.1 guide, and the user's decisions on route semantics:
 *
 *   - Most actions happen instantly at the current 30-fps logic frame, except:
 *       * A spell-casting action consumes one frame unless its 0-frames
 *         checkbox is on.
 *       * "Wait" advances an explicit number of frames.
 *       * "Change tower count" sets the count and waits to the next 5-frame
 *         max-magic update (0-4 frames; immediate if the current frame is a
 *         multiple of 5).
 *       * "GFD resolve" waits to the oldest pending GFD's due frame
 *         (cast frame + 30) and resolves strictly that GFD. Other pending
 *         GFDs resolve automatically at cast+30 whenever time advances.
 *   - Sugar-lump refills are explicit instant actions (+100 magic capped at
 *     max, at most two actual refills per route).
 *   - Magic regenerates every elapsed frame with the game formula.
 *   - RA/SE/ST free-skip behaviour, GFD refunds, and GFD/SI/RB/valentines RNG
 *     are modeled per source; see ASSUMPTIONS.
 */

import {
  AURA_OPTIONS,
  FPS,
  GFD_RESOLVE_FRAMES,
  MAGIC_UPDATE_INTERVAL,
  MAX_SUGAR_LUMP_REFILLS,
  SUGAR_LUMP_REFILL_AMOUNT,
  OUTCOME_GRANTS_BUFF,
  OUTCOME_LABELS,
  SEASON_OPTIONS,
  SPELLS,
  SPELL_ORDER,
  STARTING_OUTCOME_OPTIONS,
  type AuraConfig,
  type CookieOutcome,
  type CookieType,
  type Season,
  type SpellId,
  formatMagic,
  auraMultSI,
  outcomeUsefulKind,
} from './constants.js';
import {
  autoTowerCountForMagic,
  computeMagicM,
  doesBackfire,
  drawFtHoFOutcome,
  gfdEligiblePool,
  gfdInnerCost,
  getFailChance,
  getSpellCost,
  refillMagicFrame,
} from './formulas.js';
import {
  USEFUL_BUFF_NAMES,
  USEFUL_SHORT,
  actionLabel,
  auraLabel,
  clickFilterLabel,
  formatUsefulCounts,
  seasonLabel,
  spellName,
  startingCookieLabel,
  totalUseful,
  usefulCountsMatch,
} from './labels.js';
import { seededRandomForCast } from './rng.js';
import {
  EMPTY_USEFUL,
  type ClickOutcomeFilter,
  type CookieInfo,
  type CookieSource,
  type DiBuff,
  type FinalState,
  type OnscreenSummary,
  type PendingGfdSummary,
  type Problem,
  type RouteAction,
  type RouteResult,
  type StartConfig,
  type StartSummary,
  type StartingCookieInput,
  type StepSummary,
  type TraceEvent,
  type TraceKind,
  type TraceTone,
  type UsefulCounts,
  type UsefulEvent,
} from './types.js';

export const MODEL_VERSION = 'Cookie Clicker v2.058';

export const ASSUMPTIONS: readonly string[] = [
  'Game version is Cookie Clicker v2.058 (the code in cookieclicker-src/), at 30 logic frames per second.',
  'Actions are event-driven. Clicks, GFD skip, sugar-lump refills and season/aura changes are instant at the current frame. A spell-casting action takes one frame unless its "0-frames" checkbox is on (then it is instant). "Wait" advances an explicit number of frames. Tower-count changes wait to the next 5-frame max-magic update strictly after the current frame (5 frames at a tick, 1–4 at a non-tick). GFD resolves wait to cast frame + 30.',
  'Tower count changes take effect on the tower count immediately; max magic is recomputed only on frames where T % 5 === 0. Magic clamps to the new max at that update. The route starts at frame 0, where the initial max magic has already been computed, so a tower change at a tick (frame 0, 5, 10, ...) waits 5 frames to the next tick; at a non-tick frame it waits 1–4 frames. A tower change to the current count is a no-op and consumes no time.',
  'Each elapsed frame runs the game magic logic: at T % 5 === 0 recompute max magic and clamp; then refill by max(0.002, sqrt(magic / max(magicM, 100))) * 0.002, capped at max magic.',
  'Deterministic spell RNG is seedrandom(seed + "/" + spellsCastTotal), using an exact port of the game\'s embedded seedrandom. The starting cast count is the all-time spellsCastTotal, which is what seeds the RNG.',
  'A GFD cast schedules its chosen spell at cast frame + 30. Pending GFDs resolve automatically at their due frame whenever time advances to/past it, in cast order. A "GFD resolve" action waits to the oldest pending GFD\'s due frame and resolves strictly that one GFD; any other GFDs due in that same frame remain pending. "GFD skip" clears still-pending (not yet due) resolves; the GFD cast count and magic cost already paid are kept.',
  'GFD chooses its spell at cast time from the affordable pool [CBG, FtHoF, ST, SE, HC, SCP, RA, DI] using the first RNG draw of its row; the chosen spell and its half-cost are locked at cast. The inner spell resolves at resolve time using the resolve-time cast count, onscreen count, DI state, aura, season and Dragonflight buff; inner casts are passthrough (no extra cast-count increment).',
  'A chosen GFD spell that cannot be cast (insufficient magic at resolve) or returns -1 refunds the GFD self-cost (unclamped until the next logic frame). Direct casts with insufficient magic are route failures.',
  'GFD\'s chosen inner spell uses the normal fail chance but with a backfire floor of 50% (`Math.max(failChance, 0.5)`); high onscreen counts or Magic inept can push an FtHoF inner spell above 50%. For FtHoF only, every counted onscreen golden/wrath cookie adds +15% backfire chance. GFD itself cannot backfire.',
  'BuildingsOwned >= 10 is assumed, and at least one building type is assumed to have >= 10 (the game only grants a Building Special buff if such a building exists; otherwise the outcome falls back to Frenzy). The FtHoF building-special roll is therefore always consumed and a "building special" outcome always yields a useful BS buff (including from a wrath cookie started with that outcome; the 30% wrath Building Burden branch is not modeled). Building counts are otherwise not modeled.',
  'Grandmapocalypse is assumed OFF: Resurrect Abomination cannot spawn or pop a wrinkler, so direct RA always returns -1 (free no-op: no magic, no cast count) and GFD-selected RA always refunds the GFD cost.',
  'Spontaneous Edifice success is treated as the free skip achievable by temporarily owning 400+ of every building (and buying towers back before max magic updates). Direct SE success returns -1 (no magic, no cast count); GFD-selected SE success refunds the GFD cost. SE backfire resolves normally (costs magic, increments cast count, destroys a building).',
  'Stretch Time returns -1 (free no-op / GFD refund) iff no buffs are active at cast/resolve time; otherwise it resolves normally (costs magic, increments cast count; durations are not tracked).',
  'GFD resolutions happen after the due frame\'s magic logic (including any max-magic update/clamp on that frame) and before any actions at that frame. A GFD due at the same frame as a tower-count update resolves after that clamp/refill. A GFD refund\'s temporary magic overflow lasts until the next logic frame.',
  'Sugar-lump magic refills: a refill action adds +100 magic, capped at the current max magic (the game does M.magic += 100; M.magic = Math.min(M.magic, M.magicM)). It is an instant click and consumes no frames. At most two refills that actually apply are allowed per route (normal + caramelized lump; infinite lump supply assumed). As in the game\'s refill button (`if (M.magic < M.magicM)`), a refill while magic is at or above max does nothing, does not consume a refill, and is logged as a skipped refill; a third actual refill is a route failure.',
  'Active buffs never expire for the purposes of the checker. Active buffs are: starting DI buff, the starting "other active buffs" flag, starting Dragonflight, and any buff gained from clicking a cookie or from a spell result (e.g. CBG backfire -> Clot; Haggler/Pixies -> their buffs, removing the opposite buff; DI -> Magic adept/inept). DI success removes Magic inept; DI backfire removes Magic adept; Haggler/Pixies successes remove their opposite buffs and failures do the reverse.',
  'Only CF, BS and EF are useful buffs. They count only when the buff is actually granted by clicking a golden/wrath cookie; spawning a cookie without clicking it does not count. CF and EF do not stack with themselves, so they are treated as present/absent (YES/NO); BS stacks and is counted. Starting DI/other/Dragonflight buffs are not useful buffs.',
  'Click actions default to any golden/wrath cookie, oldest first. The "Spawned in-route?" checkbox restricts matching to cookies spawned by FtHoF or GFD during the route, excluding starting onscreen cookies.',
  'Starting onscreen cookies are user-specified as golden/wrath with outcome CF, BS, EF or Other. They count toward FtHoF\'s onscreen backfire penalty, are consumed on click, and "Other" grants no useful buff and no relevant active buff. Cookie types restrict outcomes: golden -> CF/BS/Other (golden cookies cannot give Elder Frenzy); wrath -> CF/EF/BS/Other (wrath cookies can give Click Frenzy, and a starting wrath BS is treated as the useful BS buff rather than the 30% Building Burden).',
  'Spawned FtHoF/GFD-FtHoF cookies keep their exact game outcome (including Frenzy, Lucky, Cookie Storm, Clot, Ruin, Cursed Finger, Blab, Free Sugar Lump, Cookie Storm Drop). Clicking a spawned non-useful buff outcome marks that buff active for ST purposes. Cookie Storm drops spawned by the Cookie Storm buff are not modeled.',
  'Seasons: only no season/Christmas and Valentine\'s Day. Valentine\'s adds exactly one RNG draw (the golden-cookie texture) before x/y positioning and outcome checks. Season at cast (direct FtHoF) or resolve (GFD inner FtHoF) matters.',
  'Auras: two slots, only none / Supreme Intellect / Reality Bending, no duplicate non-none aura. A fully trained dragon is assumed, so Reality Bending contributes 0.1x of Supreme Intellect. SI only: cost x0.90, fail x1.10; SI+RB: cost x0.89, fail x1.11; RB only: cost x0.99, fail x1.01. Aura/season changes are free and instant.',
  'Tower counts may be any whole number from 0 to metamax; at 0 towers the game magic formula still uses max(towers, 1) = 1, as in the source. The change-towers action\'s "auto" mode ignores its stored tower count and sets the lowest tower count (≥ 1, ≤ metamax) whose max magic is at least the magic present at that action. No natural golden-cookie spawns and no golden-cookie expiry are modeled; cookies stay onscreen until clicked or the route ends. Aura switching costs, building sacrifices, cookies/CpS, lumps, and other game systems are ignored.',
  'A direct GFD cast with no eligible spells (after paying its cost, no spell is affordable at half price) is a route failure. An empty GFD resolve action (no unresolved GFD) is a route failure. GFD skip with nothing pending is a harmless no-op. Pending GFDs left at route end are allowed and shown but are not resolved.',
  'A performable route whose actual useful buffs differ from the expectation (CF/EF present or absent, BS count) is FAILING. All detected problems are listed with their action index.',
];

// ---------------------------------------------------------------------------
// Internal state
// ---------------------------------------------------------------------------

interface PendingGfd {
  seq: number;
  spell: SpellId;
  /** Locked half-cost of the chosen spell at cast time. */
  cost: number;
  /** GFD's own cost at cast time; refunded if the inner cast fails/returns -1. */
  selfCost: number;
  castFrame: number;
  dueFrame: number;
  castActionIndex?: number;
}

type CastSource = 'direct' | 'gfd-inner';

interface CastOptions {
  source: CastSource;
  actionIndex?: number;
  actionLabel?: string;
  /** Locked cost for a GFD-resolved spell. */
  cost?: number;
  /** GFD inner spells use failChanceMax = 0.5. */
  failChanceMax?: number;
  passthrough?: boolean;
  gfd?: PendingGfd;
}

interface CastResult {
  ok: boolean;
  reason: 'cast' | 'noop' | 'insufficient-magic' | 'no-eligible-spells';
  spell: SpellId;
  castIndex: number;
  cost: number;
  roll?: number;
  failChance?: number;
  success?: boolean;
  chosenSpell?: SpellId;
  pool?: SpellId[];
  innerCost?: number;
  selfCost?: number;
  cookie?: CookieInfo;
  effect: string;
}

interface SimState {
  seed: string;
  startingCastCount: number;
  towerLevel: number;
  metamax: number;
  towerCount: number;
  magicM: number;
  magic: number;
  frame: number;
  spellsCastTotal: number;
  season: Season;
  auras: AuraConfig;
  activeBuffs: Set<string>;
  onscreen: CookieInfo[];
  pending: PendingGfd[];
  useful: UsefulCounts;
  usefulEvents: UsefulEvent[];
  events: TraceEvent[];
  problems: Problem[];
  steps: StepSummary[];
  nextCookieSeq: number;
  nextGfdSeq: number;
  refillsUsed: number;
  currentActionIndex?: number;
  currentActionLabel?: string;
  /** Most recent auto-resolved GFD, for a helpful empty-resolve message. */
  lastAutoResolved?: { seq: number; spell: SpellId; frame: number } | null;
}

interface NormalizedStart {
  seed: string;
  startingCastCount: number;
  towerLevel: number;
  metamax: number;
  initialTowerCount: number;
  initialMagic: number;
  expected: UsefulCounts;
  diBuff: DiBuff;
  otherActiveBuffs: boolean;
  dragonflightActive: boolean;
  startingCookies: StartingCookieInput[];
  initialMagicM: number;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function asFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return Number.NaN;
}

function isInteger(value: number): boolean {
  return Number.isFinite(value) && Number.isInteger(value);
}

function isSpellId(value: unknown): value is SpellId {
  return typeof value === 'string' && (SPELL_ORDER as readonly string[]).includes(value);
}

function safeCount(value: unknown): number {
  const n = asFiniteNumber(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

function safeExpected(expected: Partial<UsefulCounts> | undefined): UsefulCounts {
  return {
    cf: safeCount(expected?.cf),
    bs: safeCount(expected?.bs),
    ef: safeCount(expected?.ef),
  };
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function describeUnknown(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

// ---------------------------------------------------------------------------
// Start-state validation / normalization
// ---------------------------------------------------------------------------

interface StartValidation {
  errors: string[];
  normalized?: NormalizedStart;
}

function validateStartConfig(config: StartConfig): StartValidation {
  const errors: string[] = [];

  const seed = typeof config.seed === 'string' ? config.seed.trim() : '';
  if (!seed) errors.push('Seed is required (a game seed is usually 5 lowercase letters, e.g. "abcde").');

  const startingCastCount = asFiniteNumber(config.startingCastCount);
  if (!isInteger(startingCastCount) || startingCastCount < 0) {
    errors.push('Starting cast count must be a whole number ≥ 0 (the all-time spell count used by the RNG).');
  }

  const towerLevel = asFiniteNumber(config.towerLevel);
  if (!isInteger(towerLevel) || towerLevel < 1) {
    errors.push('Tower level must be a whole number ≥ 1.');
  }

  const metamax = asFiniteNumber(config.metamax);
  if (!isInteger(metamax) || metamax < 1) {
    errors.push('Metamax tower count must be a whole number ≥ 1.');
  }

  let initialTowerCount = metamax;
  if (config.initialTowerCount !== null && config.initialTowerCount !== undefined) {
    initialTowerCount = asFiniteNumber(config.initialTowerCount);
    if (!isInteger(initialTowerCount) || initialTowerCount < 0) {
      errors.push('Initial tower count must be a whole number ≥ 0, or left blank to use metamax.');
    } else if (isInteger(metamax) && initialTowerCount > metamax) {
      errors.push(`Initial tower count ${initialTowerCount} exceeds metamax (${metamax}).`);
    }
  }

  const canComputeMagic =
    isInteger(towerLevel) &&
    towerLevel >= 1 &&
    isInteger(initialTowerCount) &&
    initialTowerCount >= 0;
  const initialMagicM = canComputeMagic
    ? computeMagicM(initialTowerCount, towerLevel)
    : 0;

  let initialMagic = initialMagicM;
  if (config.initialMagic !== null && config.initialMagic !== undefined) {
    initialMagic = asFiniteNumber(config.initialMagic);
    if (!Number.isFinite(initialMagic) || initialMagic < 0) {
      errors.push('Initial magic must be a number ≥ 0, or left blank to start at full magic.');
    } else if (canComputeMagic && initialMagic > initialMagicM + 1e-9) {
      errors.push(
        `Initial magic ${formatMagic(initialMagic)} exceeds the maximum magic (${initialMagicM}) for ${initialTowerCount} tower(s) at level ${towerLevel}.`,
      );
    } else if (canComputeMagic) {
      initialMagic = Math.min(initialMagic, initialMagicM);
    }
  }

  const rawExpected = config.expected ?? (EMPTY_USEFUL as UsefulCounts);
  const expected: UsefulCounts = { cf: 0, bs: 0, ef: 0 };
  (['cf', 'bs', 'ef'] as const).forEach((key) => {
    const n = asFiniteNumber(rawExpected[key]);
    if (!isInteger(n) || n < 0) {
      errors.push(`Expected ${USEFUL_SHORT[key]} count must be a whole number ≥ 0.`);
    } else {
      expected[key] = n;
    }
  });

  if (!['none', 'adept', 'inept'].includes(config.diBuff)) {
    errors.push('Diminish Ineptitude state must be none, Magic adept, or Magic inept.');
  }

  const startingCookies: StartingCookieInput[] = [];
  if (!Array.isArray(config.startingCookies)) {
    errors.push('Starting onscreen cookies must be a list.');
  } else {
    config.startingCookies.forEach((cookie, index) => {
      const label = `Starting onscreen cookie #${index + 1}`;
      if (!cookie || (cookie.type !== 'golden' && cookie.type !== 'wrath')) {
        errors.push(`${label}: type must be golden or wrath.`);
        return;
      }
      const allowed = STARTING_OUTCOME_OPTIONS[cookie.type].map((o) => o.value);
      if (!allowed.includes(cookie.outcome)) {
        errors.push(
          `${label}: a ${cookie.type} cookie can only have outcome ${allowed.join(', ')}.`,
        );
        return;
      }
      startingCookies.push({ type: cookie.type, outcome: cookie.outcome });
    });
  }

  if (errors.length > 0) return { errors };

  return {
    errors,
    normalized: {
      seed,
      startingCastCount,
      towerLevel,
      metamax,
      initialTowerCount,
      initialMagic,
      expected,
      diBuff: config.diBuff,
      otherActiveBuffs: Boolean(config.otherActiveBuffs),
      dragonflightActive: Boolean(config.dragonflightActive),
      startingCookies,
      initialMagicM,
    },
  };
}

// ---------------------------------------------------------------------------
// Event / problem logging
// ---------------------------------------------------------------------------

interface EventOptions {
  actionIndex?: number;
  actionLabel?: string;
  tone?: TraceTone;
  frame?: number;
}

function pushEvent(
  state: SimState,
  kind: TraceKind,
  title: string,
  detail: string | undefined,
  opts: EventOptions = {},
): TraceEvent {
  const event: TraceEvent = {
    frame: opts.frame ?? state.frame,
    kind,
    title,
    detail,
    tone: opts.tone,
    actionIndex: opts.actionIndex,
    actionLabel: opts.actionLabel,
    magic: state.magic,
    magicM: state.magicM,
    onscreenCount: state.onscreen.length,
    pendingCount: state.pending.length,
  };
  state.events.push(event);
  return event;
}

function addActionProblem(state: SimState, message: string): void {
  const problem: Problem = {
    scope: 'action',
    actionIndex: state.currentActionIndex,
    actionLabel: state.currentActionLabel,
    message,
  };
  state.problems.push(problem);
  pushEvent(state, 'problem', 'Problem', message, {
    actionIndex: state.currentActionIndex,
    actionLabel: state.currentActionLabel,
    tone: 'bad',
  });
}

function addResultProblem(state: SimState, message: string): void {
  state.problems.push({ scope: 'result', message });
  pushEvent(state, 'problem', 'Result mismatch', message, { tone: 'bad' });
}

function makeStartProblem(message: string): Problem {
  return { scope: 'start', message };
}

// ---------------------------------------------------------------------------
// Cookies
// ---------------------------------------------------------------------------

function addSpawnedCookie(
  state: SimState,
  type: CookieType,
  outcome: CookieOutcome,
  source: Exclude<CookieSource, 'starting'>,
  spawnActionIndex?: number,
): CookieInfo {
  const seq = ++state.nextCookieSeq;
  const label = `${source === 'gfd-fthof' ? 'GFD FtHoF' : 'FtHoF'} ${type} cookie — ${OUTCOME_LABELS[outcome]}`;
  const cookie: CookieInfo = {
    seq,
    type,
    wrath: type === 'wrath',
    outcome,
    source,
    label,
    usefulKind: outcomeUsefulKind(outcome),
    createdFrame: state.frame,
    spawnActionIndex,
  };
  state.onscreen.push(cookie);
  return cookie;
}

function addStartingCookie(
  state: SimState,
  input: StartingCookieInput,
  index: number,
): CookieInfo {
  const outcome = input.outcome as CookieOutcome;
  const seq = ++state.nextCookieSeq;
  const label = startingCookieLabel(input, index);
  const cookie: CookieInfo = {
    seq,
    type: input.type,
    wrath: input.type === 'wrath',
    outcome,
    source: 'starting',
    label,
    usefulKind: outcomeUsefulKind(outcome),
    createdFrame: 0,
  };
  state.onscreen.push(cookie);
  return cookie;
}

function onscreenSummary(state: SimState): OnscreenSummary[] {
  return state.onscreen.map((c) => ({
    seq: c.seq,
    type: c.type,
    outcome: c.outcome,
    source: c.source,
    label: c.label,
    usefulKind: c.usefulKind,
  }));
}

function pendingSummary(state: SimState): PendingGfdSummary[] {
  return state.pending.map((p) => ({
    seq: p.seq,
    spell: p.spell,
    spellName: spellName(p.spell),
    castFrame: p.castFrame,
    dueFrame: p.dueFrame,
    cost: p.cost,
    selfCost: p.selfCost,
    castActionIndex: p.castActionIndex,
  }));
}

function currentFailChanceState(state: SimState) {
  return {
    aura: state.auras,
    hasMagicAdept: state.activeBuffs.has('Magic adept'),
    hasMagicInept: state.activeBuffs.has('Magic inept'),
    onscreenCount: state.onscreen.length,
  };
}

// ---------------------------------------------------------------------------
// Casting
// ---------------------------------------------------------------------------

function castSpellInternal(
  state: SimState,
  spell: SpellId,
  opts: CastOptions,
): CastResult {
  const castIndex = state.spellsCastTotal;
  const def = SPELLS[spell];
  const cost = opts.cost ?? getSpellCost(spell, state.magicM, state.auras);
  const magicBefore = state.magic;
  const countBefore = state.spellsCastTotal;
  const onscreenBefore = state.onscreen.length;
  const pendingBefore = state.pending.length;
  const eventBase: EventOptions = {
    actionIndex: opts.actionIndex,
    actionLabel: opts.actionLabel,
  };
  const sourceLabel = opts.source === 'gfd-inner' ? 'GFD inner ' : '';

  // The game checks `if (M.magic < cost) return false;` before seeding or
  // doing anything else.
  if (state.magic < cost) {
    pushEvent(
      state,
      'cast',
      `Cannot cast ${def.name} (row ${castIndex})`,
      `Requires ${formatMagic(cost)} magic, but only ${formatMagic(state.magic)} is available.`,
      { ...eventBase, tone: 'warn' },
    );
    return {
      ok: false,
      reason: 'insufficient-magic',
      spell,
      castIndex,
      cost,
      effect: 'insufficient magic',
    };
  }

  // Gambler's Fever Dream: no fail roll; the first draw picks the inner spell.
  if (spell === 'gfd') {
    state.lastAutoResolved = null;
    const selfCost = cost;
    const pool = gfdEligiblePool({
      magic: state.magic,
      magicM: state.magicM,
      aura: state.auras,
    });
    if (pool.length === 0) {
      pushEvent(
        state,
        'cast',
        `Cannot cast ${def.name} (row ${castIndex})`,
        `No eligible spells: after paying the ${formatMagic(selfCost)} magic GFD cost, not enough magic remains for any spell at half price.`,
        { ...eventBase, tone: 'warn' },
      );
      return {
        ok: false,
        reason: 'no-eligible-spells',
        spell,
        castIndex,
        cost,
        selfCost,
        pool,
        effect: 'no eligible spells',
      };
    }

    const rng = seededRandomForCast(state.seed, castIndex);
    const roll = rng();
    const chosen = pool[Math.floor(roll * pool.length)]!;
    const innerCost = gfdInnerCost(chosen, state.magicM, state.auras);
    const dueFrame = state.frame + GFD_RESOLVE_FRAMES;

    state.magic = Math.max(0, state.magic - selfCost);
    if (!opts.passthrough) state.spellsCastTotal += 1;
    state.lastAutoResolved = null;

    const pending: PendingGfd = {
      seq: ++state.nextGfdSeq,
      spell: chosen,
      cost: innerCost,
      selfCost,
      castFrame: state.frame,
      dueFrame,
      castActionIndex: opts.actionIndex,
    };
    state.pending.push(pending);

    pushEvent(
      state,
      'cast',
      `${sourceLabel}Cast ${def.name} (row ${castIndex}, cost ${formatMagic(selfCost)})`,
      `Roll ${roll.toFixed(6)} → chose ${spellName(chosen)} from ${pool.length} eligible spell(s) [${pool.map((s) => SPELLS[s].abbr).join(', ')}]. ` +
        `Locked inner cost ${formatMagic(innerCost)}; resolves at frame ${dueFrame}. ` +
        `Magic ${formatMagic(magicBefore)} → ${formatMagic(state.magic)}; cast count ${countBefore} → ${state.spellsCastTotal}; pending GFDs ${pendingBefore} → ${state.pending.length}.`,
      eventBase,
    );

    return {
      ok: true,
      reason: 'cast',
      spell,
      castIndex,
      cost: selfCost,
      roll,
      chosenSpell: chosen,
      pool,
      innerCost,
      selfCost,
      effect: `chose ${spellName(chosen)}`,
    };
  }

  // All non-GFD spells have a fail() branch: draw the success/backfire roll.
  let failChance = getFailChance(spell, currentFailChanceState(state));
  if (opts.failChanceMax !== undefined) {
    failChance = Math.max(failChance, opts.failChanceMax);
  }
  const rng = seededRandomForCast(state.seed, castIndex);
  const roll = rng();
  const success = !doesBackfire(roll, failChance);

  let out: number | undefined;
  let effect = '';
  let cookie: CookieInfo | undefined;

  switch (spell) {
    case 'fthof': {
      const drawn = drawFtHoFOutcome(
        rng,
        success,
        state.season,
        state.activeBuffs.has('Dragonflight'),
      );
      const type: CookieType = drawn.wrath ? 'wrath' : 'golden';
      cookie = addSpawnedCookie(
        state,
        type,
        drawn.outcome,
        opts.source === 'gfd-inner' ? 'gfd-fthof' : 'fthof',
        opts.actionIndex,
      );
      effect = `spawned ${type} cookie: ${OUTCOME_LABELS[drawn.outcome]}`;
      break;
    }
    case 'cbg': {
      if (!success) {
        state.activeBuffs.add('Clot');
        effect = 'backfired: Clot gained (active buff)';
      } else {
        effect = 'succeeded (cookies gained; not tracked)';
      }
      break;
    }
    case 'hc': {
      if (success) {
        state.activeBuffs.delete("Haggler's misery");
        state.activeBuffs.add("Haggler's luck");
        effect = "succeeded: Haggler's luck active (Haggler's misery removed)";
      } else {
        state.activeBuffs.delete("Haggler's luck");
        state.activeBuffs.add("Haggler's misery");
        effect = "backfired: Haggler's misery active (Haggler's luck removed)";
      }
      break;
    }
    case 'scp': {
      if (success) {
        state.activeBuffs.delete('Nasty goblins');
        state.activeBuffs.add('Crafty pixies');
        effect = 'succeeded: Crafty pixies active (Nasty goblins removed)';
      } else {
        state.activeBuffs.delete('Crafty pixies');
        state.activeBuffs.add('Nasty goblins');
        effect = 'backfired: Nasty goblins active (Crafty pixies removed)';
      }
      break;
    }
    case 'di': {
      if (success) {
        state.activeBuffs.delete('Magic inept');
        state.activeBuffs.add('Magic adept');
        effect = 'succeeded: Magic adept active (Magic inept removed)';
      } else {
        state.activeBuffs.delete('Magic adept');
        state.activeBuffs.add('Magic inept');
        effect = 'backfired: Magic inept active (Magic adept removed)';
      }
      break;
    }
    case 'st': {
      const hasBuffs = state.activeBuffs.size > 0;
      if (!hasBuffs) {
        out = -1;
        effect = 'returned -1: no active buffs to stretch/shorten (free no-op)';
      } else {
        effect = success
          ? 'succeeded: stretched active buffs (durations not tracked)'
          : 'backfired: shortened active buffs (durations not tracked)';
      }
      break;
    }
    case 'se': {
      if (success) {
        out = -1;
        effect = 'returned -1: SE success free skip (assumed 400 of every building; tower count unchanged)';
      } else {
        effect = 'backfired: destroyed a building (not modeled)';
      }
      break;
    }
    case 'ra': {
      out = -1;
      effect = success
        ? 'returned -1: success, but no wrinkler can spawn (Grandmapocalypse off)'
        : 'returned -1: backfire, but no wrinkler can be popped (Grandmapocalypse off)';
      break;
    }
  }

  if (out === -1) {
    // The game returns false: no cast-count increment, no magic spent.
    pushEvent(
      state,
      'cast',
      `${sourceLabel}Cast ${def.name} (row ${castIndex}, cost ${formatMagic(cost)}) → no effect`,
      `Roll ${roll.toFixed(6)} vs success threshold ${(1 - failChance).toFixed(6)} → ${success ? 'success' : 'backfire'}; ${effect}. ` +
        `Cast count stays ${countBefore}; magic stays ${formatMagic(state.magic)}.`,
      { ...eventBase, tone: 'neutral' },
    );
    return {
      ok: false,
      reason: 'noop',
      spell,
      castIndex,
      cost,
      roll,
      failChance,
      success,
      cookie,
      effect,
    };
  }

  if (!opts.passthrough) state.spellsCastTotal += 1;
  state.magic = Math.max(0, state.magic - cost);

  pushEvent(
    state,
    'cast',
    `${sourceLabel}Cast ${def.name} (row ${castIndex}, cost ${formatMagic(cost)})`,
    `Roll ${roll.toFixed(6)} vs success threshold ${(1 - failChance).toFixed(6)} → ${success ? 'success' : 'backfire'}` +
      `${opts.failChanceMax !== undefined ? ` (GFD inner: fail chance floored at ${formatPercent(opts.failChanceMax)})` : ''}; ${effect}. ` +
      `Magic ${formatMagic(magicBefore)} → ${formatMagic(state.magic)}; cast count ${countBefore} → ${state.spellsCastTotal}; onscreen ${onscreenBefore} → ${state.onscreen.length}.`,
    eventBase,
  );

  return {
    ok: true,
    reason: 'cast',
    spell,
    castIndex,
    cost,
    roll,
    failChance,
    success,
    cookie,
    effect,
  };
}

/** Execute a direct "Cast spell" action, adding a problem if the cast cannot happen. */
function performCastAction(
  state: SimState,
  actionIndex: number,
  label: string,
  spell: SpellId,
): void {
  if (!isSpellId(spell)) {
    addActionProblem(state, `Unknown spell "${String(spell)}".`);
    return;
  }
  const result = castSpellInternal(state, spell, {
    source: 'direct',
    actionIndex,
    actionLabel: label,
  });
  if (result.ok || result.reason === 'noop') return;

  const name = spellName(spell);
  if (result.reason === 'insufficient-magic') {
    addActionProblem(
      state,
      `Cannot cast ${name}: requires ${formatMagic(result.cost)} magic, but only ${formatMagic(state.magic)} is available.`,
    );
  } else if (result.reason === 'no-eligible-spells') {
    addActionProblem(
      state,
      `Cannot cast ${name}: no eligible spells (after paying its ${formatMagic(result.cost)} magic cost, not enough magic remains for any spell at half price).`,
    );
  }
}

// ---------------------------------------------------------------------------
// GFD resolution
// ---------------------------------------------------------------------------

function resolveGfd(
  state: SimState,
  pending: PendingGfd,
  triggerActionIndex?: number,
  triggerActionLabel?: string,
): void {
  pushEvent(
    state,
    'gfd-resolve',
    `GFD resolve: ${spellName(pending.spell)} (GFD #${pending.seq}, due frame ${pending.dueFrame})`,
    `Cast by ${pending.castActionIndex !== undefined ? `row ${pending.castActionIndex}` : 'an earlier row'} at frame ${pending.castFrame}; ` +
      `locked inner cost ${formatMagic(pending.cost)}; GFD self-cost ${formatMagic(pending.selfCost)}.`,
    {
      actionIndex: triggerActionIndex,
      actionLabel: triggerActionLabel,
      frame: state.frame,
    },
  );

  const result = castSpellInternal(state, pending.spell, {
    source: 'gfd-inner',
    actionIndex: triggerActionIndex,
    actionLabel: triggerActionLabel,
    cost: pending.cost,
    failChanceMax: 0.5,
    passthrough: true,
    gfd: pending,
  });

  if (!result.ok) {
    // `if (!out) { M.magic += selfCost; }` in the GFD setTimeout callback.
    // `out` is false both for insufficient magic (castSpell returned false
    // before seeding) and for -1 returns. Magic is not clamped here; the game
    // clamps it on the next M.logic frame.
    const before = state.magic;
    state.magic += pending.selfCost;
    const overflow = state.magic > state.magicM + 1e-9;
    pushEvent(
      state,
      'gfd-resolve',
      `GFD #${pending.seq} refunded its self-cost`,
      `Inner ${spellName(pending.spell)} did not complete (${result.effect}); GFD refunds ${formatMagic(pending.selfCost)} magic. ` +
        `Magic ${formatMagic(before)} → ${formatMagic(state.magic)}${overflow ? ' (temporarily above max magic; clamped on the next logic frame)' : ''}.`,
      {
        actionIndex: triggerActionIndex,
        actionLabel: triggerActionLabel,
        frame: state.frame,
        tone: 'neutral',
      },
    );
  }
}

/** Resolve every pending GFD whose due frame is <= `frame`, in cast order. */
function resolveDueGfds(
  state: SimState,
  frame: number,
  triggerActionIndex?: number,
  triggerActionLabel?: string,
): void {
  while (state.pending.length > 0 && state.pending[0]!.dueFrame <= frame) {
    const pending = state.pending.shift()!;
    state.lastAutoResolved = { seq: pending.seq, spell: pending.spell, frame: state.frame };
    resolveGfd(state, pending, triggerActionIndex, triggerActionLabel);
  }
}

/**
 * Advance the simulation from its current frame to `target`, running the
 * game's per-frame logic and auto-resolving any GFDs that come due.
 */
function advanceTo(
  state: SimState,
  targetFrame: number,
  triggerActionIndex?: number,
  triggerActionLabel?: string,
  opts: { suppressGfdResolveAtTarget?: boolean } = {},
): void {
  if (targetFrame <= state.frame) return;
  while (state.frame < targetFrame) {
    state.frame += 1;
    tickFrame(
      state,
      triggerActionIndex,
      triggerActionLabel,
      Boolean(opts.suppressGfdResolveAtTarget) && state.frame === targetFrame,
    );
  }
}

function tickFrame(
  state: SimState,
  triggerActionIndex?: number,
  triggerActionLabel?: string,
  suppressGfdResolve = false,
): void {
  const frame = state.frame;

  // M.logic: `if (Game.T%5==0) {M.computeMagicM();}` then magic refill.
  if (frame % MAGIC_UPDATE_INTERVAL === 0) {
    const oldMagicM = state.magicM;
    const oldMagic = state.magic;
    state.magicM = computeMagicM(state.towerCount, state.towerLevel);
    state.magic = Math.min(state.magic, state.magicM);
    if (state.magicM !== oldMagicM || state.magic < oldMagic - 1e-12) {
      pushEvent(
        state,
        'tower',
        `Max magic updated at frame ${frame}: ${oldMagicM} → ${state.magicM}`,
        `Tower count ${state.towerCount}, tower level ${state.towerLevel}.` +
          (state.magic < oldMagic - 1e-12
            ? ` Magic clamped from ${formatMagic(oldMagic)} to ${formatMagic(state.magic)}.`
            : ''),
        {
          actionIndex: triggerActionIndex,
          actionLabel: triggerActionLabel,
          frame,
        },
      );
    }
  }

  state.magic = refillMagicFrame(state.magic, state.magicM);

  // GFD setTimeout callbacks are assumed to fire at cast frame + 30, after
  // that frame's magic logic.
  if (!suppressGfdResolve) {
    resolveDueGfds(state, frame, triggerActionIndex, triggerActionLabel);
  }
}

// ---------------------------------------------------------------------------
// Action handlers
// ---------------------------------------------------------------------------

function handleChangeTowers(
  state: SimState,
  amount: number,
  auto: boolean,
  actionIndex: number,
  label: string,
): void {
  if (auto) {
    // The auto action ignores its stored amount and picks the lowest tower
    // count whose max magic can hold the magic present at this point.
    amount = autoTowerCountForMagic(state.magic, state.towerLevel, state.metamax);
    if (isInteger(amount) && amount !== state.towerCount) {
      pushEvent(
        state,
        'tower',
        `Auto tower count → ${amount}`,
        `Lowest tower count whose max magic is at least the current magic ${formatMagic(state.magic)} ` +
          `(tower level ${state.towerLevel}, metamax ${state.metamax}).`,
        { actionIndex, actionLabel: label },
      );
    }
  }
  if (!isInteger(amount) || amount < 0) {
    addActionProblem(
      state,
      Number.isNaN(amount)
        ? 'Tower count is required (a whole number ≥ 0).'
        : `Tower count must be a whole number ≥ 0 (got ${String(amount)}).`,
    );
    return;
  }
  if (amount > state.metamax) {
    addActionProblem(
      state,
      `Tower count ${amount} exceeds metamax (${state.metamax}); this is impossible.`,
    );
    return;
  }

  const beforeTowers = state.towerCount;
  if (amount === beforeTowers) {
    pushEvent(
      state,
      'tower',
      `Tower count is already ${amount}`,
      'No tower count change; max magic is unchanged and no time passes.',
      { actionIndex, actionLabel: label },
    );
    return;
  }

  state.towerCount = amount;
  // Wait for the next 5-frame max-magic update strictly after the current
  // frame. The tick at the current frame (if any) has already run, so a
  // tower change at frame 0, 5, 10, ... waits 5 frames.
  const targetTick =
    state.frame % MAGIC_UPDATE_INTERVAL === 0
      ? state.frame + MAGIC_UPDATE_INTERVAL
      : state.frame + (MAGIC_UPDATE_INTERVAL - (state.frame % MAGIC_UPDATE_INTERVAL));

  const beforeMagicM = state.magicM;
  const beforeMagic = state.magic;

  pushEvent(
    state,
    'tower',
    `Change tower count: ${beforeTowers} → ${amount} (frame ${state.frame})`,
    `Waiting for the next 5-frame max-magic update at frame ${targetTick} (${targetTick - state.frame} frame(s)); ` +
      `old max magic ${beforeMagicM}, magic ${formatMagic(beforeMagic)}.`,
    { actionIndex, actionLabel: label },
  );
  advanceTo(state, targetTick, actionIndex, label);
}

function handleClickOnscreen(
  state: SimState,
  action: Extract<RouteAction, { type: 'click-onscreen' }>,
  actionIndex: number,
  label: string,
): void {
  const validTypes = ['any', 'golden', 'wrath'];
  const validFilters: ClickOutcomeFilter[] = [
    'any',
    'click frenzy',
    'building special',
    'blood frenzy',
    'other',
    'frenzy',
    'lucky',
    'cookie storm',
    'cookie storm drop',
    'blab',
    'free sugar lump',
    'clot',
    'ruin',
    'cursed finger',
  ];
  const validOrders = ['oldest', 'newest'];
  const cookieType = action.cookieType ?? 'any';
  const order = action.order ?? 'oldest';
  const spawnedOnly = Boolean(action.spawnedOnly);
  if (
    !validTypes.includes(cookieType) ||
    !validFilters.includes(action.outcomeFilter) ||
    !validOrders.includes(order)
  ) {
    addActionProblem(state, 'Invalid click-on-screen parameters.');
    return;
  }

  const matches = state.onscreen.filter((cookie) => {
    if (spawnedOnly && cookie.source === 'starting') return false;
    if (cookieType === 'golden' && cookie.type !== 'golden') return false;
    if (cookieType === 'wrath' && cookie.type !== 'wrath') return false;
    switch (action.outcomeFilter) {
      case 'any':
        return true;
      case 'other':
        return cookie.usefulKind === null;
      default:
        return cookie.outcome === action.outcomeFilter;
    }
  });

  const filterText = clickFilterLabel(
    cookieType,
    action.outcomeFilter,
    order,
    spawnedOnly,
  );
  if (matches.length === 0) {
    const onscreenText =
      state.onscreen.length === 0
        ? 'there are no cookies onscreen'
        : `onscreen now: ${state.onscreen.map((c) => c.label).join('; ')}`;
    addActionProblem(
      state,
      `Cannot click onscreen cookie: no cookie matches "${filterText}" (${onscreenText}).`,
    );
    return;
  }

  const target = order === 'oldest' ? matches[0]! : matches[matches.length - 1]!;
  const onscreenBefore = state.onscreen.length;
  state.onscreen = state.onscreen.filter((c) => c.seq !== target.seq);

  const kind = target.usefulKind;
  const usefulBefore = kind ? state.useful[kind] : 0;
  if (kind) {
    state.useful[kind] += 1;
    state.usefulEvents.push({
      buff: kind,
      buffName: USEFUL_BUFF_NAMES[kind],
      actionIndex,
      actionLabel: label,
      frame: state.frame,
      cookieSeq: target.seq,
      cookieSource: target.source,
      cookieType: target.type,
      cookieLabel: target.label,
    });
  }

  const grantedBuff = OUTCOME_GRANTS_BUFF[target.outcome];
  if (grantedBuff) state.activeBuffs.add(grantedBuff);

  const detailParts: string[] = [
    `Clicked ${target.label} (${target.type} cookie; ${target.source === 'starting' ? 'starting' : 'spawned by ' + (target.source === 'gfd-fthof' ? 'GFD FtHoF' : 'FtHoF')}).`,
  ];
  if (kind) {
    detailParts.push(
      `Gained useful buff ${USEFUL_BUFF_NAMES[kind]}: ${USEFUL_SHORT[kind]} count ${usefulBefore} → ${state.useful[kind]}.`,
    );
  } else {
    detailParts.push('No useful buff gained.');
  }
  if (grantedBuff) detailParts.push(`Active buff "${grantedBuff}" is now active.`);
  detailParts.push(`Onscreen ${onscreenBefore} → ${state.onscreen.length}.`);

  pushEvent(
    state,
    'click',
    `Click ${target.type} cookie: ${OUTCOME_LABELS[target.outcome]}`,
    detailParts.join(' '),
    { actionIndex, actionLabel: label, tone: kind ? 'good' : 'neutral' },
  );
}

function handleGfdResolve(
  state: SimState,
  actionIndex: number,
  label: string,
): void {
  if (state.pending.length === 0) {
    const last = state.lastAutoResolved;
    const suffix = last
      ? ` The most recent GFD resolution was GFD #${last.seq} (${spellName(last.spell)}) at frame ${last.frame}; it resolved automatically because time reached its due frame, so an explicit GFD resolve action was not needed (or was placed after the due frame).`
      : '';
    addActionProblem(
      state,
      `Resolve without corresponding GFD: there is no unresolved Gambler\'s Fever Dream to resolve.${suffix}`,
    );
    return;
  }

  const oldest = state.pending[0]!;
  if (oldest.dueFrame > state.frame) {
    pushEvent(
      state,
      'gfd-resolve',
      `Wait for GFD resolve: GFD #${oldest.seq} (${spellName(oldest.spell)}) due at frame ${oldest.dueFrame}`,
      `Current frame ${state.frame}; waiting ${oldest.dueFrame - state.frame} frame(s) for the oldest unresolved GFD.`,
      { actionIndex, actionLabel: label },
    );
    // Suppress the automatic resolve at the target frame so this action can
    // resolve strictly the oldest GFD, leaving any other GFDs due in that same
    // frame pending.
    advanceTo(state, oldest.dueFrame, actionIndex, label, {
      suppressGfdResolveAtTarget: true,
    });
  }

  const target = state.pending.find((p) => p.seq === oldest.seq);
  if (!target) {
    addActionProblem(
      state,
      `GFD resolve failed to resolve GFD #${oldest.seq} due at frame ${oldest.dueFrame}.`,
    );
    return;
  }
  if (target.dueFrame > state.frame) {
    addActionProblem(
      state,
      `GFD resolve failed: GFD #${oldest.seq} is not due until frame ${target.dueFrame}.`,
    );
    return;
  }

  const stillDue = state.pending.filter(
    (p) => p.seq !== target.seq && p.dueFrame <= state.frame,
  ).length;
  // Resolve strictly the one oldest GFD; other GFDs due in the same frame stay
  // pending (the game would fire all due timers, but the route checker's
  // explicit resolve action is defined to pick only the oldest).
  state.pending = state.pending.filter((p) => p.seq !== target.seq);
  state.lastAutoResolved = null;
  resolveGfd(state, target, actionIndex, label);
  if (stillDue > 0) {
    pushEvent(
      state,
      'gfd-resolve',
      `${stillDue} other GFD resolve${stillDue === 1 ? '' : 's'} due in this frame left pending`,
      'The GFD resolve action resolves only the oldest GFD. Other GFDs whose due frame is also this frame stay pending for a later frame advance or GFD resolve action.',
      { actionIndex, actionLabel: label, tone: 'neutral' },
    );
  }
}

function handleGfdSkip(state: SimState, actionIndex: number, label: string): void {
  const cleared = state.pending.length;
  const clearedNames = state.pending
    .map((p) => `GFD #${p.seq} (${spellName(p.spell)}, due frame ${p.dueFrame})`)
    .join('; ');
  state.pending = [];
  if (cleared > 0) state.lastAutoResolved = null;
  pushEvent(
    state,
    'skip',
    'GFD skip',
    cleared === 0
      ? 'No pending GFD resolves to clear (harmless no-op).'
      : `Cleared ${cleared} pending GFD resolve(s): ${clearedNames}. Cast count (${state.spellsCastTotal}) and magic (${formatMagic(state.magic)}) already spent remain unchanged; no refunds.`,
    { actionIndex, actionLabel: label },
  );
}

function handleChangeSeason(
  state: SimState,
  season: Season,
  actionIndex: number,
  label: string,
): void {
  if (!SEASON_OPTIONS.some((o) => o.value === season)) {
    addActionProblem(state, `Unknown season "${String(season)}".`);
    return;
  }
  const before = state.season;
  state.season = season;
  pushEvent(
    state,
    'season',
    `Change season: ${seasonLabel(before)} → ${seasonLabel(season)}`,
    season === 'valentines'
      ? 'Valentine\'s adds one extra RNG draw during golden-cookie initialisation (texture), shifting FtHoF outcomes.'
      : 'No season (or Christmas) adds no extra texture draw.',
    { actionIndex, actionLabel: label },
  );
}

function handleChangeAuras(
  state: SimState,
  auras: AuraConfig,
  actionIndex: number,
  label: string,
): void {
  if (!AURA_OPTIONS.some((o) => o.value === auras)) {
    addActionProblem(state, `Unknown aura configuration "${String(auras)}".`);
    return;
  }
  const before = state.auras;
  state.auras = auras;
  pushEvent(
    state,
    'aura',
    `Change dragon auras: ${auraLabel(before)} → ${auraLabel(auras)}`,
    `Supreme Intellect auraMult = ${auraMultSI(auras)} (cost multiplier ${(1 - 0.1 * auraMultSI(auras)).toFixed(2)}, fail multiplier ${(1 + 0.1 * auraMultSI(auras)).toFixed(2)}).`,
    { actionIndex, actionLabel: label },
  );
}

function handleRefillMagic(state: SimState, actionIndex: number, label: string): void {
  const magicBefore = state.magic;
  const cap = state.magicM;

  // The game's refill button only runs when magic < magicM. If magic is already
  // full (or temporarily above max during a refund overflow), the click is a
  // no-op: no lump is spent and no refill is consumed.
  if (state.magic >= cap) {
    pushEvent(
      state,
      'refill',
      'Refill magic skipped (magic is already at or above max)',
      `Magic ${formatMagic(magicBefore)} / ${cap}; the refill button does nothing and no sugar lump is used. ` +
        `Refills used: ${state.refillsUsed} / ${MAX_SUGAR_LUMP_REFILLS}.`,
      { actionIndex, actionLabel: label, tone: 'warn' },
    );
    return;
  }

  if (state.refillsUsed >= MAX_SUGAR_LUMP_REFILLS) {
    addActionProblem(
      state,
      `Cannot refill magic: both sugar-lump refills (max ${MAX_SUGAR_LUMP_REFILLS} per route) have already been used. ` +
        `Magic is ${formatMagic(magicBefore)} / ${cap}.`,
    );
    return;
  }

  state.magic = Math.min(state.magic + SUGAR_LUMP_REFILL_AMOUNT, cap);
  state.refillsUsed += 1;
  pushEvent(
    state,
    'refill',
    `Refill magic via sugar lump (+${SUGAR_LUMP_REFILL_AMOUNT}, capped at max magic)`,
    `Magic ${formatMagic(magicBefore)} → ${formatMagic(state.magic)} (max ${cap}); ` +
      `refills used ${state.refillsUsed} / ${MAX_SUGAR_LUMP_REFILLS}. Instant: no frames pass.`,
    { actionIndex, actionLabel: label, tone: 'good' },
  );
}

function handleWait(
  state: SimState,
  frames: number,
  actionIndex: number,
  label: string,
): void {
  if (!isInteger(frames) || frames < 0) {
    addActionProblem(
      state,
      Number.isNaN(frames)
        ? 'Wait frame count is required (a whole number ≥ 0).'
        : `Wait frame count must be a whole number ≥ 0 (got ${String(frames)}).`,
    );
    return;
  }
  if (frames === 0) {
    pushEvent(state, 'wait', 'Wait 0 frames', 'No time passes.', {
      actionIndex,
      actionLabel: label,
    });
    return;
  }
  const target = state.frame + frames;
  pushEvent(
    state,
    'wait',
    `Wait ${frames} frame${frames === 1 ? '' : 's'} (frame ${state.frame} → ${target})`,
    'Time advances; magic regenerates every frame and any GFDs that come due resolve automatically.',
    { actionIndex, actionLabel: label },
  );
  advanceTo(state, target, actionIndex, label);
}

// ---------------------------------------------------------------------------
// Action dispatch
// ---------------------------------------------------------------------------

function executeAction(state: SimState, rawAction: RouteAction | unknown, actionIndex: number): void {
  if (
    !rawAction ||
    typeof rawAction !== 'object' ||
    typeof (rawAction as { type?: unknown }).type !== 'string'
  ) {
    state.currentActionIndex = actionIndex;
    state.currentActionLabel = 'Malformed action';
    addActionProblem(
      state,
      `Malformed action: expected an action object with a "type" string (got ${describeUnknown(rawAction)}).`,
    );
    return;
  }
  const action = rawAction as RouteAction;
  const label = actionLabel(action);
  const before = {
    frame: state.frame,
    magic: state.magic,
    magicM: state.magicM,
    towers: state.towerCount,
    castCount: state.spellsCastTotal,
    onscreen: state.onscreen.length,
    pending: state.pending.length,
    auras: state.auras,
    season: state.season,
    activeBuffs: [...state.activeBuffs],
  };
  const eventsStart = state.events.length;
  const problemsStart = state.problems.length;

  state.currentActionIndex = actionIndex;
  state.currentActionLabel = label;

  switch (action.type) {
    case 'cast':
      performCastAction(state, actionIndex, label, action.spell);
      // Casting a spell takes one frame unless the action's 0-frames box is on.
      if (!action.zeroFrames) {
        advanceTo(state, state.frame + 1, actionIndex, label);
      }
      break;
    case 'gfd-resolve':
      handleGfdResolve(state, actionIndex, label);
      break;
    case 'gfd-skip':
      handleGfdSkip(state, actionIndex, label);
      break;
    case 'refill-magic':
      handleRefillMagic(state, actionIndex, label);
      break;
    case 'click-onscreen':
      handleClickOnscreen(state, action, actionIndex, label);
      break;
    case 'change-towers':
      handleChangeTowers(state, action.amount, Boolean(action.auto), actionIndex, label);
      break;
    case 'change-season':
      handleChangeSeason(state, action.season, actionIndex, label);
      break;
    case 'change-auras':
      handleChangeAuras(state, action.auras, actionIndex, label);
      break;
    case 'wait':
      handleWait(state, action.frames, actionIndex, label);
      break;
    default: {
      const neverAction: never = action;
      addActionProblem(state, `Unknown action type: ${JSON.stringify(neverAction)}`);
    }
  }

  const newEvents = state.events.slice(eventsStart);
  const notes = newEvents
    .filter((e) => e.kind !== 'problem')
    .map((e) => (e.detail ? `${e.title} — ${e.detail}` : e.title));
  const stepProblems = state.problems.slice(problemsStart).map((p) => p.message);

  const step: StepSummary = {
    index: actionIndex,
    action,
    label,
    frameStart: before.frame,
    frameEnd: state.frame,
    magicBefore: before.magic,
    magicAfter: state.magic,
    magicMBefore: before.magicM,
    magicMAfter: state.magicM,
    towersBefore: before.towers,
    towersAfter: state.towerCount,
    aurasBefore: before.auras,
    aurasAfter: state.auras,
    seasonBefore: before.season,
    seasonAfter: state.season,
    activeBuffsBefore: before.activeBuffs,
    activeBuffsAfter: [...state.activeBuffs],
    castCountBefore: before.castCount,
    castCountAfter: state.spellsCastTotal,
    onscreenBefore: before.onscreen,
    onscreenAfter: state.onscreen.length,
    pendingBefore: before.pending,
    pendingAfter: state.pending.length,
    notes,
    problems: stepProblems,
  };
  state.steps.push(step);
}

// ---------------------------------------------------------------------------
// Result construction
// ---------------------------------------------------------------------------

function buildFinalState(state: SimState): FinalState {
  return {
    frame: state.frame,
    magic: state.magic,
    magicM: state.magicM,
    towerCount: state.towerCount,
    towerLevel: state.towerLevel,
    metamax: state.metamax,
    spellsCastTotal: state.spellsCastTotal,
    season: state.season,
    auras: state.auras,
    onscreen: onscreenSummary(state),
    pendingGfds: pendingSummary(state),
    activeBuffs: [...state.activeBuffs],
    useful: { ...state.useful },
    refillsUsed: state.refillsUsed,
    maxRefills: MAX_SUGAR_LUMP_REFILLS,
  };
}

function buildStartSummary(normalized: NormalizedStart): StartSummary {
  return {
    seed: normalized.seed,
    startingCastCount: normalized.startingCastCount,
    towerLevel: normalized.towerLevel,
    metamax: normalized.metamax,
    initialTowerCount: normalized.initialTowerCount,
    initialMagic: normalized.initialMagic,
    initialMagicM: normalized.initialMagicM,
    expected: { ...normalized.expected },
    diBuff: normalized.diBuff,
    otherActiveBuffs: normalized.otherActiveBuffs,
    dragonflightActive: normalized.dragonflightActive,
    startingCookies: normalized.startingCookies.map((c) => ({ ...c })),
    season: 'none',
    auras: 'none',
  };
}

function makeStartFailureResult(errors: string[], expected: UsefulCounts): RouteResult {
  const problems: Problem[] = errors.map(makeStartProblem);
  const events: TraceEvent[] = errors.map((message) => ({
    frame: 0,
    kind: 'problem',
    title: 'Invalid start state',
    detail: message,
    tone: 'bad',
  }));
  return {
    status: 'FAILING',
    problems,
    expected,
    actual: { cf: 0, bs: 0, ef: 0 },
    expectedTotal: totalUseful(expected),
    actualTotal: 0,
    events,
    steps: [],
    usefulEvents: [],
    pendingGfds: [],
    assumptions: [...ASSUMPTIONS],
  };
}

function buildInitialState(normalized: NormalizedStart): SimState {
  const state: SimState = {
    seed: normalized.seed,
    startingCastCount: normalized.startingCastCount,
    towerLevel: normalized.towerLevel,
    metamax: normalized.metamax,
    towerCount: normalized.initialTowerCount,
    magicM: normalized.initialMagicM,
    magic: normalized.initialMagic,
    frame: 0,
    spellsCastTotal: normalized.startingCastCount,
    season: 'none',
    auras: 'none',
    activeBuffs: new Set<string>(),
    onscreen: [],
    pending: [],
    useful: { cf: 0, bs: 0, ef: 0 },
    usefulEvents: [],
    events: [],
    problems: [],
    steps: [],
    nextCookieSeq: 0,
    nextGfdSeq: 0,
    refillsUsed: 0,
  };

  if (normalized.diBuff === 'adept') state.activeBuffs.add('Magic adept');
  if (normalized.diBuff === 'inept') state.activeBuffs.add('Magic inept');
  if (normalized.otherActiveBuffs) state.activeBuffs.add('Other active buff');
  if (normalized.dragonflightActive) state.activeBuffs.add('Dragonflight');

  normalized.startingCookies.forEach((cookie, index) => {
    addStartingCookie(state, cookie, index);
  });

  const cookieSummary =
    state.onscreen.length === 0
      ? 'none'
      : state.onscreen.map((c) => c.label).join('; ');
  pushEvent(
    state,
    'start',
    `Start state (frame 0)`,
    `Seed "${normalized.seed}", starting cast count ${normalized.startingCastCount}, tower level ${normalized.towerLevel}, ` +
      `metamax ${normalized.metamax}, initial towers ${normalized.initialTowerCount}, magic ${formatMagic(normalized.initialMagic)}/${normalized.initialMagicM}, ` +
      `season none, auras none, DI ${normalized.diBuff}, other active buffs ${normalized.otherActiveBuffs ? 'yes' : 'no'}, ` +
      `Dragonflight ${normalized.dragonflightActive ? 'active' : 'inactive'}, onscreen cookies: ${cookieSummary}. ` +
      `Expected useful buffs: ${formatUsefulCounts(normalized.expected)}.`,
  );

  return state;
}

function finalizeResult(state: SimState, normalized: NormalizedStart): RouteResult {
  const expected = { ...normalized.expected };
  const actual = { ...state.useful };
  const expectedTotal = totalUseful(expected);
  const actualTotal = totalUseful(actual);

  const mismatch = !usefulCountsMatch(expected, actual);

  if (mismatch) {
    addResultProblem(
      state,
      `Useful buffs do not match expectation. Expected: ${formatUsefulCounts(expected)} (${expectedTotal} total). ` +
        `Actually gained: ${formatUsefulCounts(actual)} (${actualTotal} total).`,
    );
  } else {
    pushEvent(
      state,
      'result',
      `Useful buffs match expectation (${formatUsefulCounts(actual)}; ${actualTotal} total)`,
      `Expected ${formatUsefulCounts(expected)}.`,
      { tone: 'good' },
    );
  }

  if (state.pending.length > 0) {
    pushEvent(
      state,
      'info',
      `Route ended with ${state.pending.length} pending GFD resolve(s)`,
      `Still pending: ${state.pending.map((p) => `GFD #${p.seq} (${spellName(p.spell)}, due frame ${p.dueFrame})`).join('; ')}. ` +
        'Pending resolves are allowed at route end; they were not awaited and did not affect the result.',
      { tone: 'warn' },
    );
  }

  const status = state.problems.length === 0 ? 'WORKING' : 'FAILING';
  const pending = pendingSummary(state);

  return {
    status,
    problems: [...state.problems],
    expected,
    actual,
    expectedTotal,
    actualTotal,
    events: [...state.events],
    steps: [...state.steps],
    usefulEvents: [...state.usefulEvents],
    pendingGfds: pending,
    finalState: buildFinalState(state),
    startSummary: buildStartSummary(normalized),
    assumptions: [...ASSUMPTIONS],
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Validate a route and start config, then simulate it.
 *
 * Returns a RouteResult with status WORKING only if:
 *   - the start state is valid,
 *   - no action encountered an impossible condition, and
 *   - the actual CF/BS/EF counts match the expected counts.
 *
 * All detected problems are collected (best-effort simulation continues after
 * action-level failures so several issues can be reported at once).
 */
export function simulateRoute(config: StartConfig, route: readonly RouteAction[]): RouteResult {
  const validation = validateStartConfig(config);
  const expectedForDisplay = safeExpected(config.expected);
  if (!validation.normalized) {
    return makeStartFailureResult(validation.errors, expectedForDisplay);
  }

  const normalized = validation.normalized;
  const state = buildInitialState(normalized);

  route.forEach((action, index) => {
    executeAction(state, action, index + 1);
  });

  return finalizeResult(state, normalized);
}

/**
 * Lower-level helpers exposed for tests and for the UI to preview computed
 * values (e.g. the initial max magic / full magic hint, or a spell's cost).
 */
export function previewStart(config: Pick<StartConfig, 'seed' | 'startingCastCount' | 'towerLevel' | 'metamax' | 'initialTowerCount' | 'initialMagic' | 'expected' | 'diBuff' | 'otherActiveBuffs' | 'dragonflightActive' | 'startingCookies'>): {
  errors: string[];
  magicM?: number;
  initialTowerCount?: number;
  fullMagic?: number;
} {
  const validation = validateStartConfig(config);
  if (!validation.normalized) {
    return { errors: validation.errors };
  }
  return {
    errors: [],
    magicM: validation.normalized.initialMagicM,
    initialTowerCount: validation.normalized.initialTowerCount,
    fullMagic: validation.normalized.initialMagicM,
  };
}

/**
 * Compute derived values for the UI (max magic, spell costs, fail chances,
 * GFD pool) at a given snapshot. Used only for hints; simulation itself is
 * authoritative.
 */
export function spellCostAt(
  spell: SpellId,
  magicM: number,
  aura: AuraConfig = 'none',
): number {
  return getSpellCost(spell, magicM, aura);
}

export function maxMagicAt(towers: number, level: number): number {
  return computeMagicM(towers, level);
}

export function failChanceAt(
  spell: SpellId,
  opts: {
    aura?: AuraConfig;
    hasMagicAdept?: boolean;
    hasMagicInept?: boolean;
    onscreenCount?: number;
  } = {},
): number {
  return getFailChance(spell, {
    aura: opts.aura ?? 'none',
    hasMagicAdept: opts.hasMagicAdept ?? false,
    hasMagicInept: opts.hasMagicInept ?? false,
    onscreenCount: opts.onscreenCount ?? 0,
  });
}

export { FPS, GFD_RESOLVE_FRAMES };
