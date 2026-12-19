import {
  AURA_OPTIONS,
  OUTCOME_LABELS,
  OUTCOME_SHORT,
  SEASON_OPTIONS,
  SPELLS,
  STARTING_COOKIE_LABELS,
  formatMagic,
  type AuraConfig,
  type CookieOutcome,
  type CookieType,
  type Season,
  type SpellId,
  type StartingOutcome,
} from './constants.js';
import type {
  ClickOrder,
  ClickOutcomeFilter,
  RouteAction,
  StartingCookieInput,
  UsefulCounts,
} from './types.js';

export const USEFUL_BUFF_NAMES: Readonly<Record<'cf' | 'bs' | 'ef', string>> = {
  cf: 'Click Frenzy (CF)',
  bs: 'Building Special (BS)',
  ef: 'Elder Frenzy (EF)',
};

export const USEFUL_SHORT: Readonly<Record<'cf' | 'bs' | 'ef', string>> = {
  cf: 'CF',
  bs: 'BS',
  ef: 'EF',
};

export function auraLabel(aura: AuraConfig): string {
  return AURA_OPTIONS.find((o) => o.value === aura)?.label ?? aura;
}

export function seasonLabel(season: Season): string {
  return SEASON_OPTIONS.find((o) => o.value === season)?.label ?? season;
}

export function outcomeLabel(outcome: CookieOutcome): string {
  return OUTCOME_LABELS[outcome];
}

/** Compact outcome shorthand (F, L, CF, BS, EF, CS, CSD, SWEET, CUF, ...). */
export function outcomeShort(outcome: CookieOutcome): string {
  return OUTCOME_SHORT[outcome] ?? String(outcome);
}

/** Standard state form: "<magic> / <max magic>". */
export function formatStandardForm(magic: number, magicM: number): string {
  return `${formatMagic(magic)} / ${formatMagic(magicM)}`;
}

export function startingOutcomeLabel(outcome: StartingOutcome): string {
  return STARTING_COOKIE_LABELS[outcome];
}

export function startingCookieLabel(
  cookie: StartingCookieInput,
  index?: number,
): string {
  const prefix = index !== undefined ? `Starting ${cookie.type} cookie #${index + 1}` : `Starting ${cookie.type} cookie`;
  return `${prefix} — ${startingOutcomeLabel(cookie.outcome)}`;
}

/** A cookie spawned by a route event, used for labels in events/selectors. */
export function spawnedCookieLabel(
  type: CookieType,
  outcome: CookieOutcome,
  source: 'fthof' | 'gfd-fthof',
): string {
  const how = source === 'gfd-fthof' ? 'GFD FtHoF' : 'FtHoF';
  return `${how} ${type} cookie — ${outcomeLabel(outcome)}`;
}

export function clickFilterLabel(
  cookieType: 'any' | CookieType,
  outcomeFilter: ClickOutcomeFilter,
  order: ClickOrder,
  spawnedOnly = false,
): string {
  const orderWord = order === 'oldest' ? 'oldest' : 'newest';
  const typeWord =
    cookieType === 'any'
      ? 'golden/wrath cookie'
      : cookieType === 'golden'
        ? 'golden cookie'
        : cookieType === 'wrath'
          ? 'wrath cookie'
          : 'cookie';
  const outcomeWord =
    outcomeFilter === 'any'
      ? 'with any outcome'
      : outcomeFilter === 'other'
        ? 'with a non-useful outcome'
        : `with ${OUTCOME_LABELS[outcomeFilter] ?? String(outcomeFilter)} outcome`;
  const spawnedWord = spawnedOnly ? ' (spawned in this route only)' : '';
  return `${orderWord} ${typeWord} ${outcomeWord}${spawnedWord}`;
}

export function actionLabel(action: RouteAction): string {
  switch (action.type) {
    case 'cast': {
      const def = SPELLS[action.spell] as (typeof SPELLS)[SpellId] | undefined;
      return def ? `Cast ${def.name} (${def.abbr})` : `Cast spell (invalid: ${String(action.spell)})`;
    }
    case 'gfd-resolve':
      return 'GFD resolve (oldest unresolved GFD)';
    case 'gfd-skip':
      return 'GFD skip (clear all pending GFD resolves)';
    case 'refill-magic':
      return 'Refill magic (+100, sugar lump)';
    case 'click-onscreen':
      return `Click onscreen ${clickFilterLabel(
        action.cookieType ?? 'any',
        action.outcomeFilter,
        action.order ?? 'oldest',
        Boolean(action.spawnedOnly),
      )}`;
    case 'change-towers':
      if (action.auto) return 'Change tower count (auto)';
      return Number.isFinite(action.amount)
        ? `Change tower count to ${action.amount}`
        : 'Change tower count (enter an amount)';
    case 'wait':
      return `Wait ${Number.isFinite(action.frames) ? action.frames : '?'} frame${action.frames === 1 ? '' : 's'}`;
    case 'change-season':
      return `Change season to ${seasonLabel(action.season)}`;
    case 'change-auras':
      return `Change dragon auras to ${auraLabel(action.auras)}`;
    default:
      return 'Unknown action';
  }
}

/**
 * CF and EF do not stack with themselves, so they are reported as YES/NO
 * (present or absent). BS stacks and keeps its count.
 */
export function formatUsefulCounts(counts: UsefulCounts): string {
  return `CF ${counts.cf > 0 ? 'YES' : 'NO'}, BS ${counts.bs}, EF ${counts.ef > 0 ? 'YES' : 'NO'}`;
}

/** Total useful buffs using CF/EF presence and the BS stack count. */
export function totalUseful(counts: UsefulCounts): number {
  return (counts.cf > 0 ? 1 : 0) + counts.bs + (counts.ef > 0 ? 1 : 0);
}

/** Compare useful-buff expectations: CF/EF by presence, BS by exact count. */
export function usefulCountsMatch(expected: UsefulCounts, actual: UsefulCounts): boolean {
  return (
    (expected.cf > 0) === (actual.cf > 0) &&
    expected.bs === actual.bs &&
    (expected.ef > 0) === (actual.ef > 0)
  );
}

export function spellName(spell: SpellId): string {
  return SPELLS[spell].name;
}

export function spellAbbr(spell: SpellId): string {
  return SPELLS[spell].abbr;
}
