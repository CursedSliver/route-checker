const noBuffStart = {
    initialTowerCount: null,
    initialMagic: null,
    diBuff: 'none',
    otherActiveBuffs: false,
    dragonflightActive: false,
    startingCookies: [],
};
/**
 * Example routes. Each one is verified by tests/core.test.mjs so the example
 * picker never ships a broken demo.
 */
export const EXAMPLES = [
    {
        id: 'single-fthof',
        name: 'Working — one FtHoF gives Click Frenzy',
        description: 'Seed abcde, starting cast count 5, 21 wizard towers at level 1 (23 max magic). Cast Force the Hand of Fate; it succeeds with Click Frenzy; click the golden cookie. Expected: 1 CF.',
        config: {
            ...noBuffStart,
            seed: 'abcde',
            startingCastCount: 5,
            towerLevel: 1,
            metamax: 21,
            expected: { cf: 1, bs: 0, ef: 0 },
        },
        route: [
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
        ],
    },
    {
        id: 'valentine',
        name: "Working — Valentine's shifts the outcome to Click Frenzy",
        description: 'Same seed at cast count 4: with no season the FtHoF cookie is Lucky, but Valentine\'s extra texture roll shifts it to Click Frenzy. Change season first, then cast and click. Expected: 1 CF.',
        config: {
            ...noBuffStart,
            seed: 'abcde',
            startingCastCount: 4,
            towerLevel: 1,
            metamax: 21,
            expected: { cf: 1, bs: 0, ef: 0 },
        },
        route: [
            { type: 'change-season', season: 'valentines' },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
        ],
    },
    {
        id: 'gfd-fthof',
        name: 'Working — GFD resolves into FtHoF → Click Frenzy',
        description: 'Seed qyhjm, cast count 0, 12 towers at level 1 (17 magic). Cast GFD (picks FtHoF from a 7-spell pool), wait for the frame-30 resolve, then click the spawned golden cookie. Expected: 1 CF.',
        config: {
            ...noBuffStart,
            seed: 'qyhjm',
            startingCastCount: 0,
            towerLevel: 1,
            metamax: 12,
            expected: { cf: 1, bs: 0, ef: 0 },
        },
        route: [
            { type: 'cast', spell: 'gfd' },
            { type: 'gfd-resolve' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
        ],
    },
    {
        id: 'gfd-skip',
        name: 'Working — GFD skip clears the pending resolve',
        description: 'Seed abcde, cast count 0, 12 towers at level 1. Cast GFD (it chooses a spell and advances the cast count), then GFD skip before the resolve. No useful buffs expected; 3 magic and +1 cast count remain spent.',
        config: {
            ...noBuffStart,
            seed: 'abcde',
            startingCastCount: 0,
            towerLevel: 1,
            metamax: 12,
            expected: { cf: 0, bs: 0, ef: 0 },
        },
        route: [
            { type: 'cast', spell: 'gfd' },
            { type: 'gfd-skip' },
        ],
    },
    {
        id: 'dualcast',
        name: 'Working — dualcast with sell-down → 2× Building Special',
        description: 'Seed qxbqw, cast count 28, 212 towers at level 1 with SI+RB (69 max magic). Cast FtHoF, sell down to 12 towers (magic clamps to 17 and FtHoF costs 17), cast again, then click both golden cookies. Expected: 2 BS.',
        config: {
            ...noBuffStart,
            seed: 'qxbqw',
            startingCastCount: 28,
            towerLevel: 1,
            metamax: 212,
            expected: { cf: 0, bs: 2, ef: 0 },
        },
        route: [
            { type: 'change-auras', auras: 'si_rb' },
            { type: 'cast', spell: 'fthof' },
            { type: 'change-towers', amount: 12 },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'building special', order: 'oldest' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'building special', order: 'oldest' },
        ],
    },
    {
        id: 'gfd-offset',
        name: 'Working — GFD offset → 2× Building Special',
        description: 'Seed apkqs, cast count 23, 212 towers at level 1 with SI+RB (69 max magic). Cast GFD twice in the same frame so both pick FtHoF; both resolve at frame 30 using the same next row (cast count 25) and both land on Building Special. Click both. Expected: 2 BS.',
        config: {
            ...noBuffStart,
            seed: 'apkqs',
            startingCastCount: 23,
            towerLevel: 1,
            metamax: 212,
            expected: { cf: 0, bs: 2, ef: 0 },
        },
        route: [
            { type: 'change-auras', auras: 'si_rb' },
            { type: 'cast', spell: 'gfd' },
            { type: 'cast', spell: 'gfd' },
            { type: 'gfd-resolve' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'building special', order: 'oldest' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'building special', order: 'oldest' },
        ],
    },
    {
        id: 'refill-magic',
        name: 'Working — two sugar-lump refills → 3 useful buffs',
        description: 'Seed qyoew, cast count 13, 530 towers at level 1 with SI+RB (100 max magic; FtHoF costs 62). Cast FtHoF → Building Special, click it, refill +100 with a sugar lump, cast → Click Frenzy, click, refill again, cast → Click Frenzy, click. Expected: 2 CF + 1 BS. Uses both allowed refills; no frames pass on refill.',
        config: {
            ...noBuffStart,
            seed: 'qyoew',
            startingCastCount: 13,
            towerLevel: 1,
            metamax: 530,
            expected: { cf: 2, bs: 1, ef: 0 },
        },
        route: [
            { type: 'change-auras', auras: 'si_rb' },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'building special', order: 'oldest' },
            { type: 'refill-magic' },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
            { type: 'refill-magic' },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
        ],
    },
    {
        id: 'insufficient-magic',
        name: 'Failing — insufficient magic and no cookie to click',
        description: 'Seed abcde, cast count 5, only 12 towers at level 1 (17 magic, no aura). FtHoF costs 20, so the cast fails; the following click finds no cookie and sits in an unreachable row; expected CF is not met. The cast failure, click failure, unreachable row, and mismatch are reported.',
        config: {
            ...noBuffStart,
            seed: 'abcde',
            startingCastCount: 5,
            towerLevel: 1,
            metamax: 12,
            expected: { cf: 1, bs: 0, ef: 0 },
        },
        route: [
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
        ],
    },
    {
        id: 'mismatch',
        name: 'Failing — route works, but expected buffs do not match',
        description: 'The seed abcde / cast count 5 FtHoF route from the first example works and yields Click Frenzy, but the expected count asks for 1 BS. The route is performable; the useful buff mismatch makes it FAILING.',
        config: {
            ...noBuffStart,
            seed: 'abcde',
            startingCastCount: 5,
            towerLevel: 1,
            metamax: 21,
            expected: { cf: 0, bs: 1, ef: 0 },
        },
        route: [
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
        ],
    },
    {
        id: 'refill-limit',
        name: 'Failing — a third sugar-lump refill exceeds the limit',
        description: 'Same working refill route, but one more refill action is attempted after both allowed refills have been used and magic is 38/100. The useful buffs are still correct, but the third refill is impossible (max 2 per route), so the route is FAILING.',
        config: {
            ...noBuffStart,
            seed: 'qyoew',
            startingCastCount: 13,
            towerLevel: 1,
            metamax: 530,
            expected: { cf: 2, bs: 1, ef: 0 },
        },
        route: [
            { type: 'change-auras', auras: 'si_rb' },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'building special', order: 'oldest' },
            { type: 'refill-magic' },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
            { type: 'refill-magic' },
            { type: 'cast', spell: 'fthof' },
            { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
            { type: 'refill-magic' },
        ],
    },
];
export function getExample(id) {
    return EXAMPLES.find((e) => e.id === id);
}
//# sourceMappingURL=examples.js.map