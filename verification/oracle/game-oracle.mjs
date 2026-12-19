// Independent oracle: loads the ACTUAL minigameGrimoire.js + embedded seedrandom
// from cookieclicker-src into a Node VM with minimal mocks, so casts run the real
// game code (M.castSpell, spell win/fail, GFD setTimeout callback, etc.).
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../', import.meta.url);
const mainSrc = fs.readFileSync(new URL('cookieclicker-src/main.js', root), 'utf8').split('\n');
const seedrandomLine = mainSrc[792]; // line 793
const grimoireSrc = fs.readFileSync(new URL('cookieclicker-src/minigameGrimoire.js', root), 'utf8').replace(/^\uFEFF/, '');

function makeElement(id) {
  return {
    id,
    innerHTML: '', className: '', style: {}, classList: { add(){}, remove(){} },
    setAttribute(){}, appendChild(){}, removeChild(){},
    getBounds(){ return { left: 0, right: 10, top: 0, bottom: 10 }; },
  };
}

export function createOracle() {
  const sandbox = {
    console,
    setTimeout(fn, ms) { sandbox.__timers.push({ fn, ms }); return sandbox.__timers.length; },
    clearTimeout(){},
    __timers: [],
    navigator: { plugins: [] },
    screen: {},
  };
  vm.createContext(sandbox);
  // Install the game's exact embedded seedrandom into the sandbox Math.
  vm.runInContext(seedrandomLine, sandbox);

  const buffs = {};
  const objects = {};
  const makeObj = (id, name) => ({
    id, name, amount: 400, level: 1,
    getPrice(){ return 1; }, buyFree(){}, sacrifice(){},
    minigame: null, minigameName: 'Grimoire', minigameLoaded: true,
  });
  const tower = makeObj(7, 'Wizard tower');
  tower.amount = 12; tower.level = 1;
  objects['Wizard tower'] = tower;
  objects['Cursor'] = makeObj(0, 'Cursor');
  objects['Grandma'] = makeObj(1, 'Grandma');
  const objectsById = [objects['Cursor'], objects['Grandma'], tower];

  const Game = {
    seed: 'abcde',
    Objects: objects,
    ObjectsById: objectsById,
    BuildingsOwned: 30,
    buffs,
    buffsL: makeElement('buffs'),
    buffsI: 0,
    cookies: 1e12, cookiesPs: 1e9, cookiesEarned: 1e12,
    cookiesPs: 1e9,
    fps: 30,
    season: '',
    resPath: 'img/',
    chimeType: 0, ascensionMode: 0,
    elderWrath: 0,
    bounds: { left: 0, top: 0, right: 1200, bottom: 800 },
    shimmerTypes: { golden: { n: 0, spawned: 0 } },
    shimmerCount: 0,
    lastShimmer: null,
    getDynamicTooltip(){ return ''; },
    getTooltip(){ return ''; },
    Win(){}, Popup(msg){ Game.__popups.push(String(msg)); }, Notify(){},
    __popups: [], __spawned: [],
    Earn(){}, Spend(){},
    gainLumps(){}, canLumps(){ return true; },
    SparkleAt(){}, playGoldenCookieChime(){},
    hasBuff(what){ return buffs[what] && buffs[what].time > 0 ? buffs[what] : 0; },
    gainBuff(type, time, arg1, arg2) {
      // Names used by relevant spells/outcomes (game internal names -> display names).
      const names = {
        'clot': 'Clot', 'frenzy': 'Frenzy', 'click frenzy': 'Click Frenzy',
        'building buff': 'Building Special', 'building debuff': 'Building Burden',
        'blood frenzy': 'Elder Frenzy', 'cursed finger': 'Cursed Finger',
        'cookie storm': 'Cookie Storm', 'magic adept': 'Magic adept',
        'magic inept': 'Magic inept', 'haggler luck': "Haggler's luck",
        'haggler misery': "Haggler's misery", 'pixie luck': 'Crafty pixies',
        'pixie misery': 'Nasty goblins',
      };
      const name = names[type] || type;
      buffs[name] = { name, time: Math.max(1, time), maxTime: Math.max(1, time) };
      return buffs[name];
    },
    killBuff(what) { if (buffs[what]) buffs[what].time = 0; },
    SpawnWrinkler(){ return false; }, // Grandmapocalypse off
    PopRandomWrinkler(){ return false; },
    hasGod(){ return 0; },
    // auraMult for Supreme Intellect only (the one the grimoire reads).
    __auraMultSI: 0,
    auraMult(what) {
      if (what === 'Supreme Intellect') return Game.__auraMultSI;
      return 0;
    },
  };

  // Golden shimmer constructor mocking main.js initFunc for the FtHoF paths.
  // Defined INSIDE the sandbox realm so its Math.random calls use the game's
  // seeded generator, exactly like main.js does.
  const shimmerDef = `
  Game.shimmer = function (type, forceObj, noCount) {
    this.type = type;
    this.forceObj = forceObj || 0;
    this.force = '';
    this.noCount = noCount;
    if (this.forceObj && this.forceObj.type) this.force = this.forceObj.type;
    if (!this.noCount) { Game.shimmerTypes[this.type].n++; }
    // main.js 5553-5562 wrath determination (RNG draws only when not forced)
    let wrath = 0;
    const force = this.forceObj;
    if ((!force || !force.noWrath) &&
        ((force && force.wrath) ||
         (Game.elderWrath == 1 && Math.random() < 1/3) ||
         (Game.elderWrath == 2 && Math.random() < 2/3) ||
         (Game.elderWrath == 3) ||
         (Game.hasGod && Game.hasGod('scorn')))) {
      wrath = 1;
    }
    this.wrath = wrath;
    // main.js 5564-5593 season texture roll
    if (Game.season == 'valentines') {
      this.picX = Math.floor(Math.random() * 8);
    } else if (Game.season == 'fools') {
      this.picX = Math.floor(Math.random() * 4);
    } else if (Game.season == 'easter') {
      this.picX = Math.floor(Math.random() * 4);
    } else if (Game.season == 'halloween') {
      this.picX = Math.floor(Math.random() * 4);
    }
    // main.js 5595-5596 x/y
    this.x = Math.floor(Math.random() * Math.max(0, (Game.bounds.right - 300) - Game.bounds.left - 128) + Game.bounds.left + 64) - 64;
    this.y = Math.floor(Math.random() * Math.max(0, Game.bounds.bottom - Game.bounds.top - 128) + Game.bounds.top + 64) - 64;
    this.sizeMult = 1;
    Game.shimmerCount++;
    Game.lastShimmer = this;
    Game.__spawned.push(this);
    return this;
  };
  function choose(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  `;

  const l = (id) => { if (!sandbox.__els[id]) sandbox.__els[id] = makeElement(id); return sandbox.__els[id]; };
  sandbox.__els = {};
  sandbox.l = l;
  sandbox.loc = (str, args) => {
    if (args === undefined) return String(str).replace(/%1/g, '1');
    const arr = Array.isArray(args) ? args : [args];
    let i = 0;
    return String(str).replace(/%(\d+)/g, (m, n) => (arr[n - 1] !== undefined ? String(arr[n - 1]) : m));
  };
  sandbox.EN = true;
  sandbox.Beautify = (x) => String(x);
  sandbox.LBeautify = (x) => String(x);
  sandbox.AddEvent = () => {};
  sandbox.PlaySound = () => {};
  sandbox.Game = Game;
  vm.runInContext(shimmerDef, sandbox);
  sandbox.setTimeout = (fn, ms) => { sandbox.__timers.push({ fn, ms }); return sandbox.__timers.length; };

  vm.runInContext(grimoireSrc, sandbox);
  const M = tower.minigame;
  M.launch();

  // Record the draws of each seeded cast by wrapping Math.seedrandom. The game
  // calls Math.seedrandom(Game.seed + '/' + M.spellsCastTotal) before a cast and
  // Math.seedrandom() (no args) after it.
  const ctxMath = vm.runInContext('Math', sandbox);
  const origSeedrandom = ctxMath.seedrandom;
  sandbox.__nativeRandom = ctxMath.random;
  ctxMath.seedrandom = function (...args) {
    const out = origSeedrandom.apply(ctxMath, args);
    if (args.length > 0 && typeof args[0] === 'string') {
      const gen = ctxMath.random;
      sandbox.__draws = [];
      ctxMath.random = function () { const v = gen(); sandbox.__draws.push(v); return v; };
    }
    return out;
  };

  return { sandbox, Game, M, tower, l };
}
