import type {
  AuraConfig,
  CookieOutcome,
  CookieType,
  Season,
  SpellId,
  StartingOutcome,
} from './constants.js';

export interface UsefulCounts {
  cf: number;
  bs: number;
  ef: number;
}

export type UsefulKind = 'cf' | 'bs' | 'ef';

export type DiBuff = 'none' | 'adept' | 'inept';

export interface StartingCookieInput {
  type: CookieType;
  outcome: StartingOutcome;
}

/** Everything the user enters in the "Start state" section. */
export interface StartConfig {
  seed: string;
  /** All-time M.spellsCastTotal before the first action. */
  startingCastCount: number;
  towerLevel: number;
  /** Highest possible wizard tower count; any tower count above this fails. */
  metamax: number;
  /** Optional override; defaults to metamax. */
  initialTowerCount?: number | null;
  /** Optional override; defaults to full magic at the initial tower count/level. */
  initialMagic?: number | null;
  expected: UsefulCounts;
  diBuff: DiBuff;
  otherActiveBuffs: boolean;
  dragonflightActive: boolean;
  startingCookies: StartingCookieInput[];
}

export type ClickCookieType = 'any' | CookieType;

export type ClickOutcomeFilter = 'any' | CookieOutcome;

export type ClickOrder = 'oldest' | 'newest';

export type RouteAction =
  | { type: 'cast'; spell: SpellId; /** Checked = cast instantaneously (0 frames). */ zeroFrames?: boolean }
  | { type: 'gfd-resolve' }
  | { type: 'gfd-skip' }
  | { type: 'refill-magic' }
  | {
      type: 'click-onscreen';
      /** Legacy/advanced filters; the current UI defaults these to any/oldest. */
      cookieType?: ClickCookieType;
      outcomeFilter: ClickOutcomeFilter;
      order?: ClickOrder;
      /** Only consider cookies spawned by FtHoF/GFD during this route. */
      spawnedOnly?: boolean;
    }
  | {
      type: 'change-towers';
      amount: number;
      /** Auto-pick the lowest tower count whose max magic holds current magic. */
      auto?: boolean;
    }
  | { type: 'wait'; frames: number }
  | { type: 'change-season'; season: Season }
  | { type: 'change-auras'; auras: AuraConfig };

export type ActionType = RouteAction['type'];

export type CookieSource = 'starting' | 'fthof' | 'gfd-fthof';

export interface CookieInfo {
  seq: number;
  type: CookieType;
  wrath: boolean;
  outcome: CookieOutcome;
  source: CookieSource;
  label: string;
  usefulKind: UsefulKind | null;
  createdFrame: number;
  spawnActionIndex?: number;
}

export interface OnscreenSummary {
  seq: number;
  type: CookieType;
  outcome: CookieOutcome;
  source: CookieSource;
  label: string;
  usefulKind: UsefulKind | null;
}

export interface PendingGfdSummary {
  seq: number;
  spell: SpellId;
  spellName: string;
  castFrame: number;
  dueFrame: number;
  cost: number;
  selfCost: number;
  castActionIndex?: number;
}

export interface Problem {
  scope: 'start' | 'action' | 'result';
  actionIndex?: number;
  actionLabel?: string;
  message: string;
}

export type TraceKind =
  | 'start'
  | 'cast'
  | 'gfd-resolve'
  | 'click'
  | 'tower'
  | 'season'
  | 'aura'
  | 'skip'
  | 'refill'
  | 'wait'
  | 'problem'
  | 'result'
  | 'info';

export type TraceTone = 'neutral' | 'good' | 'warn' | 'bad';

export interface TraceEvent {
  frame: number;
  actionIndex?: number;
  actionLabel?: string;
  kind: TraceKind;
  title: string;
  detail?: string;
  tone?: TraceTone;
  /** State snapshot at the moment the event was recorded. */
  magic?: number;
  magicM?: number;
  onscreenCount?: number;
  pendingCount?: number;
}

export interface StepSummary {
  index: number;
  action: RouteAction;
  label: string;
  frameStart: number;
  frameEnd: number;
  magicBefore: number;
  magicAfter: number;
  magicMBefore: number;
  magicMAfter: number;
  towersBefore: number;
  towersAfter: number;
  aurasBefore: AuraConfig;
  aurasAfter: AuraConfig;
  seasonBefore: Season;
  seasonAfter: Season;
  activeBuffsBefore: string[];
  activeBuffsAfter: string[];
  castCountBefore: number;
  castCountAfter: number;
  onscreenBefore: number;
  onscreenAfter: number;
  pendingBefore: number;
  pendingAfter: number;
  notes: string[];
  problems: string[];
}

export interface UsefulEvent {
  buff: UsefulKind;
  buffName: string;
  actionIndex: number;
  actionLabel: string;
  frame: number;
  cookieSeq: number;
  cookieSource: CookieSource;
  cookieType: CookieType;
  cookieLabel: string;
}

export interface StartSummary {
  seed: string;
  startingCastCount: number;
  towerLevel: number;
  metamax: number;
  initialTowerCount: number;
  initialMagic: number;
  initialMagicM: number;
  expected: UsefulCounts;
  diBuff: DiBuff;
  otherActiveBuffs: boolean;
  dragonflightActive: boolean;
  startingCookies: StartingCookieInput[];
  season: Season;
  auras: AuraConfig;
}

export interface FinalState {
  frame: number;
  magic: number;
  magicM: number;
  towerCount: number;
  towerLevel: number;
  metamax: number;
  spellsCastTotal: number;
  season: Season;
  auras: AuraConfig;
  onscreen: OnscreenSummary[];
  pendingGfds: PendingGfdSummary[];
  activeBuffs: string[];
  useful: UsefulCounts;
  refillsUsed: number;
  maxRefills: number;
}

export interface RouteResult {
  status: 'WORKING' | 'FAILING';
  problems: Problem[];
  expected: UsefulCounts;
  actual: UsefulCounts;
  expectedTotal: number;
  actualTotal: number;
  events: TraceEvent[];
  steps: StepSummary[];
  usefulEvents: UsefulEvent[];
  pendingGfds: PendingGfdSummary[];
  finalState?: FinalState;
  startSummary?: StartSummary;
  assumptions: string[];
}

export const EMPTY_USEFUL: UsefulCounts = { cf: 0, bs: 0, ef: 0 };
