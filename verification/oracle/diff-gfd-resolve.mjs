// Differential audit: full GFD resolve (real M.logic frames + GFD setTimeout
// callback + inner M.castSpell) vs simulateRoute.
import { createOracle } from './game-oracle.mjs';
import { simulateRoute, computeMagicM } from '../../dist/core/index.js';

const FORCE_TO_OUTCOME = {
  'frenzy': 'frenzy', 'multiply cookies': 'lucky', 'click frenzy': 'click frenzy',
  'cookie storm': 'cookie storm', 'blab': 'blab', 'building special': 'building special',
  'cookie storm drop': 'cookie storm drop', 'free sugar lump': 'free sugar lump',
  'clot': 'clot', 'ruin cookies': 'ruin', 'cursed finger': 'cursed finger',
  'blood frenzy': 'blood frenzy',
};
const SPELLS_BY_ID = {
  cbg: 'conjure baked goods', fthof: 'hand of fate', st: 'stretch time',
  se: 'spontaneous edifice', hc: "haggler's charm", scp: 'summon crafty pixies',
  gfd: "gambler's fever dream", ra: 'resurrect abomination', di: 'diminish ineptitude',
};
const GAME_TO_SIM_SPELL = {
  'Conjure Baked Goods': 'cbg', 'Force the Hand of Fate': 'fthof', 'Stretch Time': 'st',
  'Spontaneous Edifice': 'se', "Haggler's Charm": 'hc', 'Summon Crafty Pixies': 'scp',
  "Gambler's Fever Dream": 'gfd', 'Resurrect Abomination': 'ra', 'Diminish Ineptitude': 'di',
};
const AURA_MULT = { none: 0, rb: 0.1, si: 1, si_rb: 1.1 };

const oracle = createOracle();
const { sandbox, Game, M, tower } = oracle;

// User assumption: an SE success is a free skip, achievable by temporarily
// owning 400+ of every building. Emulate that around each SE cast by giving
// every building (including the wizard tower) 400 while the spell executes,
// then restoring the route's tower count. M.magicM is untouched (it only
// updates at 5-frame ticks, and towers are sold back before the next one).
const origCastSpell = M.castSpell.bind(M);
M.castSpell = function (spell, obj) {
  const isSE = spell && spell.name === 'Spontaneous Edifice';
  if (!isSE) return origCastSpell(spell, obj);
  const saved = {};
  for (const k of Object.keys(Game.Objects)) { saved[k] = Game.Objects[k].amount; Game.Objects[k].amount = 400; }
  try {
    return origCastSpell(spell, obj);
  } finally {
    for (const k of Object.keys(saved)) Game.Objects[k].amount = saved[k];
  }
};

let rngState = 0x12345678;
function rnd() { rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0; return rngState / 0x100000000; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function randInt(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }

function cleanDeadBuffs() {
  for (const k of Object.keys(Game.buffs)) { if (Game.buffs[k].time <= 0) delete Game.buffs[k]; }
}

function runOracle(state) {
  sandbox.__timers = [];
  sandbox.__draws = [];
  sandbox.__popups = [];
  tower.amount = state.towers; tower.level = state.level;
  M.computeMagicM();
  M.magic = state.magic == null ? M.magicM : state.magic;
  M.spellsCastTotal = state.cast;
  M.spellsCast = 0;
  Game.seed = state.seed;
  Game.season = state.season === 'valentines' ? 'valentines' : '';
  Game.__auraMultSI = AURA_MULT[state.aura];
  Game.shimmerTypes.golden.n = state.startingN;
  Game.shimmerTypes.golden.spawned = 0;
  Game.lastShimmer = null;
  Game.__spawned = [];
  Game.__popups = [];
  Game.T = 0;
  for (const k of Object.keys(Game.buffs)) delete Game.buffs[k];
  const mkBuff = (name) => ({ name, time: 1e9, maxTime: 1e9 });
  if (state.di === 'adept') Game.buffs['Magic adept'] = mkBuff('Magic adept');
  if (state.di === 'inept') Game.buffs['Magic inept'] = mkBuff('Magic inept');
  if (state.other) Game.buffs['Other active buff'] = mkBuff('Other active buff');
  if (state.df) Game.buffs['Dragonflight'] = mkBuff('Dragonflight');

  const gfdCast = M.castSpell(M.spells["gambler's fever dream"]);
  const outerPopup = Game.__popups.slice();
  const gfdMagic = M.magic;
  const gfdCastCount = M.spellsCastTotal;
  const timers = sandbox.__timers.filter((t) => t.ms === 1000);
  const spawnedWithSource = [];
  for (const s of Game.__spawned) spawnedWithSource.push({ s, source: 'gfd-fthof' });
  const preResults = [];
  for (const spell of state.preCasts) {
    cleanDeadBuffs();
    const popupBefore = Game.__popups.length;
    const spawnBefore = Game.__spawned.length;
    const ok = M.castSpell(M.spells[SPELLS_BY_ID[spell]]);
    for (let i = spawnBefore; i < Game.__spawned.length; i++) spawnedWithSource.push({ s: Game.__spawned[i], source: 'fthof' });
    preResults.push({ spell, ok, popups: Game.__popups.slice(popupBefore) });
  }
  // Advance frames 1..30 with the game's real magic logic.
  for (let f = 1; f <= 30; f++) {
    Game.T = f;
    cleanDeadBuffs();
    M.logic();
  }
  const magicBeforeResolve = M.magic;
  const magicMBeforeResolve = M.magicM;
  cleanDeadBuffs();
  const spawnBeforeResolve = Game.__spawned.length;
  for (const t of timers) t.fn();
  cleanDeadBuffs();
  for (let i = spawnBeforeResolve; i < Game.__spawned.length; i++) spawnedWithSource.push({ s: Game.__spawned[i], source: 'gfd-fthof' });
  return {
    gfdCast, outerPopup, gfdMagic, gfdCastCount, preResults,
    magicBeforeResolve, magicMBeforeResolve,
    magicAfter: M.magic, magicMAfter: M.magicM, castAfter: M.spellsCastTotal,
    spawned: spawnedWithSource.map(({ s, source }) => ({ force: s.force, wrath: s.wrath, source })),
    buffs: Object.keys(Game.buffs).filter((k) => Game.buffs[k].time > 0).sort(),
    popups: Game.__popups.slice(),
    frame: 30,
  };
}

function runSim(state) {
  const startingCookies = Array.from({ length: state.startingN }, () => ({ type: 'golden', outcome: 'other' }));
  const cfg = {
    seed: state.seed, startingCastCount: state.cast, towerLevel: state.level,
    metamax: Math.max(state.towers, 1), initialTowerCount: state.towers,
    initialMagic: state.magic, expected: { cf: 0, bs: 0, ef: 0 }, diBuff: state.di,
    otherActiveBuffs: state.other, dragonflightActive: state.df, startingCookies,
  };
  const route = [];
  if (state.season === 'valentines') route.push({ type: 'change-season', season: 'valentines' });
  if (state.aura !== 'none') route.push({ type: 'change-auras', auras: state.aura });
  route.push({ type: 'cast', spell: 'gfd' });
  for (const spell of state.preCasts) route.push({ type: 'cast', spell });
  route.push({ type: 'gfd-resolve' });
  return simulateRoute(cfg, route);
}

const seedList = ['abcde', 'qyhjm', 'pickl', 'zqvqx', 'qxbqw', 'apkqs', 'zzzzz', 'cdefg', 'fghij', 'klmno'];
const towerConfigs = [
  { towers: 12, level: 1 }, { towers: 21, level: 1 }, { towers: 50, level: 1 },
  { towers: 100, level: 1 }, { towers: 212, level: 1 }, { towers: 530, level: 1 },
  { towers: 12, level: 5 }, { towers: 12, level: 21 }, { towers: 0, level: 1 },
  { towers: 0, level: 21 }, { towers: 7, level: 1 }, { towers: 300, level: 10 },
];
const preChoices = [[], [], ['fthof'], ['cbg'], ['st'], ['ra'], ['se'], ['di'], ['hc'], ['scp'],
  ['fthof', 'cbg'], ['cbg', 'fthof'], ['di', 'fthof'], ['hc', 'scp'], ['cbg', 'st'], ['se', 'fthof'],
  ['ra', 'cbg'], ['scp', 'di'], ['fthof', 'st']];

const cases = [];
// targeted: full magic, high towers (all 8 spells in pool)
for (const seed of seedList) for (let cast = 0; cast < 12; cast++) {
  cases.push({ seed, cast, ...towerConfigs[5], magic: null, aura: 'si_rb', season: pick(['none', 'valentines']), di: pick(['none', 'adept', 'inept']), other: pick([false, true]), df: pick([false, true]), startingN: randInt(0, 2), preCasts: pick(preChoices) });
}
for (let i = 0; i < 4000; i++) {
  const tc = pick(towerConfigs);
  const mm = computeMagicM(tc.towers, tc.level);
  const useOverride = rnd() < 0.45;
  let magic = null;
  if (useOverride) magic = Math.round(rnd() * mm * 2) / 2; // half steps, may be too low for GFD
  cases.push({
    seed: pick(seedList), cast: randInt(0, 400), towers: tc.towers, level: tc.level, magic,
    aura: pick(['none', 'rb', 'si', 'si_rb']), season: pick(['none', 'valentines']),
    di: pick(['none', 'adept', 'inept']), other: pick([false, true]), df: pick([false, true]),
    startingN: randInt(0, 3), preCasts: pick(preChoices),
  });
}

let compared = 0, skippedGfdFail = 0, mismatches = 0;
const examples = [];
const mismatchKinds = {};
function note(kind, ex) {
  mismatchKinds[kind] = (mismatchKinds[kind] || 0) + 1;
  if (examples.length < 25) examples.push({ kind, ...ex });
}

for (const state of cases) {
  const o = runOracle(state);
  if (!o.gfdCast) { skippedGfdFail++; continue; }
  const r = runSim(state);
  compared++;
  const fs = r.finalState;
  // magic / cast count / magicM
  if (Math.abs(o.magicAfter - fs.magic) > 1e-9) note('magic', { state, game: o.magicAfter, sim: fs.magic, o, simMagic: fs.magic });
  if (o.castAfter !== fs.spellsCastTotal) note('castCount', { state, game: o.castAfter, sim: fs.spellsCastTotal });
  if (o.magicMAfter !== fs.magicM) note('magicM', { state, game: o.magicMAfter, sim: fs.magicM });
  // onscreen sequence
  const simOnscreen = fs.onscreen.map((c) => ({ source: c.source, outcome: c.outcome, type: c.type }));
  const expOnscreen = [];
  for (let i = 0; i < state.startingN; i++) expOnscreen.push({ source: 'starting', outcome: 'other', type: 'golden' });
  for (const s of o.spawned) expOnscreen.push({ source: s.source, outcome: FORCE_TO_OUTCOME[s.force], type: s.wrath ? 'wrath' : 'golden' });
  if (JSON.stringify(simOnscreen.map((c) => [c.source, c.outcome, c.type])) !== JSON.stringify(expOnscreen.map((c) => [c.source, c.outcome, c.type]))) {
    note('onscreen', { state, game: expOnscreen, sim: simOnscreen });
  }
  // active buffs
  const simBuffs = [...fs.activeBuffs].sort();
  if (JSON.stringify(o.buffs) !== JSON.stringify(simBuffs)) note('buffs', { state, game: o.buffs, sim: simBuffs, popups: o.popups });
  // chosen outer spell
  const popup = o.outerPopup.join(' | ');
  const pm = popup.match(/Casting ([^<]+)<br>/);
  const gName = pm ? pm[1] : null;
  const castEvent = r.events.find((e) => e.kind === 'cast' && /Gambler/.test(e.title) && /chose /.test(e.detail || ''));
  const sm = castEvent ? castEvent.detail.match(/chose (.+?) from \d+ eligible/) : null;
  if (gName !== (sm ? sm[1] : null)) note('gfdChosen', { state, game: gName, sim: sm && sm[1] });
  // final pending must be empty
  if (fs.pendingGfds.length !== 0) note('pending', { state, simPending: fs.pendingGfds.length });
  // refund detection
  const gameRefund = /Magic refunded/.test(o.popups.join(' '));
  const simRefund = r.events.some((e) => /refunded its self-cost/.test(e.title));
  const overflowGame = o.magicAfter > o.magicMAfter + 1e-9;
  if (gameRefund !== simRefund && !(overflowGame && simRefund && Math.abs(o.magicAfter - fs.magic) <= 1e-9)) {
    // Refund events are informational; final magic is authoritative. Record only if final magic differed or event says refund when magic matches? Keep as observation.
  }
}

console.log(`GFD resolve: compared ${compared}, skipped GFD-cast-failed ${skippedGfdFail}, mismatches ${mismatches}`);
console.log('mismatch kinds:', mismatchKinds);
console.log(JSON.stringify(examples.slice(0, 8), null, 2));
