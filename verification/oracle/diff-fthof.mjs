// Differential audit: FtHoF through simulateRoute vs the ACTUAL game code
// (M.castSpell + M.spells['hand of fate'] from minigameGrimoire.js).
import { createOracle } from './game-oracle.mjs';
import { simulateRoute, seededRandomForCast, getFailChance, drawFtHoFOutcome, doesBackfire, randomDraws } from '../../dist/core/index.js';

const FORCE_TO_OUTCOME = {
  'frenzy': 'frenzy',
  'multiply cookies': 'lucky',
  'click frenzy': 'click frenzy',
  'cookie storm': 'cookie storm',
  'blab': 'blab',
  'building special': 'building special',
  'cookie storm drop': 'cookie storm drop',
  'free sugar lump': 'free sugar lump',
  'clot': 'clot',
  'ruin cookies': 'ruin',
  'cursed finger': 'cursed finger',
  'blood frenzy': 'blood frenzy',
};
const AURA_MULT = { none: 0, rb: 0.1, si: 1, si_rb: 1.1 };
const AURA_KEYS = ['none', 'rb', 'si', 'si_rb'];
const DI_OPTS = ['none', 'adept', 'inept'];
const SEASONS = ['none', 'valentines'];
const N_VALUES = [0, 1, 2, 3];
const DF_VALUES = [false, true];
const seeds = ['abcde', 'qyhjm', 'pickl', 'zqvqx', 'qxbqw', 'apkqs', 'zzzzz', 'aaaaa', 'fghij'];
const casts = Array.from({ length: 40 }, (_, i) => i); // rows 0..39

const oracle = createOracle();
const { sandbox, Game, M, tower } = oracle;

function oracleCast({ seed, cast, aura, di, n, season, df }) {
  sandbox.__timers = [];
  sandbox.__draws = [];
  // state
  tower.amount = 530; tower.level = 1;
  M.computeMagicM();
  M.magic = M.magicM;
  M.spellsCastTotal = cast;
  M.spellsCast = 0;
  for (const k of Object.keys(Game.buffs)) delete Game.buffs[k];
  if (di === 'adept') Game.buffs['Magic adept'] = { name: 'Magic adept', time: 1 };
  if (di === 'inept') Game.buffs['Magic inept'] = { name: 'Magic inept', time: 1 };
  if (df) Game.buffs['Dragonflight'] = { name: 'Dragonflight', time: 1 };
  Game.seed = seed;
  Game.season = season === 'valentines' ? 'valentines' : '';
  Game.__auraMultSI = AURA_MULT[aura];
  Game.shimmerTypes.golden.n = n;
  Game.lastShimmer = null;
  const ok = M.castSpell(M.spells['hand of fate']);
  const sh = Game.lastShimmer;
  return {
    ok,
    force: sh ? sh.force : null,
    wrath: sh ? sh.wrath : null,
    draws: [...sandbox.__draws],
    magicAfter: M.magic,
    castAfter: M.spellsCastTotal,
    failChance: 0.15 * (di === 'adept' ? 0.1 : 1) * (di === 'inept' ? 5 : 1) * (1 + 0.1 * AURA_MULT[aura]) + 0.15 * n,
  };
}

function simCast({ seed, cast, aura, di, n, season, df }) {
  const startingCookies = Array.from({ length: n }, () => ({ type: 'golden', outcome: 'other' }));
  const cfg = {
    seed, startingCastCount: cast, towerLevel: 1, metamax: 530, initialTowerCount: 530,
    initialMagic: null, expected: { cf: 0, bs: 0, ef: 0 }, diBuff: di,
    otherActiveBuffs: false, dragonflightActive: df, startingCookies,
  };
  const route = [];
  if (season === 'valentines') route.push({ type: 'change-season', season: 'valentines' });
  if (aura !== 'none') route.push({ type: 'change-auras', auras: aura });
  route.push({ type: 'cast', spell: 'fthof' });
  const r = simulateRoute(cfg, route);
  const spawned = r.finalState.onscreen.find((c) => c.source === 'fthof');
  return {
    outcome: spawned ? spawned.outcome : null,
    type: spawned ? spawned.type : null,
    magicAfter: r.finalState.magic,
    castAfter: r.finalState.spellsCastTotal,
    status: r.status,
    problems: r.problems,
  };
}

let cases = 0, mismatches = 0, drawLenMismatches = 0, drawSeqMismatches = 0, magicMismatch = 0;
const examples = [];
for (const seed of seeds) {
  for (const cast of casts) {
    for (const aura of AURA_KEYS) {
      for (const di of DI_OPTS) {
        for (const n of N_VALUES) {
          for (const season of SEASONS) {
            for (const df of DF_VALUES) {
              cases++;
              const g = oracleCast({ seed, cast, aura, di, n, season, df });
              const s = simCast({ seed, cast, aura, di, n, season, df });
              const simOutcome = FORCE_TO_OUTCOME[g.force];
              const simType = g.wrath ? 'wrath' : 'golden';
              if (g.force && (s.outcome !== simOutcome || s.type !== simType)) {
                mismatches++;
                if (examples.length < 10) examples.push({ kind: 'outcome', seed, cast, aura, di, n, season, df, game: { force: g.force, wrath: g.wrath }, sim: { outcome: s.outcome, type: s.type } });
              }
              if (Math.abs(g.magicAfter - s.magicAfter) > 1e-9) {
                magicMismatch++;
                if (examples.length < 10) examples.push({ kind: 'magic', seed, cast, aura, di, n, season, df, game: g.magicAfter, sim: s.magicAfter });
              }
              // Draw stream: oracle draws must equal first k draws of seededRandomForCast(seed, cast).
              const mine = randomDraws(`${seed}/${cast}`, g.draws.length);
              if (g.draws.length !== mine.length || g.draws.some((v, i) => v !== mine[i])) {
                drawSeqMismatches++;
                if (examples.length < 10) examples.push({ kind: 'draws', seed, cast, aura, di, n, season, df, len: g.draws.length });
              }
            }
          }
        }
      }
    }
  }
}
console.log(`FtHoF cases: ${cases}, outcome mismatches: ${mismatches}, magic mismatches: ${magicMismatch}, draw-stream mismatches: ${drawSeqMismatches}`);
console.log('examples:', JSON.stringify(examples.slice(0, 5), null, 2));
