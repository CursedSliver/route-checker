// Differential audit of event timing: random routes mixing tower changes, casts,
// GFD queue/resolve/skip and starting-cookie clicks, driven through the ACTUAL
// game code (M.logic frames, M.castSpell, M.computeMagicM, GFD setTimeout
// callbacks) vs simulateRoute. Compares the full state after every action.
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
const SPELL_KEY_TO_ID = {
  'conjure baked goods': 'cbg', 'hand of fate': 'fthof', 'stretch time': 'st',
  'spontaneous edifice': 'se', "haggler's charm": 'hc', 'summon crafty pixies': 'scp',
  "gambler's fever dream": 'gfd', 'resurrect abomination': 'ra', 'diminish ineptitude': 'di',
};
const AURA_MULT = { none: 0, rb: 0.1, si: 1, si_rb: 1.1 };

const oracle = createOracle();
const { sandbox, Game, M, tower } = oracle;

// SE free-skip emulation: temporarily own 400+ of every building.
const origCastSpell = M.castSpell.bind(M);
M.castSpell = function (spell, obj) {
  const isSE = spell && spell.name === 'Spontaneous Edifice';
  if (!isSE) return origCastSpell(spell, obj);
  const saved = {};
  for (const k of Object.keys(Game.Objects)) { saved[k] = Game.Objects[k].amount; Game.Objects[k].amount = 400; }
  try { return origCastSpell(spell, obj); }
  finally { for (const k of Object.keys(saved)) Game.Objects[k].amount = saved[k]; }
};

let rngState = 0x9e3779b9;
function rnd() { rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0; return rngState / 0x100000000; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function randInt(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }

function makeState() {
  const towers = pick([0, 1, 7, 12, 13, 21, 50, 100, 150, 212, 300, 530]);
  const level = pick([1, 1, 1, 2, 5, 21]);
  const mm = computeMagicM(towers, level);
  const override = rnd() < 0.35; // full magic override (mid-bar start)
  return {
    seed: pick(['abcde', 'qyhjm', 'pickl', 'zqvqx', 'qxbqw', 'apkqs', 'zzzzz', 'cdefg']),
    cast: randInt(0, 500), towers, level,
    magic: override ? Math.round(rnd() * mm * 2) / 2 : null,
    aura: pick(['none', 'none', 'rb', 'si', 'si_rb']),
    season: pick(['none', 'none', 'valentines']),
    di: pick(['none', 'none', 'adept', 'inept']),
    other: pick([false, false, true]),
    df: pick([false, false, false, true]),
    startingN: randInt(0, 3),
    metamax: Math.max(1, towers + pick([0, 0, 0, 1, 5, 20])),
  };
}

function runOracleRoute(state, actions) {
  sandbox.__timers = [];
  sandbox.__popups = [];
  tower.amount = state.towers; tower.level = state.level;
  M.computeMagicM();
  M.magic = state.magic == null ? M.magicM : state.magic;
  M.spellsCastTotal = state.cast; M.spellsCast = 0;
  Game.seed = state.seed;
  Game.season = '';
  Game.__auraMultSI = AURA_MULT.none;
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

  let frame = 0;
  let startingRemaining = state.startingN;
  const pending = []; // {dueFrame, fn}
  const spawned = []; // {source, force, wrath}
  const snapshots = [];

  const cleanDead = () => { for (const k of Object.keys(Game.buffs)) { if (Game.buffs[k].time <= 0) delete Game.buffs[k]; } };
  const advanceTo = (target) => {
    while (frame < target) {
      frame++;
      Game.T = frame;
      cleanDead();
      M.logic();
      while (pending.length && pending[0].dueFrame <= frame) {
        const p = pending.shift();
        cleanDead();
        const spBefore = Game.__spawned.length;
        p.fn();
        for (let i = spBefore; i < Game.__spawned.length; i++) spawned.push({ source: 'gfd-fthof', force: Game.__spawned[i].force, wrath: Game.__spawned[i].wrath });
        cleanDead();
      }
    }
  };

  const snapshot = () => {
    const onscreen = [];
    for (let i = 0; i < startingRemaining; i++) onscreen.push(['starting', 'other', 'golden']);
    for (const s of spawned) onscreen.push([s.source, FORCE_TO_OUTCOME[s.force], s.wrath ? 'wrath' : 'golden']);
    return {
      frame, magic: M.magic, magicM: M.magicM, towers: tower.amount,
      cast: M.spellsCastTotal, onscreen, pending: pending.length,
      hasAnyBuff: Object.keys(Game.buffs).some((k) => Game.buffs[k].time > 0),
      adept: !!Game.buffs['Magic adept'] && Game.buffs['Magic adept'].time > 0,
      inept: !!Game.buffs['Magic inept'] && Game.buffs['Magic inept'].time > 0,
      df: !!Game.buffs['Dragonflight'] && Game.buffs['Dragonflight'].time > 0,
    };
  };

  for (const action of actions) {
    switch (action.type) {
      case 'change-towers': {
        const amt = action.amount;
        if (Number.isInteger(amt) && amt >= 0 && amt <= state.metamax && amt !== tower.amount) {
          tower.amount = amt;
          const target = frame % 5 === 0 ? frame + 5 : frame + (5 - (frame % 5));
          advanceTo(target);
        }
        break;
      }
      case 'change-season':
        if (action.season === 'valentines' || action.season === 'none') Game.season = action.season === 'valentines' ? 'valentines' : '';
        break;
      case 'change-auras':
        if (action.auras in AURA_MULT) Game.__auraMultSI = AURA_MULT[action.auras];
        break;
      case 'cast': {
        const key = SPELLS_BY_ID[action.spell] || action.spell;
        const spell = M.spells[key];
        const spBefore = Game.__spawned.length;
        const timersBefore = sandbox.__timers.length;
        const castBefore = M.spellsCastTotal;
        cleanDead();
        M.castSpell(spell);
        for (let i = spBefore; i < Game.__spawned.length; i++) spawned.push({ source: 'fthof', force: Game.__spawned[i].force, wrath: Game.__spawned[i].wrath });
        if (action.spell === 'gfd') {
          const newTimers = sandbox.__timers.slice(timersBefore).filter((t) => t.ms === 1000);
          // A successful GFD cast increments the cast count and schedules exactly one timer.
          if (M.spellsCastTotal !== castBefore && newTimers.length === 1) {
            pending.push({ dueFrame: frame + 30, fn: newTimers[0].fn });
          }
        }
        break;
      }
      case 'gfd-resolve': {
        if (pending.length > 0) advanceTo(pending[0].dueFrame);
        break;
      }
      case 'gfd-skip':
        pending.length = 0;
        break;
      case 'click-onscreen': {
        // Only generated for starting golden Other cookies.
        if (startingRemaining > 0) {
          startingRemaining--;
          Game.shimmerTypes.golden.n = Math.max(0, Game.shimmerTypes.golden.n - 1);
        }
        break;
      }
    }
    snapshots.push(snapshot());
  }
  return { snapshots, frame };
}

function spellCostFor(state, spell) {
  const mm = computeMagicM(state.towers, state.level);
  return Math.floor((({ cbg: [2, 0.4], fthof: [10, 0.6], st: [8, 0.2], se: [20, 0.75], hc: [10, 0.1], scp: [10, 0.2], gfd: [3, 0.05], ra: [20, 0.1], di: [5, 0.2] })[spell][0] + (({ cbg: [2, 0.4], fthof: [10, 0.6], st: [8, 0.2], se: [20, 0.75], hc: [10, 0.1], scp: [10, 0.2], gfd: [3, 0.05], ra: [20, 0.1], di: [5, 0.2] })[spell][1]) * mm) * (1 - 0.1 * AURA_MULT[state.aura]));
}

function genActions(state) {
  const spells = ['fthof', 'fthof', 'gfd', 'gfd', 'cbg', 'st', 'se', 'ra', 'hc', 'scp', 'di'];
  const actions = [];
  let currentTowers = state.towers;
  const n = randInt(4, 11);
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.28) {
      // tower change: sometimes same, sometimes above metamax, sometimes valid
      let amt;
      const k = rnd();
      if (k < 0.12) amt = currentTowers;
      else if (k < 0.2) amt = state.metamax + randInt(1, 5);
      else amt = randInt(0, state.metamax);
      actions.push({ type: 'change-towers', amount: amt });
      if (Number.isInteger(amt) && amt >= 0 && amt <= state.metamax) currentTowers = amt;
    } else if (r < 0.6) {
      actions.push({ type: 'cast', spell: pick(spells) });
    } else if (r < 0.72) {
      actions.push({ type: 'gfd-resolve' });
    } else if (r < 0.8) {
      actions.push({ type: 'gfd-skip' });
    } else if (r < 0.88) {
      actions.push({ type: pick(['change-auras', 'change-season']), ...(rnd() < 0.5 ? { auras: pick(['none', 'rb', 'si', 'si_rb']) } : { season: pick(['none', 'valentines']) }) });
      // fix malformed random action: ensure correct payload
      const last = actions[actions.length - 1];
      if (last.type === 'change-auras') { delete last.season; last.auras = pick(['none', 'rb', 'si', 'si_rb']); }
      else { delete last.auras; last.season = pick(['none', 'valentines']); }
    } else {
      // click a starting golden Other cookie if any (we track remaining in generator)
      actions.push({ type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'other', order: 'oldest', _startingOnly: true });
    }
  }
  return actions;
}

let cases = 0, comparedSteps = 0, mismatches = 0;
const examples = [];
function note(kind, info) { mismatches++; if (examples.length < 30) examples.push({ kind, ...info }); }

for (let c = 0; c < 1500; c++) {
  const state = makeState();
  // Generate actions while tracking starting cookies for clicks.
  const actions = [];
  let remaining = state.startingN;
  const baseActions = genActions(state);
  for (const a of baseActions) {
    if (a.type === 'click-onscreen') {
      if (remaining > 0) { actions.push({ type: 'click-onscreen', cookieType: 'golden', outcomeFilter: 'other', order: 'oldest' }); remaining--; }
      else actions.push({ type: 'cast', spell: 'cbg' });
    } else actions.push(a);
  }
  // Initial aura/season are applied by prefix actions so both sides start at none.
  const prefix = [];
  if (state.season === 'valentines') prefix.push({ type: 'change-season', season: 'valentines' });
  if (state.aura !== 'none') prefix.push({ type: 'change-auras', auras: state.aura });
  const fullActions = [...prefix, ...actions];
  const simRoute = fullActions.map((a) => ({ ...a }));
  const o = runOracleRoute(state, fullActions);
  // Starting cookies: all golden 'other' (startingRemaining is tracked in oracle).
  const cfg = {
    seed: state.seed, startingCastCount: state.cast, towerLevel: state.level,
    metamax: state.metamax, initialTowerCount: state.towers,
    initialMagic: state.magic, expected: { cf: 0, bs: 0, ef: 0 }, diBuff: state.di,
    otherActiveBuffs: state.other, dragonflightActive: state.df,
    startingCookies: Array.from({ length: state.startingN }, () => ({ type: 'golden', outcome: 'other' })),
  };
  const r = simulateRoute(cfg, simRoute);
  cases++;
  if (r.steps.length !== o.snapshots.length) { note('step-count', { state, actions: fullActions }); continue; }
  for (let i = 0; i < r.steps.length; i++) {
    comparedSteps++;
    const st = r.steps[i];
    const sn = o.snapshots[i];
    const onscreenSim = r.finalState ? st.onscreenAfter : null;
    const label = { case: c, step: i + 1, action: fullActions[i], state };
    if (st.frameEnd !== sn.frame) note('frame', { ...label, game: sn.frame, sim: st.frameEnd });
    if (Math.abs(st.magicAfter - sn.magic) > 1e-9) note('magic', { ...label, game: sn.magic, sim: st.magicAfter });
    if (st.magicMAfter !== sn.magicM) note('magicM', { ...label, game: sn.magicM, sim: st.magicMAfter });
    if (st.towersAfter !== sn.towers) note('towers', { ...label, game: sn.towers, sim: st.towersAfter });
    if (st.castCountAfter !== sn.cast) note('castCount', { ...label, game: sn.cast, sim: st.castCountAfter });
    if (st.pendingAfter !== sn.pending) note('pending', { ...label, game: sn.pending, sim: st.pendingAfter });
    if (st.onscreenAfter !== sn.onscreen.length) note('onscreen-count', { ...label, game: sn.onscreen.length, sim: st.onscreenAfter });
    // Compare final onscreen sequence exactly at the last step (and counts earlier).
    if (i === r.steps.length - 1) {
      const simSeq = r.finalState.onscreen.map((x) => [x.source, x.outcome, x.type]);
      if (JSON.stringify(simSeq) !== JSON.stringify(sn.onscreen)) note('onscreen-seq', { ...label, game: sn.onscreen, sim: simSeq });
      if (sn.hasAnyBuff !== (r.finalState.activeBuffs.length > 0)) note('hasAnyBuff', { ...label, game: sn.hasAnyBuff, sim: r.finalState.activeBuffs });
      if (sn.adept !== r.finalState.activeBuffs.includes('Magic adept')) note('adept', { ...label, game: sn.adept, sim: r.finalState.activeBuffs });
      if (sn.inept !== r.finalState.activeBuffs.includes('Magic inept')) note('inept', { ...label, game: sn.inept, sim: r.finalState.activeBuffs });
      if (sn.df !== r.finalState.activeBuffs.includes('Dragonflight')) note('df', { ...label, game: sn.df, sim: r.finalState.activeBuffs });
    }
  }
}
console.log(`Timing diff: routes ${cases}, steps compared ${comparedSteps}, mismatches ${mismatches}`);
console.log(JSON.stringify(examples.slice(0, 10), null, 2));
