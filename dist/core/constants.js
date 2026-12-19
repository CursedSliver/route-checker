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
/**
 * Insertion order of M.spells in minigameGrimoire.js. This order matters:
 *   - It is the order `for (var i in M.spells)` uses for GFD's selection pool.
 *   - It is the order used to assign spell ids.
 */
export const SPELL_ORDER = [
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
export const SPELLS = {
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
export const GFD_POOL_ORDER = [
    'cbg',
    'fthof',
    'st',
    'se',
    'hc',
    'scp',
    'ra',
    'di',
];
export const SEASON_OPTIONS = [
    { value: 'none', label: 'No season / Christmas' },
    { value: 'valentines', label: "Valentine's Day" },
];
export const AURA_OPTIONS = [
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
export function auraMultSI(aura) {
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
export const OUTCOME_LABELS = {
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
/** True for outcomes that grant one of the three useful buffs (CF, BS, EF). */
export function outcomeUsefulKind(outcome) {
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
export const OUTCOME_GRANTS_BUFF = {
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
/** Legal starting outcomes by cookie type. */
export const STARTING_OUTCOME_OPTIONS = {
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
export const STARTING_COOKIE_LABELS = {
    'click frenzy': 'Click Frenzy',
    'building special': 'Building Special',
    'blood frenzy': 'Elder Frenzy',
    other: 'Other',
};
/** Base durations (seconds) for useful reference in docs/UI; not expiry-tracked. */
export const BASE_BUFF_DURATIONS = {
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
export const SPELL_NAME = (id) => SPELLS[id].name;
export const SPELL_ABBR = (id) => SPELLS[id].abbr;
/** Format a magic value for display without hiding fractions. */
export function formatMagic(value) {
    if (!Number.isFinite(value))
        return String(value);
    const rounded = Math.round(value * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}
//# sourceMappingURL=constants.js.map