// Differential audit: GFD outer selection and full inner resolution through
// simulateRoute vs the ACTUAL game code (M.castSpell, M.logic, GFD setTimeout
// callback, spell win/fail) from cookieclicker-src.
import { createOracle } from './game-oracle.mjs';
import { simulateRoute, computeMagicM } from '../../dist/core/index.js';

const FORCE_TO_OUTCOME = {
  'frenzy': 'frenzy', 'multiply cookies': 'lucky', 'click frenzy': 'click frenzy',
  'cookie storm': 'cookie storm', 'blab': 'blab', 'building special': 'building special',
  'cookie storm drop': 'cookie storm drop', 'free sugar lump': 'free sugar lump',
  'clot': 'clot', 'ruin cookies': 'ruin', 'cursed finger': 'cursed finger',
  'blood frenzy': 'blood frenzy',
};
const AURA_MULT = { none: 0, rb: 0.1, si: 1, si_rb: 1.1 };
const SPELL_NAME_TO_ID = {
  'Conjure Baked Goods': 'cbg', 'Force the Hand of Fate': 'fthof', 'Stretch Time': 'st',
  'Spontaneous Edifice': 'se', "Haggler's Charm": 'hc', 'Summon Crafty Pixies': 'scp',
  "Gambler's Fever Dream": 'gfd', 'Resurrect Abomination': 'ra', 'Diminish Ineptitude': 'di',
};
const oracle = createOracle();
const { sandbox, Game, M, tower } = oracle;

function resetBuffs({ di, other, df }) {
  for (const k of Object.keys(Game.buffs)) delete Game.buffs[k];
  if (di === 'adept') Game.buffs['Magic adept'] = { name: 'Magic adept', time: 1e9 };
  if (di === 'inept') Game.buffs['Magic inept'] = { name: 'Magic inept', time: 1e9 };
  if (other) Game.buffs['Other active buff'] = { name: 'Other active buff', time: 1e9 };
  if (df) Game.buffs['Dragonflight'] = { name: 'Dragonflight', time: 1e9 };
}

function setup({ seed, cast, towers, level, magic, aura, di, other, df, season, startingN }) {
  tower.amount = towers; tower.level = level;
  M.computeMagicM();
  M.magic = magic == null ? M.magicM : magic;
  M.spellsCastTotal = cast;
  M.spellsCast = 0;
  Game.seed = seed;
  Game.season = season === 'valentines' ? 'valentines' : '';
  Game.__auraMultSI = AURA_MULT[aura];
  Game.shimmerTypes.golden.n = startingN;
  Game.shimmerTypes.golden.spawned = 0;
  Game.lastShimmer = null;
  Game.__spawned = [];
  Game.__popups = [];
  sandbox.__timers = [];
  resetBuffs({ di, other, df });
}

// ---------- Part 1: GFD outer cast selection / cost ----------
const seeds = ['abcde', 'qyhjm', 'pickl', 'zqvqx', 'qxbqw', 'apkqs', 'zzzzz', 'cdefg'];
const castsOuter = [0, 1, 2, 3, 7, 11, 23, 28, 37, 55];
const towerConfigs = [
  { towers: 12, level: 1, magic: null }, // 17 magic
  { towers: 21, level: 1, magic: null }, // 23
  { towers: 100, level: 1, magic: null }, // 42?
  { towers: 212, level: 1, magic: null }, // 69
  { towers: 530, level: 1, magic: null }, // 100
  { towers: 12, level: 1, magic: 7 },
  { towers: 12, level: 1, magic: 8 },
  { towers: 12, level: 1, magic: 10 },
  { towers: 12, level: 1, magic: 12 },
  { towers: 12, level: 1, magic: 14 },
  { towers: 12, level: 1, magic: 6 },
  { towers: 530, level: 1, magic: 50 },
  { towers: 530, level: 1, magic: 30 },
  { towers: 0, level: 1, magic: null },  // 5 magic
  { towers: 0, level: 21, magic: null }, // high level, 0 towers
];
const auraKeys = ['none', 'rb', 'si', 'si_rb'];
const seasons = ['none', 'valentines'];

let outerCases = 0, outerMismatches = 0;
const outerExamples = [];
let chosenSpellChecks = 0, chosenSpellMismatch = 0;

for (const seed of seeds) {
  for (const cast of castsOuter) {
    for (const tc of towerConfigs) {
      for (const aura of auraKeys) {
        for (const season of seasons) {
          outerCases++;
          const state = { seed, cast, towers: tc.towers, level: tc.level, magic: tc.magic, aura, di: 'none', other: false, df: false, season, startingN: 0 };
          setup(state);
          const gOk = M.castSpell(M.spells["gambler's fever dream"]);
          const gMagic = M.magic, gCast = M.spellsCastTotal, timers = sandbox.__timers.length;
          const popup = Game.__popups.join(' | ');
          // Simulator route
          const cfg = {
            seed, startingCastCount: cast, towerLevel: tc.level, metamax: Math.max(tc.towers, 1),
            initialTowerCount: tc.towers, initialMagic: tc.magic,
            expected: { cf: 0, bs: 0, ef: 0 }, diBuff: 'none', otherActiveBuffs: false,
            dragonflightActive: false, startingCookies: [],
          };
          const route = [];
          if (season === 'valentines') route.push({ type: 'change-season', season: 'valentines' });
          if (aura !== 'none') route.push({ type: 'change-auras', auras: aura });
          route.push({ type: 'cast', spell: 'gfd' });
          const r = simulateRoute(cfg, route);
          const simOk = r.finalState.pendingGfds.length === 1;
          // Compare failures:
          let expectedFailure = null;
          if (!gOk) {
            // Distinguish insufficient magic vs empty pool
            const selfCost = (() => {
              const auraMult = AURA_MULT[aura];
              const mm = computeMagicM(tc.towers, tc.level);
              const mag = tc.magic == null ? mm : tc.magic;
              return { mag, selfCost: Math.floor((3 + 0.05 * mm) * (1 - 0.1 * auraMult)) };
            })();
            expectedFailure = expectedFailure || (selfCost.mag < selfCost.selfCost ? 'insufficient-magic' : 'no-eligible-spells');
          }
          const probs = r.problems.map((p) => p.message).join(' ; ');
          if (!gOk) {
            if (simOk || !probs.match(expectedFailure === 'insufficient-magic' ? /requires .* magic/ : /no eligible spells/)) {
              outerMismatches++;
              if (outerExamples.length < 10) outerExamples.push({ kind: 'failure', state, gOk, simOk, probs, expectedFailure });
            }
            if (Math.abs(gMagic - r.finalState.magic) > 1e-9 || gCast !== r.finalState.spellsCastTotal) {
              outerMismatches++;
              if (outerExamples.length < 10) outerExamples.push({ kind: 'failure-state', state, gMagic, gCast, simMagic: r.finalState.magic, simCast: r.finalState.spellsCastTotal });
            }
            continue;
          }
          if (!simOk) {
            outerMismatches++;
            if (outerExamples.length < 10) outerExamples.push({ kind: 'sim-not-pending', state, gOk, probs });
            continue;
          }
          // chosen spell from popup: "Casting <name><br>for X magic..."
          const m = popup.match(/Casting ([^<]+)<br>for ([0-9.]+) magic/);
          let gChosenName = m ? m[1] : null;
          // inner cost is reported in popup as Beautify(cost); name has html entities none.
          const simCastEvent = r.events.find((e) => e.kind === 'cast' && /chose /.test(e.detail || ''));
          const simChosenMatch = simCastEvent ? simCastEvent.detail.match(/chose (.+?) from \d+ eligible/) : null;
          const simChosenName = simChosenMatch ? simChosenMatch[1] : null;
          chosenSpellChecks++;
          if (gChosenName !== simChosenName) {
            chosenSpellMismatch++;
            outerMismatches++;
            if (outerExamples.length < 10) outerExamples.push({ kind: 'chosen', state, gChosenName, simChosenName, popup });
          }
          if (Math.abs(gMagic - r.finalState.magic) > 1e-9) {
            outerMismatches++;
            if (outerExamples.length < 10) outerExamples.push({ kind: 'magic', state, gMagic, simMagic: r.finalState.magic });
          }
          if (gCast !== r.finalState.spellsCastTotal) {
            outerMismatches++;
            if (outerExamples.length < 10) outerExamples.push({ kind: 'cast', state, gCast, simCast: r.finalState.spellsCastTotal });
          }
        }
      }
    }
  }
}
console.log(`GFD outer cases: ${outerCases}, mismatches: ${outerMismatches} (chosen checks ${chosenSpellChecks}/${chosenSpellMismatch})`);
console.log(JSON.stringify(outerExamples.slice(0, 6), null, 2));
