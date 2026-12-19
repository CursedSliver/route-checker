/**
 * Deterministic Grimoire formulas, ported line-for-line from the v2.058 game
 * source. All arithmetic mirrors the game's JavaScript expression order so that
 * `Math.floor` boundaries match.
 *
 * References:
 *   - minigameGrimoire.js:263-287  computeMagicM
 *   - minigameGrimoire.js:289-297  getFailChance
 *   - minigameGrimoire.js:339-345  getSpellCost
 *   - minigameGrimoire.js:482-500  M.logic (magic refill / 5-frame update)
 *   - minigameGrimoire.js:37-77    FtHoF win/fail outcome selection
 *   - main.js:5543-5624            golden-cookie shimmer init (season / x / y)
 */

import {
  auraMultSI,
  type AuraConfig,
  type CookieOutcome,
  type Season,
  type SpellId,
  SPELLS,
  GFD_POOL_ORDER,
} from './constants.js';
import type { RandomFn } from './rng.js';

/**
 * Maximum magic:
 *
 *   floor(4 + towers^0.6 + ln((towers + (level - 1) * 10) / 15 + 1) * 15)
 *
 * `towers` and `level` are each clamped to at least 1 by the game
 * (`Math.max(M.parent.amount, 1)`, `Math.max(M.parent.level, 1)`). Note that
 * 0 towers therefore behaves like 1 tower for magic-max purposes.
 */
export function computeMagicM(towers: number, towerLevel: number): number {
  const t = Math.max(towers, 1);
  const l = Math.max(towerLevel, 1);
  return Math.floor(
    4 + Math.pow(t, 0.6) + Math.log((t + (l - 1) * 10) / 15 + 1) * 15,
  );
}

export interface TowerLookupOptions {
  /**
   * Inclusive upper bound for the tower count. When the request needs more
   * towers than this, the cap is returned instead (the "metamax" impossible
   * case for max-magic inputs).
   */
  cap?: number;
  /** Lowest tower count considered (defaults to 1). */
  min?: number;
}

export interface TowerLookupResult {
  towers: number;
  magicM: number;
  /** True when the exact requested max magic was achieved. */
  exact: boolean;
}

/**
 * Inverse of {@link computeMagicM}: the lowest whole tower count whose max
 * magic is at least `targetMagicM`.
 *
 * Max magic is a step function of the tower count, so a request can fall
 * between two achievable values or below the value for one tower. In those
 * cases this picks the lowest achievable max magic above the request (the
 * requirement's "fractional towers / towers < 1" impossible case). If the
 * tower count would exceed `cap`, `cap` is returned instead (the "metamax"
 * impossible case). `min` and `cap` are clamped to at least 1.
 */
export function towerCountForMagicM(
  targetMagicM: number,
  towerLevel: number,
  opts: TowerLookupOptions = {},
): TowerLookupResult {
  const min = Math.max(1, Math.floor(opts.min ?? 1));
  const cap =
    opts.cap !== undefined && Number.isFinite(opts.cap)
      ? Math.max(min, Math.floor(opts.cap))
      : undefined;

  if (!Number.isFinite(targetMagicM)) {
    return { towers: min, magicM: computeMagicM(min, towerLevel), exact: false };
  }

  // Below the smallest representable max magic: use the minimum tower count,
  // whose max magic is the lowest value above the request.
  if (targetMagicM <= computeMagicM(min, towerLevel)) {
    const magicM = computeMagicM(min, towerLevel);
    return { towers: min, magicM, exact: Math.abs(magicM - targetMagicM) < 1e-9 };
  }

  let low = min;
  let high = cap;
  if (high === undefined) {
    // Grow the upper bound until it covers the request.
    high = min;
    let guard = 0;
    while (computeMagicM(high, towerLevel) < targetMagicM && guard < 100000) {
      high = high === 1 ? 2 : Math.ceil(high * 1.5);
      guard += 1;
    }
  }

  if (computeMagicM(high, towerLevel) < targetMagicM) {
    // Requested max magic is above what the cap can reach.
    return { towers: high, magicM: computeMagicM(high, towerLevel), exact: false };
  }

  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (computeMagicM(mid, towerLevel) >= targetMagicM) high = mid;
    else low = mid + 1;
  }
  const magicM = computeMagicM(low, towerLevel);
  return {
    towers: low,
    magicM,
    exact: Math.abs(magicM - targetMagicM) < 1e-9,
  };
}

/**
 * Lowest tower count whose max magic is at least `currentMagic`. Used by the
 * change-towers action's "auto" mode, capped at the metamax.
 */
export function autoTowerCountForMagic(
  currentMagic: number,
  towerLevel: number,
  metamax: number,
): number {
  const cap = Number.isFinite(metamax) && metamax >= 1 ? Math.floor(metamax) : undefined;
  return towerCountForMagicM(currentMagic, towerLevel, { cap }).towers;
}

/**
 * Spell cost:
 *
 *   floor((costMin + costPercent * magicM) * (1 - 0.1 * auraMult(SI)))
 *
 * All nine spells have a costPercent, so the `if` in the game is always taken;
 * we still mirror it for exactness.
 */
export function getSpellCost(
  spell: SpellId,
  magicM: number,
  aura: AuraConfig,
): number {
  const def = SPELLS[spell];
  let out = def.costMin;
  if (def.costPercent) out += magicM * def.costPercent;
  out *= 1 - 0.1 * auraMultSI(aura);
  return Math.floor(out);
}

export interface FailChanceState {
  aura: AuraConfig;
  hasMagicAdept: boolean;
  hasMagicInept: boolean;
  /** Number of counted golden/wrath cookies currently onscreen. */
  onscreenCount: number;
}

/**
 * Backfire chance before any per-call overrides:
 *
 *   fc = 0.15
 *   if (Magic adept)  fc *= 0.1
 *   if (Magic inept)  fc *= 5
 *   fc *= 1 + 0.1 * auraMult(SI)
 *   if (spell is FtHoF) fc += 0.15 * onscreenCount   (spell.failFunc)
 *
 * Source order matters: DI modifies, then aura multiplies, then FtHoF adds
 * onscreen cookies. There is no cap.
 */
export function getFailChance(
  spell: SpellId,
  state: FailChanceState,
): number {
  let failChance = 0.15;
  if (state.hasMagicAdept) failChance *= 0.1;
  if (state.hasMagicInept) failChance *= 5;
  failChance *= 1 + 0.1 * auraMultSI(state.aura);
  if (spell === 'fthof') failChance += 0.15 * state.onscreenCount;
  return failChance;
}

/**
 * One frame of magic regeneration (M.logic):
 *
 *   magicPS = max(0.002, sqrt(magic / max(magicM, 100))) * 0.002
 *   magic   = min(magic + magicPS, magicM)
 *
 * The game calls `Math.pow(..., 0.5)`; we use the same call for exactness.
 */
export function refillMagicFrame(magic: number, magicM: number): number {
  const magicPS =
    Math.max(0.002, Math.pow(magic / Math.max(magicM, 100), 0.5)) * 0.002;
  return Math.min(magic + magicPS, magicM);
}

/**
 * A spell backfires iff `Math.random()` is NOT below `1 - failChance`:
 * the game does `if (!spell.fail || Math.random() < (1 - failChance)) win()`.
 */
export function doesBackfire(roll: number, failChance: number): boolean {
  return !(roll < 1 - failChance);
}

export interface FtHoFOutcome {
  outcome: CookieOutcome;
  wrath: boolean;
}

/**
 * Consumes exactly the same sequence of RNG draws as a Force the Hand of Fate
 * cast in the game, after the initial success/backfire roll has already been
 * made and consumed from `rng`.
 *
 * What gets drawn:
 *
 *   new Game.shimmer('golden', ...) -> initFunc:
 *     - one texture draw ONLY in valentines (also easter/halloween/fools, not
 *       supported here), before x/y
 *     - x position draw
 *     - y position draw
 *   then the choices list is built. `BuildingsOwned >= 10` is assumed (so the
 *   building-special roll is always consumed).
 *
 * Success:
 *   choices = [frenzy, lucky]
 *   if (!Dragonflight) choices.push(click frenzy)
 *   if (rng() < 0.1)  choices.push(cookie storm, cookie storm, blab)
 *   if (rng() < 0.25) choices.push(building special)      // BuildingsOwned>=10
 *   if (rng() < 0.15) choices = [cookie storm drop]
 *   if (rng() < 0.0001) choices.push(free sugar lump)
 *   choice = choices[floor(rng() * choices.length)]
 *   if (choice === cookie storm drop) rng()               // sizeMult
 *
 * Failure (backfire):
 *   choices = [clot, ruin]
 *   if (rng() < 0.1)    choices.push(cursed finger, blood frenzy)
 *   if (rng() < 0.003)  choices.push(free sugar lump)
 *   if (rng() < 0.1)    choices = [blab]
 *   choice = choices[floor(rng() * choices.length)]
 *
 * The function returns the internal outcome id; `blood frenzy` is the game's
 * internal id for Elder Frenzy, `lucky` stands for 'multiply cookies', and
 * `ruin` stands for 'ruin cookies'.
 */
export function drawFtHoFOutcome(
  rng: RandomFn,
  success: boolean,
  season: Season,
  dragonflightActive: boolean,
): FtHoFOutcome {
  // new Game.shimmer('golden', {noWrath:true} | {wrath:true}) -> initFunc
  if (season === 'valentines') rng(); // picX texture roll
  rng(); // x
  rng(); // y

  if (success) {
    const choices: CookieOutcome[] = ['frenzy', 'lucky'];
    if (!dragonflightActive) choices.push('click frenzy');
    if (rng() < 0.1) choices.push('cookie storm', 'cookie storm', 'blab');
    if (rng() < 0.25) choices.push('building special');
    if (rng() < 0.15) {
      choices.length = 0;
      choices.push('cookie storm drop');
    }
    if (rng() < 0.0001) choices.push('free sugar lump');

    const choice = choices[Math.floor(rng() * choices.length)]!;
    if (choice === 'cookie storm drop') rng(); // newShimmer.sizeMult
    return { outcome: choice, wrath: false };
  }

  const choices: CookieOutcome[] = ['clot', 'ruin'];
  if (rng() < 0.1) choices.push('cursed finger', 'blood frenzy');
  if (rng() < 0.003) choices.push('free sugar lump');
  if (rng() < 0.1) {
    choices.length = 0;
    choices.push('blab');
  }
  const choice = choices[Math.floor(rng() * choices.length)]!;
  return { outcome: choice, wrath: true };
}

export interface GfdPoolInput {
  magic: number;
  magicM: number;
  aura: AuraConfig;
}

/**
 * GFD's eligible spell pool at cast time, in M.spells iteration order
 * (excluding GFD):
 *
 *   pool = spells s where (magic - selfCost) >= getSpellCost(s) * 0.5
 *
 * where selfCost is GFD's own cost at the current magicM / aura.
 */
export function gfdEligiblePool(input: GfdPoolInput): SpellId[] {
  const selfCost = getSpellCost('gfd', input.magicM, input.aura);
  return GFD_POOL_ORDER.filter(
    (spell) =>
      input.magic - selfCost >= getSpellCost(spell, input.magicM, input.aura) * 0.5,
  );
}

/** GFD's own cast cost at the current magicM / aura. */
export function gfdSelfCost(magicM: number, aura: AuraConfig): number {
  return getSpellCost('gfd', magicM, aura);
}

/**
 * The cost locked in for a spell chosen by GFD: half of its full cost at
 * cast-time magicM / aura, not floored (e.g. 17 * 0.5 = 8.5).
 */
export function gfdInnerCost(
  spell: SpellId,
  magicM: number,
  aura: AuraConfig,
): number {
  return getSpellCost(spell, magicM, aura) * 0.5;
}

/**
 * Roll used by GFD's chosen spell: the spell's normal fail chance, floored at
 * 50% by `failChanceMax: 0.5` (i.e. backfire chance is at least 50%; high
 * onscreen counts or Magic inept can push it higher for FtHoF).
 */
export function gfdInnerFailChance(
  spell: SpellId,
  state: FailChanceState,
): number {
  return Math.max(getFailChance(spell, state), 0.5);
}
