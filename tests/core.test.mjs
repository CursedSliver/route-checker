import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AURA_OPTIONS,
  EXAMPLES,
  SPELLS,
  SPELL_ORDER,
  computeMagicM,
  drawFtHoFOutcome,
  failChanceAt,
  gfdEligiblePool,
  gfdInnerCost,
  gfdInnerFailChance,
  gfdSelfCost,
  getFailChance,
  getSpellCost,
  randomDraws,
  refillMagicFrame,
  seededRandom,
  seededRandomForCast,
  simulateRoute,
  spellCostAt,
} from '../dist/core/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function baseConfig(overrides = {}) {
  return {
    seed: 'abcde',
    startingCastCount: 0,
    towerLevel: 1,
    metamax: 21,
    initialTowerCount: null,
    initialMagic: null,
    expected: { cf: 0, bs: 0, ef: 0 },
    diBuff: 'none',
    otherActiveBuffs: false,
    dragonflightActive: false,
    startingCookies: [],
    ...overrides,
  };
}

function clickGoldenCF() {
  return {
    type: 'click-onscreen',
    cookieType: 'golden',
    outcomeFilter: 'click frenzy',
    order: 'oldest',
  };
}
function clickGoldenBS() {
  return {
    type: 'click-onscreen',
    cookieType: 'golden',
    outcomeFilter: 'building special',
    order: 'oldest',
  };
}

/** Direct FtHoF outcome computation independent of the simulator's magic budget. */
function fthofOutcome({
  seed,
  cast,
  aura = 'si_rb',
  n = 0,
  season = 'none',
  adept = false,
  inept = false,
  dragonflight = false,
}) {
  const rng = seededRandomForCast(seed, cast);
  const fc = getFailChance('fthof', {
    aura,
    hasMagicAdept: adept,
    hasMagicInept: inept,
    onscreenCount: n,
  });
  const roll = rng();
  const success = roll < 1 - fc;
  const drawn = drawFtHoFOutcome(rng, success, season, dragonflight);
  return { roll, failChance: fc, success, ...drawn };
}

function expectApprox(actual, expected, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} ≈ ${expected} (epsilon ${epsilon})`,
  );
}

// ---------------------------------------------------------------------------
// RNG
// ---------------------------------------------------------------------------

test('seedrandom port matches the game reference vectors', () => {
  const vectors = {
    'abcde/0': [0.096563401, 0.3983788439, 0.5530024706, 0.4828525764, 0.1891491771, 0.5719834731, 0.1907666711, 0.4653737414],
    'abcde/1': [0.2346628107, 0.1467953965, 0.1844830969, 0.8715745446, 0.9549603765, 0.5475506678, 0.546844481, 0.3489116159],
    'abcde/2': [0.8371926014, 0.3297627534, 0.6975503074, 0.2593219272, 0.373889993, 0.2519874014, 0.5865851028, 0.7070619119],
    'pickl/0': [0.3701684481, 0.9569049436, 0.7508483222, 0.9290730756, 0.1097488072, 0.933857334, 0.785246102, 0.5416171013],
  };
  for (const [seed, expected] of Object.entries(vectors)) {
    const actual = randomDraws(seed, expected.length);
    actual.forEach((v, i) => {
      assert.equal(v.toFixed(10), expected[i].toFixed(10), `${seed}[${i}]`);
    });
  }
});

test('seededRandomForCast uses seed + "/" + count', () => {
  const a = randomDraws('qyhjm/17', 5).map((v) => v.toFixed(12));
  const rng = seededRandomForCast('qyhjm', 17);
  const b = Array.from({ length: 5 }, () => rng().toFixed(12));
  assert.deepEqual(a, b);
});

test('two independent generators with the same seed agree', () => {
  const a = seededRandom('abcde/12');
  const b = seededRandom('abcde/12');
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
});

test('different seeds produce different streams', () => {
  const a = randomDraws('abcde/0', 5);
  const b = randomDraws('abcdf/0', 5);
  assert.notDeepEqual(a, b);
});

// ---------------------------------------------------------------------------
// Magic, costs, fail chance
// ---------------------------------------------------------------------------

test('computeMagicM matches the v2.058 formula and reference table', () => {
  const expected = {
    0: [5, 13, 18, 24, 34, 44],
    1: [5, 13, 18, 24, 34, 44],
    5: [10, 17, 21, 27, 36, 46],
    12: [17, 21, 25, 30, 39, 48],
    13: [18, 22, 26, 31, 39, 48],
    21: [23, 27, 29, 34, 42, 50],
    212: [69, 70, 70, 72, 74, 78],
    530: [100, 101, 101, 102, 103, 105],
  };
  const levels = [1, 2, 3, 5, 10, 20];
  for (const [towers, values] of Object.entries(expected)) {
    values.forEach((value, i) => {
      assert.equal(computeMagicM(Number(towers), levels[i]), value, `${towers} towers L${levels[i]}`);
    });
  }
  // 0 towers behaves like 1 tower for magic max.
  assert.equal(computeMagicM(0, 1), computeMagicM(1, 1));
  assert.equal(computeMagicM(12, 0), computeMagicM(12, 1));
});

test('FtHoF spell cost matches reference values for each aura configuration', () => {
  assert.equal(spellCostAt('fthof', 17, 'si_rb'), 17);
  assert.equal(spellCostAt('fthof', 17, 'si'), 18);
  assert.equal(spellCostAt('fthof', 17, 'rb'), 19);
  assert.equal(spellCostAt('fthof', 17, 'none'), 20);

  assert.equal(spellCostAt('fthof', 100, 'si_rb'), 62);
  assert.equal(spellCostAt('fthof', 100, 'si'), 63);
  assert.equal(spellCostAt('fthof', 100, 'rb'), 69);
  assert.equal(spellCostAt('fthof', 100, 'none'), 70);

  // Guide routing tables assume SI+RB: 12 towers L1 (17 magic) => FtHoF 17.
  assert.equal(spellCostAt('fthof', computeMagicM(12, 1), 'si_rb'), 17);
});

test('magic refill formula matches the game', () => {
  // From empty at magicM 17: max(0.002, sqrt(0)) * 0.002 = 0.000004.
  assert.equal(refillMagicFrame(0, 17), 0.000004);
  const ps10 = Math.max(0.002, Math.sqrt(10 / Math.max(17, 100))) * 0.002;
  expectApprox(refillMagicFrame(10, 17), 10 + ps10);
  assert.equal(refillMagicFrame(17, 17), 17);
  // Never exceeds magicM.
  assert.equal(refillMagicFrame(99.999, 100), 100);
});

test('fail chance formula and DI / aura / onscreen modifiers match source order', () => {
  const base = failChanceAt('fthof', { aura: 'none', onscreenCount: 0 });
  expectApprox(base, 0.15);
  expectApprox(failChanceAt('fthof', { aura: 'si', onscreenCount: 0 }), 0.165);
  expectApprox(failChanceAt('fthof', { aura: 'si_rb', onscreenCount: 0 }), 0.1665);
  expectApprox(failChanceAt('fthof', { aura: 'rb', onscreenCount: 0 }), 0.1515);
  expectApprox(failChanceAt('fthof', { aura: 'none', onscreenCount: 1 }), 0.3);
  expectApprox(failChanceAt('fthof', { aura: 'si_rb', onscreenCount: 1 }), 0.3165);
  expectApprox(failChanceAt('fthof', { aura: 'none', hasMagicAdept: true, onscreenCount: 0 }), 0.015);
  expectApprox(failChanceAt('fthof', { aura: 'none', hasMagicInept: true, onscreenCount: 0 }), 0.75);
  // 0.15 * 0.1 * 1.11 + 0.15 = 0.16665
  expectApprox(failChanceAt('fthof', { aura: 'si_rb', hasMagicAdept: true, onscreenCount: 1 }), 0.16665);
  // Non-FtHoF spells never get the onscreen penalty.
  expectApprox(failChanceAt('cbg', { aura: 'none', onscreenCount: 5 }), 0.15);
  expectApprox(failChanceAt('hc', { aura: 'none', onscreenCount: 5 }), 0.15);
  // GFD inner floor is applied separately.
  expectApprox(
    gfdInnerFailChance('fthof', { aura: 'si_rb', hasMagicAdept: false, hasMagicInept: false, onscreenCount: 0 }),
    0.5,
  );
  expectApprox(
    gfdInnerFailChance('fthof', { aura: 'si_rb', hasMagicAdept: false, hasMagicInept: true, onscreenCount: 0 }),
    0.8325,
  );
});

// ---------------------------------------------------------------------------
// Direct FtHoF outcome table (seed abcde / pickl)
// ---------------------------------------------------------------------------

test('direct FtHoF outcome table: seed abcde, SI+RB, base', () => {
  const expected = [
    ['lucky', 'lucky', 'ruin', 'frenzy', 'lucky', 'click frenzy', 'click frenzy', 'blab', 'cursed finger', 'lucky', 'cookie storm drop', 'frenzy'],
  ][0];
  for (let row = 0; row < 12; row++) {
    const result = fthofOutcome({ seed: 'abcde', cast: row, aura: 'si_rb', n: 0 });
    assert.equal(result.outcome, expected[row], `row ${row}`);
  }
});

test('direct FtHoF outcome table: seed abcde, no aura, valentines, adept, n=1', () => {
  const noAura = ['lucky', 'lucky', 'click frenzy', 'frenzy', 'lucky', 'click frenzy', 'click frenzy', 'blab', 'cookie storm', 'lucky', 'cookie storm drop', 'frenzy'];
  const valentines = ['lucky', 'lucky', 'ruin', 'frenzy', 'click frenzy', 'cookie storm', 'cookie storm drop', 'blab', 'ruin', 'frenzy', 'building special', 'click frenzy'];
  const adept = ['lucky', 'lucky', 'click frenzy', 'frenzy', 'lucky', 'click frenzy', 'click frenzy', 'cookie storm drop', 'cookie storm', 'lucky', 'cookie storm drop', 'frenzy'];
  for (let row = 0; row < 12; row++) {
    assert.equal(fthofOutcome({ seed: 'abcde', cast: row, aura: 'none' }).outcome, noAura[row], `no aura row ${row}`);
    assert.equal(
      fthofOutcome({ seed: 'abcde', cast: row, aura: 'si_rb', season: 'valentines' }).outcome,
      valentines[row],
      `valentines row ${row}`,
    );
    assert.equal(fthofOutcome({ seed: 'abcde', cast: row, aura: 'si_rb', adept: true }).outcome, adept[row], `adept row ${row}`);
  }
  // n=1: row 9 flips from Lucky to Ruin because the threshold drops to 0.70.
  const row9n0 = fthofOutcome({ seed: 'abcde', cast: 9, aura: 'si_rb', n: 0 });
  const row9n1 = fthofOutcome({ seed: 'abcde', cast: 9, aura: 'si_rb', n: 1 });
  assert.equal(row9n0.outcome, 'lucky');
  assert.equal(row9n1.outcome, 'ruin');
  assert.equal(row9n1.success, false);
  // Rows 2,7,8 already backfire with n=0.
  for (const row of [2, 7, 8]) {
    assert.equal(fthofOutcome({ seed: 'abcde', cast: row, aura: 'si_rb', n: 1 }).success, false);
  }
});

test('direct FtHoF outcome table: seed pickl base and valentines', () => {
  const base = ['click frenzy', 'lucky', 'lucky', 'cookie storm drop', 'ruin', 'frenzy', 'click frenzy', 'click frenzy', 'lucky', 'lucky', 'frenzy', 'frenzy'];
  const val = ['lucky', 'lucky', 'cookie storm', 'building special', 'clot', 'frenzy', 'click frenzy', 'frenzy', 'click frenzy', 'lucky', 'cookie storm drop', 'cookie storm'];
  for (let row = 0; row < 12; row++) {
    assert.equal(fthofOutcome({ seed: 'pickl', cast: row, aura: 'si_rb' }).outcome, base[row], `base row ${row}`);
    assert.equal(
      fthofOutcome({ seed: 'pickl', cast: row, aura: 'si_rb', season: 'valentines' }).outcome,
      val[row],
      `valentines row ${row}`,
    );
  }
});

test('Dragonflight buff removes Click Frenzy from the FtHoF pool (RNG draw order preserved)', () => {
  // Row 5 is Click Frenzy without Dragonflight.
  assert.equal(fthofOutcome({ seed: 'abcde', cast: 5, aura: 'si_rb', dragonflight: false }).outcome, 'click frenzy');
  assert.equal(fthofOutcome({ seed: 'abcde', cast: 5, aura: 'si_rb', dragonflight: true }).outcome, 'building special');
  // Row 6 is also Click Frenzy; with DF it becomes Building Special.
  assert.equal(fthofOutcome({ seed: 'abcde', cast: 6, aura: 'si_rb', dragonflight: false }).outcome, 'click frenzy');
  const withDf = fthofOutcome({ seed: 'abcde', cast: 6, aura: 'si_rb', dragonflight: true });
  assert.notEqual(withDf.outcome, 'click frenzy');
});

test('valentines adds exactly one RNG draw before x/y and shifts outcomes', () => {
  // row 4: default Lucky, valentines Click Frenzy.
  assert.equal(fthofOutcome({ seed: 'abcde', cast: 4, aura: 'si_rb', season: 'none' }).outcome, 'lucky');
  assert.equal(fthofOutcome({ seed: 'abcde', cast: 4, aura: 'si_rb', season: 'valentines' }).outcome, 'click frenzy');
});

// ---------------------------------------------------------------------------
// GFD selection / pool / costs
// ---------------------------------------------------------------------------

test('GFD eligible pools match reference values', () => {
  const names = (pool) => pool.map((s) => SPELLS[s].abbr).join(',');
  assert.equal(names(gfdEligiblePool({ magic: 17, magicM: 17, aura: 'si_rb' })), 'CBG,FtHoF,ST,HC,SCP,RA,DI');
  assert.equal(names(gfdEligiblePool({ magic: 17, magicM: 17, aura: 'none' })), 'CBG,FtHoF,ST,HC,SCP,RA,DI');
  assert.equal(names(gfdEligiblePool({ magic: 7, magicM: 17, aura: 'si_rb' })), 'CBG,DI');
  assert.equal(names(gfdEligiblePool({ magic: 8, magicM: 17, aura: 'si_rb' })), 'CBG,ST,HC,DI');
  assert.equal(names(gfdEligiblePool({ magic: 10, magicM: 17, aura: 'si_rb' })), 'CBG,ST,HC,SCP,DI');
  assert.equal(names(gfdEligiblePool({ magic: 12, magicM: 17, aura: 'si_rb' })), 'CBG,FtHoF,ST,HC,SCP,DI');
  assert.equal(names(gfdEligiblePool({ magic: 14, magicM: 17, aura: 'si_rb' })), 'CBG,FtHoF,ST,HC,SCP,RA,DI');
  assert.equal(names(gfdEligiblePool({ magic: 18, magicM: 18, aura: 'si' })), 'CBG,FtHoF,ST,SE,HC,SCP,RA,DI');
  assert.equal(names(gfdEligiblePool({ magic: 34, magicM: 34, aura: 'si_rb' })), 'CBG,FtHoF,ST,SE,HC,SCP,RA,DI');
  assert.equal(gfdSelfCost(17, 'si_rb'), 3);
  assert.equal(gfdSelfCost(23, 'none'), 4);
  assert.equal(gfdSelfCost(34, 'si_rb'), 4);
  assert.equal(gfdSelfCost(100, 'none'), 8);
});

test('GFD selection examples: zqvqx, qyhjm, abcde', () => {
  // zqvqx row 0: roll 0.266901 -> floor(roll*7)=1 -> FtHoF; inner at row 1 fails -> ruin cookies.
  const z = simulateRoute(
    baseConfig({ seed: 'zqvqx', metamax: 12, expected: { cf: 0, bs: 0, ef: 1 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-resolve' },
      // The backfiring GFD FtHoF is a wrath cookie with Ruin, not EF, so also test the
      // direct FtHoF at the same row separately below.
    ],
  );
  assert.equal(z.status, 'FAILING'); // expected EF was not obtained
  assert.equal(z.finalState.onscreen.length, 1);
  assert.equal(z.finalState.onscreen[0].outcome, 'ruin');
  assert.equal(z.finalState.onscreen[0].type, 'wrath');
  assert.equal(z.finalState.spellsCastTotal, 1);
  // Direct FtHoF at row 1 (same RNG row as the inner cast) succeeds -> Building Special.
  const direct = fthofOutcome({ seed: 'zqvqx', cast: 1, aura: 'si_rb', n: 0 });
  assert.equal(direct.success, true);
  assert.equal(direct.outcome, 'building special');

  // qyhjm row 0 -> FtHoF; inner at row 1 succeeds -> Click Frenzy.
  const q = simulateRoute(
    baseConfig({ seed: 'qyhjm', metamax: 12, expected: { cf: 1, bs: 0, ef: 0 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-resolve' },
      clickGoldenCF(),
    ],
  );
  assert.equal(q.status, 'WORKING');
  assert.deepEqual(q.actual, { cf: 1, bs: 0, ef: 0 });

  // abcde row 0 -> CBG; inner at row 1 wins; CBG cost 7 -> half 3.5; final magic 10.5 + regen.
  const a = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 12, expected: { cf: 0, bs: 0, ef: 0 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-resolve' },
    ],
  );
  assert.equal(a.status, 'WORKING');
  assert.equal(a.finalState.spellsCastTotal, 1);
  assert.equal(a.finalState.onscreen.length, 0);
  assert.ok(a.finalState.magic > 10.5 && a.finalState.magic < 10.6, `magic ${a.finalState.magic}`);
  assert.equal(a.finalState.frame, 30);
});

test('GFD inner cast uses resolve-time cast count, so GFD offset can hit the next row', () => {
  // apkqs row 23 and 24 both choose FtHoF; both resolves read row 25 and produce Building Special.
  const r = simulateRoute(
    baseConfig({ seed: 'apkqs', startingCastCount: 23, metamax: 212, expected: { cf: 0, bs: 2, ef: 0 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-resolve' },
      clickGoldenBS(),
      clickGoldenBS(),
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.deepEqual(r.actual, { cf: 0, bs: 2, ef: 0 });
  const resolved = r.events.filter((e) => e.kind === 'gfd-resolve' && e.title.startsWith('GFD resolve:'));
  assert.equal(resolved.length, 2);
  assert.equal(r.finalState.spellsCastTotal, 25);
  assert.equal(r.finalState.frame, 30);
});

test('GFD selection charges self-cost and locks the half-cost at cast time', () => {
  // qyhjm row 0, 12 towers, SI+RB: FtHoF cost 17, half 8.5, GFD cost 3.
  // If we swap auras after casting, the locked inner cost must remain 8.5.
  const r = simulateRoute(
    baseConfig({
      seed: 'qyhjm',
      metamax: 12,
      expected: { cf: 1, bs: 0, ef: 0 },
    }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'change-auras', auras: 'none' },
      { type: 'gfd-resolve' },
      clickGoldenCF(),
    ],
  );
  assert.equal(r.status, 'WORKING');
  // Start 17 magic; GFD costs 3 -> 14; after 30 frames ~14.022; locked inner cost 8.5 -> ~5.522.
  assert.ok(r.finalState.magic > 5.5 && r.finalState.magic < 5.6, `magic ${r.finalState.magic}`);
  // Built with a locked cost of 8.5, not the current 10 (no aura).
  assert.ok(r.steps[3].notes.some((n) => n.includes('locked inner cost 8.5') || n.includes('cost 8.5') || n.includes('Magic 14.02 → 5.52')));
});

test('GFD eligibility edge: magic 6/17 SI+RB gives an empty pool and a failed GFD cast', () => {
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 12, initialMagic: 6, expected: { cf: 0, bs: 0, ef: 0 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
    ],
  );
  assert.equal(r.status, 'FAILING');
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0].message, /no eligible spells/i);
  assert.equal(r.finalState.magic, 6);
  assert.equal(r.finalState.spellsCastTotal, 0);
  assert.equal(r.finalState.pendingGfds.length, 0);
});

// ---------------------------------------------------------------------------
// GFD refunds, skip, resolve failure, pending at end
// ---------------------------------------------------------------------------

test('GFD-selected RA returns -1 and refunds the GFD self-cost (overflow shown)', () => {
  // abcde GFD at row 2, 12 towers SI+RB: pool 7, roll 0.837193 -> index 5 -> RA.
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 2, metamax: 12, expected: { cf: 0, bs: 0, ef: 0 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-resolve' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.spellsCastTotal, 3);
  assert.equal(r.finalState.onscreen.length, 0);
  // 17 - 3 = 14; +30 frames of regen; refund 3 -> > 17 (temporary overflow).
  assert.ok(r.finalState.magic > 17, `magic ${r.finalState.magic}`);
  assert.ok(r.events.some((e) => /refunded its self-cost/i.test(e.title)));
  assert.ok(r.events.some((e) => /temporarily above max magic/i.test(e.detail ?? '')));
});

test('GFD-selected ST with no active buffs refunds; with an active buff it costs magic', () => {
  // Find a GFD row that selects Stretch Time at 12 towers SI+RB.
  // Pool at 17/17 is [CBG, FtHoF, ST, HC, SCP, RA, DI]; need floor(roll*7)=2.
  let found = null;
  for (let row = 0; row < 200 && !found; row++) {
    const rng = seededRandomForCast('abcde', row);
    const roll = rng();
    const idx = Math.floor(roll * 7);
    if (idx === 2) found = { row, roll };
  }
  assert.ok(found, 'expected a Stretch Time GFD row');
  const route = [
    { type: 'change-auras', auras: 'si_rb' },
    { type: 'cast', spell: 'gfd' },
    { type: 'gfd-resolve' },
  ];
  const noBuffs = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: found.row, metamax: 12, expected: { cf: 0, bs: 0, ef: 0 } }),
    route,
  );
  assert.equal(noBuffs.status, 'WORKING');
  // Refund leaves 17 - 3 + regen + 3 => temporarily above 17.
  assert.ok(noBuffs.finalState.magic > 17, `no-buff magic ${noBuffs.finalState.magic}`);
  assert.ok(noBuffs.events.some((e) => /GFD #1 refunded its self-cost/i.test(e.title)));

  const withBuff = simulateRoute(
    baseConfig({
      seed: 'abcde',
      startingCastCount: found.row,
      metamax: 12,
      otherActiveBuffs: true,
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    route,
  );
  assert.equal(withBuff.status, 'WORKING');
  // ST cost at 17 magic SI+RB = floor((8 + 3.4) * 0.89) = floor(10.146) = 10; half = 5.
  // After GFD (3) + regen + inner (5), magic should be ~9.0.
  assert.ok(withBuff.finalState.magic < 10 && withBuff.finalState.magic > 8.9, `with-buff magic ${withBuff.finalState.magic}`);
  assert.ok(!withBuff.events.some((e) => /refunded its self-cost/i.test(e.title)));
});

test('GFD-selected SE success refunds; SE backfire pays half cost', () => {
  // Find a GFD row selecting Spontaneous Edifice that succeeds and one that backfires.
  // With 12 towers SI+RB, SE is excluded from the pool (not affordable at half price),
  // so use 530 towers L1 (magicM 100, SE cost 95, half 47.5; selfCost GFD = 8; pool includes SE).
  const pool = gfdEligiblePool({ magic: 100, magicM: 100, aura: 'si_rb' });
  assert.equal(pool.length, 8);
  let successRow = null;
  let failRow = null;
  for (let row = 0; row < 500 && (successRow === null || failRow === null); row++) {
    const rng = seededRandomForCast('abcde', row);
    const roll = rng();
    const idx = Math.floor(roll * 8);
    if (idx !== 3) continue; // SE is index 3 in the 8-spell pool
    // Resolve reads row + 1; inner fail chance floor 0.5.
    const innerRng = seededRandomForCast('abcde', row + 1);
    const innerRoll = innerRng();
    if (innerRoll < 0.5 && successRow === null) successRow = row;
    if (innerRoll >= 0.5 && failRow === null) failRow = row;
  }
  assert.notEqual(successRow, null);
  assert.notEqual(failRow, null);

  const run = (row) =>
    simulateRoute(
      baseConfig({ seed: 'abcde', startingCastCount: row, metamax: 530, expected: { cf: 0, bs: 0, ef: 0 } }),
      [
        { type: 'change-auras', auras: 'si_rb' },
        { type: 'cast', spell: 'gfd' },
        { type: 'gfd-resolve' },
      ],
    );
  const s = run(successRow);
  assert.ok(s.events.some((e) => /GFD #1 refunded its self-cost/i.test(e.title)), 'SE success should refund');
  assert.equal(s.finalState.spellsCastTotal, successRow + 1);
  assert.ok(s.finalState.magic > 100, `SE success overflow magic ${s.finalState.magic}`);

  const f = run(failRow);
  assert.ok(!f.events.some((e) => /GFD #1 refunded its self-cost/i.test(e.title)), 'SE backfire should not refund');
  // 100 - 7 (GFD self-cost) - 42 (SE half) + regen ~= 51.05.
  assert.ok(f.finalState.magic > 51 && f.finalState.magic < 51.1, `SE fail magic ${f.finalState.magic}`);
});

test('GFD inner refunds when magic is insufficient at resolve (GFD cancel)', () => {
  // apkqs row 23: GFD picks FtHoF, locked half cost 22.5, selfCost 5, 212 towers SI+RB (69 magic).
  // Cast FtHoF directly at row 24 (cost 45, outcome Frenzy) before resolving -> magic ~19 < 22.5,
  // so the inner FtHoF cannot cast and the GFD refunds its self-cost.
  const r = simulateRoute(
    baseConfig({
      seed: 'apkqs',
      startingCastCount: 23,
      metamax: 212,
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'cast', spell: 'fthof' },
      { type: 'gfd-resolve' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.ok(
    r.events.some((e) => /GFD #1 refunded its self-cost/i.test(e.title)),
    'inner FtHoF should be unaffordable and refund GFD self-cost',
  );
  // Direct FtHoF at row 24: outcome is Frenzy (a golden cookie, not a useful buff).
  assert.equal(r.finalState.onscreen.length, 1);
  assert.equal(r.finalState.onscreen[0].outcome, 'frenzy');
  assert.equal(r.finalState.onscreen[0].type, 'golden');
  // 69 - 5 (GFD) - 45 (direct FtHoF) + regen + 5 (refund) ~= 24.05.
  assert.ok(r.finalState.magic > 24 && r.finalState.magic < 24.2, `magic ${r.finalState.magic}`);
  assert.equal(r.finalState.spellsCastTotal, 25);
  assert.equal(r.finalState.pendingGfds.length, 0);
});

test('GFD skip clears pending resolves without refunding; cast count and cost remain', () => {
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 12, expected: { cf: 0, bs: 0, ef: 0 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-skip' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.spellsCastTotal, 1);
  assert.equal(r.finalState.magic, 14);
  assert.equal(r.finalState.pendingGfds.length, 0);
  assert.equal(r.finalState.frame, 0);
  assert.ok(r.events.some((e) => /Cleared 1 pending GFD resolve/i.test(e.detail ?? '')));
});

test('GFD skip with nothing pending is a harmless no-op', () => {
  const r = simulateRoute(baseConfig({ expected: { cf: 0, bs: 0, ef: 0 } }), [{ type: 'gfd-skip' }]);
  assert.equal(r.status, 'WORKING');
  assert.equal(r.problems.length, 0);
  assert.ok(r.events.some((e) => /No pending GFD resolves to clear/i.test(e.detail ?? '')));
});

test('GFD resolve with no pending GFD fails', () => {
  const r = simulateRoute(baseConfig({ expected: { cf: 0, bs: 0, ef: 0 } }), [{ type: 'gfd-resolve' }]);
  assert.equal(r.status, 'FAILING');
  assert.equal(r.problems.length, 1);
  assert.equal(r.problems[0].actionIndex, 1);
  assert.match(r.problems[0].message, /Resolve without corresponding GFD/i);
});

test('pending GFDs at route end are allowed and reported, not failed', () => {
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 12, expected: { cf: 0, bs: 0, ef: 0 } }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.pendingGfds.length, 1);
  assert.equal(r.finalState.pendingGfds[0].dueFrame, 30);
  assert.ok(r.events.some((e) => /Route ended with 1 pending GFD/i.test(e.title)));
});

test('tower-count waits advance time and can auto-resolve a pending GFD at its due frame', () => {
  // qyhjm GFD at frame 0 is due at frame 30. Alternate 12/13 towers (each change
  // waits 5 frames) to reach frame 30; the last tower-change wait triggers the
  // auto-resolve before the explicit clicks.
  const route = [
    { type: 'cast', spell: 'gfd' },
    { type: 'change-towers', amount: 13 }, // 0 -> 5
    { type: 'change-towers', amount: 12 }, // 5 -> 10
    { type: 'change-towers', amount: 13 }, // 10 -> 15
    { type: 'change-towers', amount: 12 }, // 15 -> 20
    { type: 'change-towers', amount: 13 }, // 20 -> 25
    { type: 'change-towers', amount: 12 }, // 25 -> 30, auto-resolve at 30
    clickGoldenCF(),
  ];
  const r = simulateRoute(
    baseConfig({
      seed: 'qyhjm',
      metamax: 13,
      initialTowerCount: 12,
      expected: { cf: 1, bs: 0, ef: 0 },
    }),
    route,
  );
  assert.equal(r.status, 'WORKING');
  assert.deepEqual(r.actual, { cf: 1, bs: 0, ef: 0 });
  assert.equal(r.finalState.frame, 30);
  const lastTowerStep = r.steps[6];
  assert.equal(lastTowerStep.frameStart, 25);
  assert.equal(lastTowerStep.frameEnd, 30);
  assert.equal(lastTowerStep.pendingBefore, 1);
  assert.equal(lastTowerStep.pendingAfter, 0);
  assert.ok(lastTowerStep.notes.some((n) => /GFD resolve: Force the Hand of Fate/.test(n)));
  assert.equal(r.finalState.onscreen.length, 0);
});

test('explicit GFD resolve after an auto-resolution explains that the GFD already resolved', () => {
  // qyhjm GFD at frame 0 is due at 30. Six tower changes (12->11->12...) reach
  // frame 30 and auto-resolve it; an explicit GFD resolve action then has
  // nothing left to resolve.
  const route = [
    { type: 'cast', spell: 'gfd' },
    { type: 'change-towers', amount: 11 },
    { type: 'change-towers', amount: 12 },
    { type: 'change-towers', amount: 11 },
    { type: 'change-towers', amount: 12 },
    { type: 'change-towers', amount: 11 },
    { type: 'change-towers', amount: 12 },
    { type: 'gfd-resolve' },
  ];
  const r = simulateRoute(
    baseConfig({
      seed: 'qyhjm',
      startingCastCount: 0,
      metamax: 12,
      initialTowerCount: 12,
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    route,
  );
  assert.equal(r.status, 'FAILING');
  assert.equal(r.finalState.frame, 30);
  assert.equal(r.finalState.pendingGfds.length, 0);
  assert.equal(r.finalState.onscreen.length, 1);
  assert.equal(r.finalState.onscreen[0].outcome, 'click frenzy');
  assert.equal(r.problems.length, 1);
  assert.equal(r.problems[0].actionIndex, 8);
  assert.match(r.problems[0].message, /Resolve without corresponding GFD/);
  assert.match(r.problems[0].message, /GFD #1 \(Force the Hand of Fate\) at frame 30/);
  assert.match(r.problems[0].message, /resolved automatically/);
});

test('multiple pending GFDs with different due frames resolve oldest-first; skip clears only the rest', () => {
  // qyhjm: cast GFD at frame 0 (due 30, picks FtHoF, locked 8.5), advance to
  // frame 5 with a tower change 12->13 (magicM 17->18), cast a second GFD at
  // frame 5 (due 35, picks FtHoF, locked 9). Resolve the oldest at frame 30,
  // then skip the second before its frame-35 due.
  const route = [
    { type: 'change-auras', auras: 'si_rb' },
    { type: 'cast', spell: 'gfd' },
    { type: 'change-towers', amount: 13 },
    { type: 'cast', spell: 'gfd' },
    { type: 'gfd-resolve' },
    { type: 'gfd-skip' },
  ];
  const r = simulateRoute(
    baseConfig({
      seed: 'qyhjm',
      startingCastCount: 0,
      metamax: 13,
      initialTowerCount: 12,
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    route,
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.frame, 30);
  assert.equal(r.finalState.spellsCastTotal, 2);
  assert.equal(r.finalState.pendingGfds.length, 0);
  assert.ok(r.finalState.magic > 2.5 && r.finalState.magic < 2.6, `magic ${r.finalState.magic}`);
  // GFD #1 resolves at 30, spawning a Lucky golden cookie (row 2, roll 0.3948).
  assert.equal(r.finalState.onscreen.length, 1);
  assert.equal(r.finalState.onscreen[0].outcome, 'lucky');
  assert.equal(r.steps[3].frameStart, 5);
  assert.equal(r.steps[4].frameStart, 5);
  assert.equal(r.steps[4].frameEnd, 30);
  assert.equal(r.steps[4].pendingBefore, 2);
  assert.equal(r.steps[4].pendingAfter, 1);
  assert.equal(r.steps[5].frameStart, 30);
  assert.equal(r.steps[5].pendingBefore, 1);
  assert.equal(r.steps[5].pendingAfter, 0);
  assert.ok(r.steps[5].notes.some((n) => /Cleared 1 pending GFD resolve.*GFD #2.*due frame 35/.test(n)));
});

test('click filters can target an exact spawned non-useful outcome in the middle of the onscreen list', () => {
  // Starting golden Other (oldest), then FtHoF row 3 spawns a golden Frenzy.
  // An exact 'frenzy' filter must select the spawned Frenzy, not the starting
  // Other; the generic 'other' filter would only reach the starting cookie
  // with oldest ordering.
  const config = baseConfig({
    seed: 'abcde',
    startingCastCount: 3,
    metamax: 530,
    startingCookies: [{ type: 'golden', outcome: 'other' }],
    expected: { cf: 0, bs: 0, ef: 0 },
  });
  const exact = simulateRoute(config, [
    { type: 'cast', spell: 'fthof' },
    { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'frenzy', order: 'oldest' },
    { type: 'cast', spell: 'st' },
  ]);
  assert.equal(exact.status, 'WORKING');
  assert.ok(exact.finalState.activeBuffs.includes('Frenzy'));
  assert.equal(exact.finalState.onscreen.length, 1);
  assert.equal(exact.finalState.onscreen[0].outcome, 'other'); // starting cookie still there
  assert.equal(exact.finalState.magic, 2); // 100 - 70 (FtHoF) - 28 (ST)
  assert.equal(exact.finalState.spellsCastTotal, 5); // row 3 -> 4, ST -> 5
  assert.match(exact.steps[1].notes.join(' '), /FtHoF golden cookie — Frenzy/);

  // The generic wildcard still matches any non-useful cookie (starting Other first).
  const wildcard = simulateRoute(config, [
    { type: 'cast', spell: 'fthof' },
    { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'other', order: 'oldest' },
  ]);
  assert.equal(wildcard.status, 'WORKING');
  assert.equal(wildcard.finalState.onscreen.length, 1);
  assert.equal(wildcard.finalState.onscreen[0].outcome, 'frenzy');
  assert.ok(!wildcard.finalState.activeBuffs.includes('Frenzy'));
});

test('malformed route actions are reported as problems instead of throwing', () => {
  const badSpell = simulateRoute(baseConfig(), [{ type: 'cast', spell: 'bogus' }]);
  assert.equal(badSpell.status, 'FAILING');
  assert.equal(badSpell.problems.length, 1);
  assert.equal(badSpell.problems[0].actionIndex, 1);
  assert.match(badSpell.problems[0].message, /Unknown spell "bogus"/);
  assert.equal(badSpell.finalState.spellsCastTotal, 0);

  const nullAction = simulateRoute(baseConfig(), [null]);
  assert.equal(nullAction.status, 'FAILING');
  assert.equal(nullAction.problems.length, 1);
  assert.match(nullAction.problems[0].message, /Malformed action/);
  assert.equal(nullAction.steps.length, 0);

  const missingType = simulateRoute(baseConfig(), [{ spell: 'fthof' }]);
  assert.equal(missingType.status, 'FAILING');
  assert.match(missingType.problems[0].message, /Malformed action/);

  const unknownType = simulateRoute(baseConfig(), [{ type: 'teleport' }]);
  assert.equal(unknownType.status, 'FAILING');
  assert.match(unknownType.problems[0].message, /Unknown action type/);
  assert.equal(unknownType.problems[0].actionIndex, 1);
});

test('clicking a spawned non-useful buff cookie (Frenzy) activates the buff so Stretch Time resolves', () => {
  // Seed abcde row 3 -> FtHoF success, outcome Frenzy (golden cookie). At 530
  // towers (magicM 100), FtHoF costs 70 and leaves 30 magic; ST costs 28.
  const r = simulateRoute(
    baseConfig({
      seed: 'abcde',
      startingCastCount: 3,
      metamax: 530,
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    [
      { type: 'cast', spell: 'fthof' },
      { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'other', order: 'oldest' },
      { type: 'cast', spell: 'st' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.onscreen.length, 0);
  assert.ok(r.finalState.activeBuffs.includes('Frenzy'));
  assert.equal(r.finalState.spellsCastTotal, 5);
  assert.equal(r.finalState.magic, 2); // 100 - 70 - 28
  assert.ok(r.steps[1].notes.some((n) => /No useful buff gained/.test(n)));
  assert.ok(r.steps[1].notes.some((n) => /Active buff "Frenzy" is now active/.test(n)));
  assert.ok(r.steps[2].notes.some((n) => /succeeded: stretched active buffs/.test(n)));
});

// ---------------------------------------------------------------------------
// Direct spell refunds and effects
// ---------------------------------------------------------------------------

test('direct RA returns -1: no magic spent, no cast count, still resolves its row', () => {
  // Row 0 with 530 towers no aura: RA would succeed, but no wrinkler can spawn.
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 530, expected: { cf: 0, bs: 0, ef: 0 } }),
    [{ type: 'cast', spell: 'ra' }, { type: 'cast', spell: 'fthof' }],
  );
  assert.equal(r.status, 'WORKING');
  // RA does not advance the cast count; the following FtHoF still uses row 0.
  // Row 0 outcome is Lucky (not useful), so no buffs.
  assert.equal(r.finalState.spellsCastTotal, 1);
  assert.equal(r.finalState.onscreen[0].outcome, 'lucky');
  assert.equal(r.steps[0].castCountBefore, 0);
  assert.equal(r.steps[0].castCountAfter, 0);
  assert.equal(r.steps[0].magicAfter, 100);
  assert.ok(r.steps[0].notes.some((n) => /returned -1/.test(n)));
});

test('direct SE success is a free skip; SE backfire costs magic and increments count', () => {
  const towers = 530; // magicM 100, SE cost 95, full magic 100
  const success = simulateRoute(baseConfig({ seed: 'abcde', metamax: towers }), [{ type: 'cast', spell: 'se' }]);
  assert.equal(success.finalState.spellsCastTotal, 0);
  assert.equal(success.finalState.magic, 100);
  assert.ok(success.steps[0].notes.some((n) => /SE success free skip/.test(n)));

  const backfire = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 7, metamax: towers }),
    [{ type: 'cast', spell: 'se' }],
  );
  // Row 7 roll 0.885967 >= 0.85 -> backfire.
  assert.equal(backfire.finalState.spellsCastTotal, 8);
  assert.equal(backfire.finalState.magic, 5);
  assert.ok(backfire.steps[0].notes.some((n) => /backfire/.test(n)));
});

test('direct ST fizzles with no active buffs, but resolves with any active buff', () => {
  const towers = 530; // magicM 100, ST cost 28
  const none = simulateRoute(baseConfig({ seed: 'abcde', metamax: towers }), [{ type: 'cast', spell: 'st' }]);
  assert.equal(none.finalState.spellsCastTotal, 0);
  assert.equal(none.finalState.magic, 100);

  for (const buffStart of [
    { otherActiveBuffs: true },
    { diBuff: 'adept' },
    { dragonflightActive: true },
    { startingCookies: [{ type: 'golden', outcome: 'click frenzy' }] },
  ]) {
    const route =
      buffStart.startingCookies && buffStart.startingCookies.length > 0
        ? [{ type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' }, { type: 'cast', spell: 'st' }]
        : [{ type: 'cast', spell: 'st' }];
    const r = simulateRoute(baseConfig({ seed: 'abcde', metamax: towers, expected: { cf: 0, bs: 0, ef: 0 }, ...buffStart }), route);
    const stStep = r.steps[r.steps.length - 1];
    assert.equal(stStep.castCountAfter, 1, `ST should cast with ${JSON.stringify(buffStart)}`);
    assert.equal(r.finalState.magic, 72, `ST cost with ${JSON.stringify(buffStart)}`);
  }
});

test('CBG failure applies Clot (active buff); HC/SCP apply their buffs', () => {
  // Row 7 backfires at base 0.85 threshold.
  const cbg = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 7, metamax: 530 }),
    [{ type: 'cast', spell: 'cbg' }],
  );
  assert.equal(cbg.finalState.spellsCastTotal, 8);
  assert.ok(cbg.finalState.activeBuffs.includes('Clot'));
  assert.equal(cbg.finalState.magic, 58); // 100 - floor(2 + 0.4*100) = 100 - 42

  const hcSuccess = simulateRoute(baseConfig({ seed: 'abcde', metamax: 530 }), [{ type: 'cast', spell: 'hc' }]);
  assert.ok(hcSuccess.finalState.activeBuffs.includes("Haggler's luck"));
  const hcFail = simulateRoute(baseConfig({ seed: 'abcde', startingCastCount: 7, metamax: 530 }), [{ type: 'cast', spell: 'hc' }]);
  assert.ok(hcFail.finalState.activeBuffs.includes("Haggler's misery"));
  const scpSuccess = simulateRoute(baseConfig({ seed: 'abcde', metamax: 530 }), [{ type: 'cast', spell: 'scp' }]);
  assert.ok(scpSuccess.finalState.activeBuffs.includes('Crafty pixies'));
  const scpFail = simulateRoute(baseConfig({ seed: 'abcde', startingCastCount: 7, metamax: 530 }), [{ type: 'cast', spell: 'scp' }]);
  assert.ok(scpFail.finalState.activeBuffs.includes('Nasty goblins'));

  // The game's Haggler's Charm / Summon Crafty Pixies branches kill the
  // opposite buff before adding their own (source main.js / minigameGrimoire).
  // At 530 towers: HC cost floor(10 + 0.1*100) = 20, SCP cost 30; row 0
  // succeeds, row 7 backfires.
  const hcBoth = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 530 }),
    [{ type: 'cast', spell: 'hc' }, { type: 'cast', spell: 'hc' }],
  );
  // Second HC uses the next cast count (row 1) and succeeds, so no failure
  // branch fires here. Use row 7 by starting at cast 7 and casting twice: row 7
  // backfires then row 8 backfires too. Instead start at 6: row 6 succeeds,
  // row 7 backfires.
  assert.ok(hcBoth.finalState.activeBuffs.includes("Haggler's luck"));
  const hcOpposite = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 6, metamax: 530 }),
    [{ type: 'cast', spell: 'hc' }, { type: 'cast', spell: 'hc' }],
  );
  assert.deepEqual(hcOpposite.finalState.activeBuffs, ["Haggler's misery"]);
  const scpOpposite = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 6, metamax: 530 }),
    [{ type: 'cast', spell: 'scp' }, { type: 'cast', spell: 'scp' }],
  );
  assert.deepEqual(scpOpposite.finalState.activeBuffs, ['Nasty goblins']);
});

test('DI sets Magic adept on success and removes Magic inept; failure sets Magic inept and removes Magic adept', () => {
  // 530 towers, no aura, DI cost floor(5 + 0.2*100) = 25.
  // Row 0 -> success. Starting with Magic inept: fail chance 0.75, roll 0.0966 < 0.25 -> success.
  const success = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 530, diBuff: 'inept' }),
    [{ type: 'cast', spell: 'di' }],
  );
  assert.equal(success.finalState.spellsCastTotal, 1);
  assert.deepEqual(success.finalState.activeBuffs, ['Magic adept']);
  assert.equal(success.finalState.magic, 75);

  // Row 2 roll 0.837193. With Magic adept, fail chance = 0.015 -> success (threshold 0.985).
  // To test failure, use inept starting? Starting with adept -> fail chance 0.015 -> succeeds.
  // Row 7 roll 0.885967: with adept, threshold 0.985 -> still succeeds. Use no buffs? For DI
  // itself, base threshold 0.85; row 7 backfires -> Magic inept.
  const fail = simulateRoute(baseConfig({ seed: 'abcde', startingCastCount: 7, metamax: 530 }), [
    { type: 'cast', spell: 'di' },
  ]);
  assert.equal(fail.finalState.spellsCastTotal, 8);
  assert.deepEqual(fail.finalState.activeBuffs, ['Magic inept']);
  assert.equal(fail.finalState.magic, 75);

  // With Magic adept active, row 7 roll 0.885967 < 0.985 -> succeeds and replaces nothing.
  const adeptRow7 = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 7, metamax: 530, diBuff: 'adept' }),
    [{ type: 'cast', spell: 'di' }],
  );
  assert.deepEqual(adeptRow7.finalState.activeBuffs, ['Magic adept']);
});

test('insufficient magic on a direct cast is a route failure and does not advance state', () => {
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 5, metamax: 12, expected: { cf: 1, bs: 0, ef: 0 } }),
    [{ type: 'cast', spell: 'fthof' }],
  );
  assert.equal(r.status, 'FAILING');
  assert.equal(r.problems[0].actionIndex, 1);
  assert.match(r.problems[0].message, /requires 20 magic, but only 17 is available/);
  assert.equal(r.finalState.spellsCastTotal, 5);
  assert.equal(r.finalState.magic, 17);
  assert.equal(r.finalState.onscreen.length, 0);
});

// ---------------------------------------------------------------------------
// Magic/tower timing
// ---------------------------------------------------------------------------

test('dualcast example: tower change waits 5 frames, clamps magic and updates max magic', () => {
  const ex = EXAMPLES.find((e) => e.id === 'dualcast');
  const r = simulateRoute(ex.config, ex.route);
  assert.equal(r.status, 'WORKING');
  const step2 = r.steps[1]; // cast
  const step3 = r.steps[2]; // change towers 212 -> 12
  const step4 = r.steps[3]; // cast at 12 towers
  assert.equal(step2.frameStart, 0);
  assert.equal(step2.frameEnd, 0);
  assert.equal(step2.magicAfter, 24);
  assert.equal(step3.frameStart, 0);
  assert.equal(step3.frameEnd, 5);
  assert.equal(step3.magicMBefore, 69);
  assert.equal(step3.magicMAfter, 17);
  assert.equal(step3.magicAfter, 17); // clamped from 24
  assert.equal(step4.frameStart, 5);
  assert.equal(step4.magicBefore, 17);
  assert.equal(step4.magicAfter, 0);
  assert.equal(step4.castCountAfter, 30);
});

test('tower change to the current count is a no-op and consumes no time', () => {
  const r = simulateRoute(
    baseConfig({ seed: 'qyhjm', metamax: 12, expected: { cf: 1, bs: 0, ef: 0 } }),
    [
      { type: 'change-towers', amount: 12 },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-resolve' },
      clickGoldenCF(),
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.steps[0].frameStart, 0);
  assert.equal(r.steps[0].frameEnd, 0);
  assert.equal(r.finalState.frame, 30);
});

test('tower count above metamax fails without changing state', () => {
  const r = simulateRoute(baseConfig({ metamax: 12 }), [{ type: 'change-towers', amount: 13 }]);
  assert.equal(r.status, 'FAILING');
  assert.equal(r.problems[0].actionIndex, 1);
  assert.match(r.problems[0].message, /exceeds metamax \(12\)/);
  assert.equal(r.finalState.towerCount, 12); // initial default is metamax (12)
});

test('initial tower count and initial magic overrides are accepted and validated', () => {
  const r = simulateRoute(
    baseConfig({
      seed: 'qyhjm',
      metamax: 13,
      initialTowerCount: 12,
      initialMagic: 16.5,
      expected: { cf: 1, bs: 0, ef: 0 },
    }),
    [{ type: 'cast', spell: 'gfd' }, { type: 'gfd-resolve' }, clickGoldenCF()],
  );
  // GFD cost 3 -> 13.5; inner FtHoF cost 10 -> ~3.5.
  assert.equal(r.status, 'WORKING');
  assert.equal(r.startSummary.initialTowerCount, 12);
  assert.equal(r.startSummary.initialMagic, 16.5);
  assert.equal(r.startSummary.initialMagicM, 17);
  assert.ok(r.finalState.magic > 3.5 && r.finalState.magic < 3.6, `magic ${r.finalState.magic}`);

  const tooMuchMagic = simulateRoute(
    baseConfig({ initialTowerCount: 12, initialMagic: 18 }),
    [],
  );
  assert.equal(tooMuchMagic.status, 'FAILING');
  assert.match(tooMuchMagic.problems[0].message, /exceeds the maximum magic \(17\)/);

  const tooManyTowers = simulateRoute(baseConfig({ metamax: 12, initialTowerCount: 13 }), []);
  assert.equal(tooManyTowers.status, 'FAILING');
  assert.match(tooManyTowers.problems[0].message, /exceeds metamax \(12\)/);
});

test('tower count 0 is allowed; magic max uses max(towers, 1)', () => {
  // 0 towers L1: magicM = 5. CBG cost floor(2 + 0.4*5) = 4. Row 0 succeeds.
  const r = simulateRoute(
    baseConfig({
      seed: 'abcde',
      metamax: 12,
      initialTowerCount: 0,
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    [{ type: 'cast', spell: 'cbg' }],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.startSummary.initialMagicM, 5);
  assert.equal(r.finalState.magic, 1);
  assert.equal(r.finalState.spellsCastTotal, 1);
});

// ---------------------------------------------------------------------------
// Onscreen cookies, starting outcomes and click selection
// ---------------------------------------------------------------------------

test('starting onscreen cookie outcomes can be clicked and count as useful buffs', () => {
  const r = simulateRoute(
    baseConfig({
      seed: 'abcde',
      metamax: 12,
      expected: { cf: 1, bs: 2, ef: 1 },
      startingCookies: [
        { type: 'golden', outcome: 'click frenzy' },
        { type: 'golden', outcome: 'building special' },
        { type: 'wrath', outcome: 'blood frenzy' },
        { type: 'wrath', outcome: 'building special' },
      ],
    }),
    [
      { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
      { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'building special', order: 'oldest' },
      { type: 'click-onscreen', cookieType: 'wrath', outcomeFilter: 'blood frenzy', order: 'oldest' },
      { type: 'click-onscreen', cookieType: 'wrath', outcomeFilter: 'building special', order: 'oldest' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.deepEqual(r.actual, { cf: 1, bs: 2, ef: 1 });
  assert.equal(r.finalState.onscreen.length, 0);
  assert.equal(r.usefulEvents.length, 4);
  assert.deepEqual(r.usefulEvents.map((u) => u.cookieSource), ['starting', 'starting', 'starting', 'starting']);
});

test('starting cookie type restricts legal outcomes (golden cannot give EF; wrath can give CF)', () => {
  const badGolden = simulateRoute(
    baseConfig({ startingCookies: [{ type: 'golden', outcome: 'blood frenzy' }] }),
    [],
  );
  assert.equal(badGolden.status, 'FAILING');
  assert.match(badGolden.problems[0].message, /golden cookie can only have outcome/);

  // Wrath cookies can give Click Frenzy in the game's popFunc, so a starting
  // wrath CF cookie is legal and counts as CF when clicked.
  const wrathCf = simulateRoute(
    baseConfig({
      expected: { cf: 1, bs: 0, ef: 0 },
      startingCookies: [{ type: 'wrath', outcome: 'click frenzy' }],
    }),
    [{ type: 'click-onscreen', cookieType: 'wrath', outcomeFilter: 'click frenzy', order: 'oldest' }],
  );
  assert.equal(wrathCf.status, 'WORKING');
  assert.deepEqual(wrathCf.actual, { cf: 1, bs: 0, ef: 0 });

  // Golden EF is impossible.
  const badGoldenEf = simulateRoute(
    baseConfig({ startingCookies: [{ type: 'golden', outcome: 'blood frenzy' }] }),
    [],
  );
  assert.equal(badGoldenEf.status, 'FAILING');
});

test('click selection uses type, outcome filter and oldest/newest ordering', () => {
  // Type-only oldest/newest among golden cookies: [CF (oldest), BS (newest)].
  const first = simulateRoute(
    baseConfig({
      expected: { cf: 1, bs: 0, ef: 0 },
      startingCookies: [
        { type: 'golden', outcome: 'click frenzy' },
        { type: 'golden', outcome: 'building special' },
      ],
    }),
    [{ type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'any', order: 'oldest' }],
  );
  assert.equal(first.status, 'WORKING');
  assert.deepEqual(first.actual, { cf: 1, bs: 0, ef: 0 });
  assert.equal(first.finalState.onscreen.length, 1);
  assert.equal(first.finalState.onscreen[0].outcome, 'building special');

  const newest = simulateRoute(
    baseConfig({
      expected: { cf: 0, bs: 1, ef: 0 },
      startingCookies: [
        { type: 'golden', outcome: 'click frenzy' },
        { type: 'golden', outcome: 'building special' },
      ],
    }),
    [{ type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'any', order: 'newest' }],
  );
  assert.equal(newest.status, 'WORKING');
  assert.deepEqual(newest.actual, { cf: 0, bs: 1, ef: 0 });
  assert.equal(newest.finalState.onscreen[0].outcome, 'click frenzy');
});

test('clicking a starting Other cookie gives no useful buff and no active buff; ST still fizzles', () => {
  const r = simulateRoute(
    baseConfig({
      seed: 'abcde',
      metamax: 530,
      startingCookies: [{ type: 'golden', outcome: 'other' }],
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    [
      { type: 'click-onscreen', cookieType: 'any', outcomeFilter: 'other', order: 'oldest' },
      { type: 'cast', spell: 'st' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.onscreen.length, 0);
  assert.equal(r.finalState.spellsCastTotal, 0); // ST fizzled: no active buffs
  assert.equal(r.finalState.magic, 100);
});

test('clicking a useful starting cookie creates an active buff so ST no longer fizzles', () => {
  const r = simulateRoute(
    baseConfig({
      seed: 'abcde',
      metamax: 530,
      startingCookies: [{ type: 'golden', outcome: 'click frenzy' }],
      expected: { cf: 1, bs: 0, ef: 0 },
    }),
    [
      { type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' },
      { type: 'cast', spell: 'st' },
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.spellsCastTotal, 1);
  assert.equal(r.finalState.magic, 72);
  assert.ok(r.finalState.activeBuffs.includes('Click Frenzy'));
});

test('click with no matching cookie fails and does not change state', () => {
  const r = simulateRoute(
    baseConfig({ expected: { cf: 0, bs: 0, ef: 0 } }),
    [{ type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'click frenzy', order: 'oldest' }],
  );
  assert.equal(r.status, 'FAILING');
  assert.equal(r.problems.length, 1);
  assert.equal(r.problems[0].actionIndex, 1);
  assert.match(r.problems[0].message, /Cannot click onscreen cookie: no cookie matches/);
  assert.match(r.problems[0].message, /there are no cookies onscreen/);
});

test('onscreen cookies add +15% FtHoF backfire chance each (n feedback)', () => {
  // Seed abcde row 9: with n=0 -> Lucky; with one starting onscreen cookie (n=1) -> Ruin.
  const withCookie = simulateRoute(
    baseConfig({
      seed: 'abcde',
      startingCastCount: 9,
      metamax: 21,
      startingCookies: [{ type: 'golden', outcome: 'other' }],
      expected: { cf: 0, bs: 0, ef: 0 },
    }),
    [{ type: 'cast', spell: 'fthof' }],
  );
  assert.equal(withCookie.finalState.onscreen.length, 2);
  const spawned = withCookie.finalState.onscreen.find((c) => c.source === 'fthof');
  assert.equal(spawned.outcome, 'ruin');
  assert.equal(spawned.type, 'wrath');
  assert.ok(withCookie.steps[0].notes.some((n) => /success threshold 0\.700000/.test(n)));

  const withoutCookie = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 9, metamax: 21, expected: { cf: 0, bs: 0, ef: 0 } }),
    [{ type: 'cast', spell: 'fthof' }],
  );
  assert.equal(withoutCookie.finalState.onscreen[0].outcome, 'lucky');
  assert.ok(withoutCookie.steps[0].notes.some((n) => /success threshold 0\.850000/.test(n)));
});

test('clicking a spawned FtHoF cookie is the only way to count its useful buff', () => {
  const unclicked = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 5, metamax: 21, expected: { cf: 1, bs: 0, ef: 0 } }),
    [{ type: 'cast', spell: 'fthof' }],
  );
  assert.equal(unclicked.status, 'FAILING');
  assert.deepEqual(unclicked.actual, { cf: 0, bs: 0, ef: 0 });
  assert.equal(unclicked.finalState.onscreen.length, 1);

  const clicked = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 5, metamax: 21, expected: { cf: 1, bs: 0, ef: 0 } }),
    [{ type: 'cast', spell: 'fthof' }, clickGoldenCF()],
  );
  assert.equal(clicked.status, 'WORKING');
  assert.deepEqual(clicked.actual, { cf: 1, bs: 0, ef: 0 });
});

// ---------------------------------------------------------------------------
// Sugar-lump magic refills
// ---------------------------------------------------------------------------

test('sugar-lump refill adds +100 magic, caps at max magic, is instant and is tracked', () => {
  // 1000 towers L1 -> max magic 130. Start empty: refill 1 -> 100, refill 2 -> 130 (capped).
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 1000, initialMagic: 0, expected: { cf: 0, bs: 0, ef: 0 } }),
    [{ type: 'refill-magic' }, { type: 'refill-magic' }],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.magic, 130);
  assert.equal(r.finalState.magicM, 130);
  assert.equal(r.finalState.refillsUsed, 2);
  assert.equal(r.finalState.maxRefills, 2);
  assert.equal(r.finalState.frame, 0); // instant
  assert.equal(r.finalState.spellsCastTotal, 0);
  assert.equal(r.steps[0].frameStart, 0);
  assert.equal(r.steps[0].frameEnd, 0);
  assert.equal(r.steps[0].magicBefore, 0);
  assert.equal(r.steps[0].magicAfter, 100);
  assert.equal(r.steps[1].magicAfter, 130);
  assert.ok(r.steps[0].notes.some((n) => /refills used 1 \/ 2/.test(n)));
  assert.ok(r.steps[1].notes.some((n) => /refills used 2 \/ 2/.test(n)));

  // Small max magic: +100 is capped at 17.
  const capped = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 12, initialMagic: 0, expected: { cf: 0, bs: 0, ef: 0 } }),
    [{ type: 'refill-magic' }],
  );
  assert.equal(capped.status, 'WORKING');
  assert.equal(capped.finalState.magic, 17);
  assert.equal(capped.finalState.refillsUsed, 1);
  assert.ok(capped.steps[0].notes.some((n) => /Magic 0 → 17 \(max 17\)/.test(n)));
});

test('refill at full magic is a no-op that consumes no refill; a third actual refill fails', () => {
  // Start full (17/17): refill does nothing and does not count.
  const full = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 12, initialMagic: 17, expected: { cf: 0, bs: 0, ef: 0 } }),
    [{ type: 'change-auras', auras: 'si_rb' }, { type: 'refill-magic' }],
  );
  assert.equal(full.status, 'WORKING');
  assert.equal(full.finalState.magic, 17);
  assert.equal(full.finalState.refillsUsed, 0);
  assert.ok(full.steps[1].notes.some((n) => /Refill magic skipped/.test(n)));
  assert.ok(full.steps[1].notes.some((n) => /no sugar lump is used/.test(n)));

  // A GFD refund can leave magic temporarily above max (funny frame); refill is
  // skipped rather than clamping magic down to max.
  const overflow = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 2, metamax: 12, initialMagic: 17 }),
    [
      { type: 'change-auras', auras: 'si_rb' },
      { type: 'cast', spell: 'gfd' },
      { type: 'gfd-resolve' },
      { type: 'refill-magic' },
    ],
  );
  assert.equal(overflow.status, 'WORKING');
  assert.ok(overflow.finalState.magic > 17);
  assert.equal(overflow.finalState.refillsUsed, 0);
  assert.ok(overflow.steps[3].notes.some((n) => /Refill magic skipped/.test(n)));

  // 17 magic, GFD costs 3: full no-op, then three spend/refill cycles. The
  // third actual refill exceeds the two-per-route limit.
  const route = [
    { type: 'change-auras', auras: 'si_rb' },
    { type: 'refill-magic' }, // full at 17 -> skipped, 0 used
    { type: 'cast', spell: 'gfd' }, // 17 -> 14
    { type: 'refill-magic' }, // 14 -> 17, 1 used
    { type: 'cast', spell: 'gfd' }, // 17 -> 14
    { type: 'refill-magic' }, // 14 -> 17, 2 used
    { type: 'cast', spell: 'gfd' }, // 17 -> 14
    { type: 'refill-magic' }, // 14 < 17, but limit reached -> problem
  ];
  const limited = simulateRoute(
    baseConfig({ seed: 'abcde', metamax: 12, initialMagic: 17, expected: { cf: 0, bs: 0, ef: 0 } }),
    route,
  );
  assert.equal(limited.status, 'FAILING');
  assert.equal(limited.problems.length, 1);
  assert.equal(limited.problems[0].actionIndex, 8);
  assert.match(limited.problems[0].message, /both sugar-lump refills \(max 2 per route\) have already been used/);
  assert.equal(limited.finalState.refillsUsed, 2);
  assert.equal(limited.finalState.magic, 14);
  assert.equal(limited.finalState.pendingGfds.length, 3); // pending at end allowed
  assert.equal(limited.steps[1].magicAfter, 17); // skipped no-op kept magic at 17
});

test('refill magic example uses both refills; the refill-limit example fails on the third', () => {
  const working = EXAMPLES.find((e) => e.id === 'refill-magic');
  const limit = EXAMPLES.find((e) => e.id === 'refill-limit');
  assert.ok(working && limit);
  const w = simulateRoute(working.config, working.route);
  assert.equal(w.status, 'WORKING');
  assert.deepEqual(w.actual, { cf: 2, bs: 1, ef: 0 });
  assert.equal(w.finalState.refillsUsed, 2);
  assert.equal(w.finalState.magic, 38);
  assert.equal(w.finalState.spellsCastTotal, 16);
  assert.equal(w.finalState.frame, 0);

  const l = simulateRoute(limit.config, limit.route);
  assert.equal(l.status, 'FAILING');
  assert.deepEqual(l.actual, { cf: 2, bs: 1, ef: 0 });
  assert.equal(l.problems.length, 1);
  assert.equal(l.problems[0].actionIndex, 10);
  assert.match(l.problems[0].message, /both sugar-lump refills/);
  assert.equal(l.finalState.refillsUsed, 2);
});

// ---------------------------------------------------------------------------
// Expected-buff matching, problem reporting, validation
// ---------------------------------------------------------------------------

test('expected useful buffs are compared per type, not just by total', () => {
  // Route produces 1 CF; expected BS 1 (same total 1).
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 5, metamax: 21, expected: { cf: 0, bs: 1, ef: 0 } }),
    [{ type: 'cast', spell: 'fthof' }, clickGoldenCF()],
  );
  assert.equal(r.status, 'FAILING');
  assert.deepEqual(r.actual, { cf: 1, bs: 0, ef: 0 });
  const mismatch = r.problems.find((p) => p.scope === 'result');
  assert.ok(mismatch);
  assert.match(mismatch.message, /Expected: CF 0, BS 1, EF 0/);
  assert.match(mismatch.message, /Actually gained: CF 1, BS 0, EF 0/);
});

test('all detected problems are listed with action indices', () => {
  const ex = EXAMPLES.find((e) => e.id === 'insufficient-magic');
  const r = simulateRoute(ex.config, ex.route);
  assert.equal(r.status, 'FAILING');
  assert.equal(r.problems.length, 3);
  assert.deepEqual(
    r.problems.map((p) => [p.scope, p.actionIndex ?? null]),
    [
      ['action', 1],
      ['action', 2],
      ['result', null],
    ],
  );
  assert.match(r.problems[0].message, /Cannot cast Force the Hand of Fate/);
  assert.match(r.problems[1].message, /Cannot click onscreen cookie/);
  assert.match(r.problems[2].message, /Useful buffs do not match expectation/);
});

test('invalid start states return FAILING with start problems', () => {
  const cases = [
    [{ seed: '' }, /Seed is required/],
    [{ startingCastCount: -1 }, /Starting cast count/],
    [{ towerLevel: 0 }, /Tower level/],
    [{ metamax: 0 }, /Metamax tower count/],
    [{ initialMagic: -1 }, /Initial magic/],
    [{ expected: { cf: -1, bs: 0, ef: 0 } }, /Expected CF count/],
  ];
  for (const [overrides, pattern] of cases) {
    const r = simulateRoute(baseConfig(overrides), []);
    assert.equal(r.status, 'FAILING');
    assert.ok(r.problems.length >= 1);
    assert.ok(r.problems.some((p) => p.scope === 'start' && pattern.test(p.message)), JSON.stringify(r.problems));
  }
});

test('empty route works only when expected buffs are all zero', () => {
  assert.equal(simulateRoute(baseConfig(), []).status, 'WORKING');
  const r = simulateRoute(baseConfig({ expected: { cf: 1, bs: 0, ef: 0 } }), []);
  assert.equal(r.status, 'FAILING');
  assert.match(r.problems[0].message, /Useful buffs do not match expectation/);
});

test('season and aura changes are instant and affect subsequent casts', () => {
  // Valentine's row 4 example.
  const r = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 4, metamax: 21, expected: { cf: 1, bs: 0, ef: 0 } }),
    [
      { type: 'change-season', season: 'valentines' },
      { type: 'cast', spell: 'fthof' },
      clickGoldenCF(),
    ],
  );
  assert.equal(r.status, 'WORKING');
  assert.equal(r.finalState.frame, 0);
  assert.equal(r.finalState.season, 'valentines');
});

test('starting Dragonflight removes Click Frenzy from FtHoF pools', () => {
  // Row 5 is Click Frenzy without DF, Building Special with DF.
  const withDf = simulateRoute(
    baseConfig({
      seed: 'abcde',
      startingCastCount: 5,
      metamax: 21,
      dragonflightActive: true,
      expected: { cf: 0, bs: 1, ef: 0 },
    }),
    [{ type: 'cast', spell: 'fthof' }, clickGoldenBS()],
  );
  assert.equal(withDf.status, 'WORKING');
  assert.deepEqual(withDf.actual, { cf: 0, bs: 1, ef: 0 });

  const withoutDf = simulateRoute(
    baseConfig({ seed: 'abcde', startingCastCount: 5, metamax: 21, expected: { cf: 1, bs: 0, ef: 0 } }),
    [{ type: 'cast', spell: 'fthof' }, clickGoldenCF()],
  );
  assert.equal(withoutDf.status, 'WORKING');
});

// ---------------------------------------------------------------------------
// Examples
// ---------------------------------------------------------------------------

test('all shipped examples produce their documented status and buff counts', () => {
  const working = new Set(['single-fthof', 'valentine', 'gfd-fthof', 'gfd-skip', 'dualcast', 'gfd-offset', 'refill-magic']);
  const failing = new Set(['insufficient-magic', 'mismatch', 'refill-limit']);
  assert.equal(EXAMPLES.length, working.size + failing.size);
  for (const ex of EXAMPLES) {
    const r = simulateRoute(ex.config, ex.route);
    if (working.has(ex.id)) {
      assert.equal(r.status, 'WORKING', `${ex.id}: ${JSON.stringify(r.problems)}`);
      assert.deepEqual(r.actual, ex.config.expected, `${ex.id} actual`);
    } else {
      assert.equal(r.status, 'FAILING', ex.id);
      assert.ok(r.problems.length > 0, ex.id);
    }
  }
});

test('each example id is unique', () => {
  const ids = EXAMPLES.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

// ---------------------------------------------------------------------------
// Misc sanity
// ---------------------------------------------------------------------------

test('spell order and display names are present for all nine spells', () => {
  assert.equal(SPELL_ORDER.length, 9);
  for (const id of SPELL_ORDER) {
    assert.ok(SPELLS[id]);
    assert.ok(SPELLS[id].name.length > 0);
  }
  assert.equal(SPELL_ORDER.join(','), 'cbg,fthof,st,se,hc,scp,gfd,ra,di');
});

test('aura configurations are the four legal two-slot combinations', () => {
  assert.deepEqual(AURA_OPTIONS.map((o) => o.value).sort(), ['none', 'rb', 'si', 'si_rb']);
});

test('GFD inner cost is half the full cost without flooring', () => {
  assert.equal(gfdInnerCost('fthof', 17, 'si_rb'), 8.5);
  assert.equal(gfdInnerCost('cbg', 17, 'si_rb'), 3.5);
  assert.equal(gfdInnerCost('se', 100, 'si_rb'), 42);
});
