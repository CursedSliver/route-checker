/**
 * Game constants for Cookie Clicker v2.058 (the copy in cookieclicker-src/).
 *
 * All numeric values here were read from the shipped source:
 *   - minigameGrimoire.js  (spell costs, magic formula, fail chance, cast order)
 *   - main.js              (golden cookie force outcomes, buffs, auras, seasons)
 *
 * The route checker deliberately keeps this file dependency-free and easy to
 * audit against the source.
 */

export const FPS = 30;

/** Max magic / spell costs are only recomputed on frames where T % 5 === 0. */
export const MAGIC_UPDATE_INTERVAL = 5;

/** A GFD cast resolves exactly one second (30 logic frames at 30 fps) later. */
export const GFD_RESOLVE_FRAMES = 30;

/** Sugar-lump magic refill: +100 magic (capped at current max magic), at most twice per route. */
export const SUGAR_LUMP_REFILL_AMOUNT = 100;
export const MAX_SUGAR_LUMP_REFILLS = 2;

export type SpellId =
  | 'cbg'
  | 'fthof'
  | 'st'
  | 'se'
  | 'hc'
  | 'scp'
  | 'gfd'
  | 'ra'
  | 'di';

export interface SpellDef {
  id: SpellId;
  /** Game display name, e.g. "Force the Hand of Fate". */
  name: string;
  /** Common community abbreviation, e.g. "FtHoF". */
  abbr: string;
  costMin: number;
  costPercent: number;
  /** Every spell except Gambler's Fever Dream has a fail() branch. */
  hasFail: boolean;
}

/**
 * Insertion order of M.spells in minigameGrimoire.js. This order matters:
 *   - It is the order `for (var i in M.spells)` uses for GFD's selection pool.
 *   - It is the order used to assign spell ids.
 */
export const SPELL_ORDER: readonly SpellId[] = [
  'cbg',
  'fthof',
  'st',
  'se',
  'hc',
  'scp',
  'gfd',
  'ra',
  'di',
];

export const SPELLS: Readonly<Record<SpellId, SpellDef>> = {
  cbg: {
    id: 'cbg',
    name: 'Conjure Baked Goods',
    abbr: 'CBG',
    costMin: 2,
    costPercent: 0.4,
    hasFail: true,
  },
  fthof: {
    id: 'fthof',
    name: 'Force the Hand of Fate',
    abbr: 'FtHoF',
    costMin: 10,
    costPercent: 0.6,
    hasFail: true,
  },
  st: {
    id: 'st',
    name: 'Stretch Time',
    abbr: 'ST',
    costMin: 8,
    costPercent: 0.2,
    hasFail: true,
  },
  se: {
    id: 'se',
    name: 'Spontaneous Edifice',
    abbr: 'SE',
    costMin: 20,
    costPercent: 0.75,
    hasFail: true,
  },
  hc: {
    id: 'hc',
    name: "Haggler's Charm",
    abbr: 'HC',
    costMin: 10,
    costPercent: 0.1,
    hasFail: true,
  },
  scp: {
    id: 'scp',
    name: 'Summon Crafty Pixies',
    abbr: 'SCP',
    costMin: 10,
    costPercent: 0.2,
    hasFail: true,
  },
  gfd: {
    id: 'gfd',
    name: "Gambler's Fever Dream",
    abbr: 'GFD',
    costMin: 3,
    costPercent: 0.05,
    hasFail: false,
  },
  ra: {
    id: 'ra',
    name: 'Resurrect Abomination',
    abbr: 'RA',
    costMin: 20,
    costPercent: 0.1,
    hasFail: true,
  },
  di: {
    id: 'di',
    name: 'Diminish Ineptitude',
    abbr: 'DI',
    costMin: 5,
    costPercent: 0.2,
    hasFail: true,
  },
};

/**
 * GFD's selection pool, in game iteration order, excluding GFD itself.
 * (M.spells order minus 'gfd'.)
 */
export const GFD_POOL_ORDER: readonly SpellId[] = [
  'cbg',
  'fthof',
  'st',
  'se',
  'hc',
  'scp',
  'ra',
  'di',
];

export type Season = 'none' | 'valentines';

export const SEASON_OPTIONS: readonly { value: Season; label: string }[] = [
  { value: 'none', label: 'No season / Christmas' },
  { value: 'valentines', label: "Valentine's Day" },
];

/**
 * The only aura configurations that matter for the Grimoire, given two aura
 * slots and the three relevant auras (none / Supreme Intellect / Reality
 * Bending). Duplicate non-none auras are impossible in the game.
 */
export type AuraConfig = 'none' | 'si' | 'rb' | 'si_rb';

export const AURA_OPTIONS: readonly { value: AuraConfig; label: string }[] = [
  { value: 'none', label: 'No aura' },
  { value: 'rb', label: 'Reality Bending' },
  { value: 'si', label: 'Supreme Intellect' },
  { value: 'si_rb', label: 'Supreme Intellect + Reality Bending' },
];

/**
 * `Game.auraMult('Supreme Intellect')` for each legal two-slot configuration,
 * assuming a fully trained dragon (dragonLevel >= 24, so Reality Bending's
 * `dragonLevel >= auraId + 4` requirement is satisfied for Supreme Intellect).
 *
 * Source main.js:15206-15212:
 *   n = 1 if the aura is directly slotted;
 *   if Reality Bending is slotted and dragonLevel >= auraId + 4, n += 0.1.
 */
export function auraMultSI(aura: AuraConfig): number {
  switch (aura) {
    case 'none':
      return 0;
    case 'rb':
      return 0.1;
    case 'si':
      return 1;
    case 'si_rb':
      return 1.1;
  }
}

/**
 * Outcomes of clicking a golden / wrath cookie.
 *
 * The checker only needs the game's real outcome names for cookies it creates
 * (FtHoF / GFD-FtHoF) and the four user-selectable outcomes for starting
 * cookies (CF / BS / EF / Other). 'other' is a starting-cookie-only label that
 * contributes no useful buff and no relevant active buff.
 */
export type CookieOutcome =
  | 'click frenzy'
  | 'building special'
  | 'blood frenzy'
  | 'frenzy'
  | 'lucky'
  | 'cookie storm'
  | 'cookie storm drop'
  | 'blab'
  | 'free sugar lump'
  | 'clot'
  | 'ruin'
  | 'cursed finger'
  | 'other';

export const OUTCOME_LABELS: Readonly<Record<CookieOutcome, string>> = {
  'click frenzy': 'Click Frenzy',
  'building special': 'Building Special',
  'blood frenzy': 'Elder Frenzy',
  frenzy: 'Frenzy',
  lucky: 'Lucky',
  'cookie storm': 'Cookie Storm',
  'cookie storm drop': 'Cookie Storm Drop',
  blab: 'Blab',
  'free sugar lump': 'Free Sugar Lump',
  clot: 'Clot',
  ruin: 'Ruin',
  'cursed finger': 'Cursed Finger',
  other: 'Other (no useful buff)',
};

/**
 * Compact outcome shorthands used by the route table's cast-column summary.
 * These mirror the abbreviations used by the community FtHoF guides.
 */
export const OUTCOME_SHORT: Readonly<Record<CookieOutcome, string>> = {
  'click frenzy': 'CF',
  'building special': 'BS',
  'blood frenzy': 'EF',
  frenzy: 'F',
  lucky: 'L',
  'cookie storm': 'CS',
  'cookie storm drop': 'CSD',
  blab: 'BLAB',
  'free sugar lump': 'SWEET',
  clot: 'CLOT',
  ruin: 'RUIN',
  'cursed finger': 'CUF',
  other: 'OTHER',
};

/** True for outcomes that grant one of the three useful buffs (CF, BS, EF). */
export function outcomeUsefulKind(
  outcome: CookieOutcome,
): 'cf' | 'bs' | 'ef' | null {
  switch (outcome) {
    case 'click frenzy':
      return 'cf';
    case 'building special':
      return 'bs';
    case 'blood frenzy':
      return 'ef';
    default:
      return null;
  }
}

/**
 * Active buffs which a click outcome / spell result grants for the purpose of
 * Stretch Time's "no active buffs" refund condition. Duration is deliberately
 * not tracked (the user chose no expiry tracking): once a buff has been
 * gained, it counts as active for the rest of the route.
 *
 * 'other' is a starting-cookie placeholder: the user's simplification means it
 * does not stand in for a non-useful buff; use the "other active buffs at
 * start" checkbox instead.
 */
export const OUTCOME_GRANTS_BUFF: Readonly<Record<CookieOutcome, string | null>> = {
  'click frenzy': 'Click Frenzy',
  'building special': 'Building Special',
  'blood frenzy': 'Elder Frenzy',
  frenzy: 'Frenzy',
  lucky: null,
  'cookie storm': 'Cookie Storm',
  'cookie storm drop': null,
  blab: null,
  'free sugar lump': null,
  clot: 'Clot',
  ruin: null,
  'cursed finger': 'Cursed Finger',
  other: null,
};

/** Outcome names that can be assigned to a starting onscreen cookie. */
export type StartingOutcome =
  | 'click frenzy'
  | 'building special'
  | 'blood frenzy'
  | 'other';

export interface StartingOutcomeOption {
  value: StartingOutcome;
  label: string;
}

/** Legal starting outcomes by cookie type. */
export const STARTING_OUTCOME_OPTIONS: Readonly<
  Record<'golden' | 'wrath', readonly StartingOutcomeOption[]>
> = {
  golden: [
    { value: 'click frenzy', label: 'Click Frenzy (CF)' },
    { value: 'building special', label: 'Building Special (BS)' },
    { value: 'other', label: 'Other / no useful buff' },
  ],
  wrath: [
    { value: 'blood frenzy', label: 'Elder Frenzy (EF)' },
    { value: 'building special', label: 'Building Special (BS)' },
    { value: 'click frenzy', label: 'Click Frenzy (CF)' },
    { value: 'other', label: 'Other / no useful buff' },
  ],
};

export type CookieType = 'golden' | 'wrath';

export const STARTING_COOKIE_LABELS: Readonly<Record<StartingOutcome, string>> = {
  'click frenzy': 'Click Frenzy',
  'building special': 'Building Special',
  'blood frenzy': 'Elder Frenzy',
  other: 'Other',
};

/** Base durations (seconds) for useful reference in docs/UI; not expiry-tracked. */
export const BASE_BUFF_DURATIONS: Readonly<Record<string, number>> = {
  'Frenzy': 77,
  'Clot': 66,
  'Click Frenzy': 13,
  'Building Special': 30,
  'Building Burden': 30,
  'Elder Frenzy': 6,
  'Dragon Harvest': 60,
  'Dragonflight': 10,
  'Cookie Storm': 7,
  'Cursed Finger': 10,
  'Everything must go': 8,
  'Magic adept': 300,
  'Magic inept': 600,
};

export const SPELL_NAME = (id: SpellId): string => SPELLS[id].name;
export const SPELL_ABBR = (id: SpellId): string => SPELLS[id].abbr;

/** Format a magic value for display without hiding fractions. */
export function formatMagic(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}
