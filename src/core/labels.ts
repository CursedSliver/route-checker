import {
  AURA_OPTIONS,
  OUTCOME_LABELS,
  SEASON_OPTIONS,
  SPELLS,
  STARTING_COOKIE_LABELS,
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
  return `${orderWord} ${typeWord} ${outcomeWord}`;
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
      return `Click onscreen ${clickFilterLabel(action.cookieType, action.outcomeFilter, action.order)}`;
    case 'change-towers':
      return Number.isFinite(action.amount)
        ? `Change tower count to ${action.amount}`
        : 'Change tower count (enter an amount)';
    case 'change-season':
      return `Change season to ${seasonLabel(action.season)}`;
    case 'change-auras':
      return `Change dragon auras to ${auraLabel(action.auras)}`;
    default:
      return 'Unknown action';
  }
}

export function formatUsefulCounts(counts: UsefulCounts): string {
  const parts: string[] = [];
  if (counts.cf) parts.push(`${counts.cf} CF`);
  if (counts.bs) parts.push(`${counts.bs} BS`);
  if (counts.ef) parts.push(`${counts.ef} EF`);
  return parts.length ? parts.join(', ') : 'none';
}

export function totalUseful(counts: UsefulCounts): number {
  return counts.cf + counts.bs + counts.ef;
}

export function spellName(spell: SpellId): string {
  return SPELLS[spell].name;
}

export function spellAbbr(spell: SpellId): string {
  return SPELLS[spell].abbr;
}
