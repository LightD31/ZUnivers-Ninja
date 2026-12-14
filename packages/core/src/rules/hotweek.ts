import { HOT_WEEK_FIRST_DAY } from './constants';
import type { Catalog, GameEvent, HotWeekLog } from '../model/types';

/**
 * Semaines chaudes déjà vues avant que le serveur ne les note : novembre 2026 (ZEvent, annoncée
 * par ZUnivers) et décembre 2026 (BOAT, lue dans l'API le 15/12). La rotation compte autant de
 * packs que de groupes d'évènements : chacun revient sept mois plus tard.
 */
export const KNOWN_HOT_WEEKS: readonly HotWeekLog[] = [
  { begin: '2026-11-15', end: '2026-11-21', packName: 'ZEvent', packIds: [] },
  { begin: '2026-12-15', end: '2026-12-21', packName: 'BOAT', packIds: [] },
];

/**
 * La semaine chaude qu'est cet évènement, ou `null` : elle commence un 15 et tire dans un pack
 * d'évènement (le Classique est l'invocation de la semaine).
 */
export function hotWeekOf(event: GameEvent): HotWeekLog | null {
  if (!event.packName || event.packSlug === 'classique') return null;
  if (event.begin.length < 10 || Number(event.begin.slice(8, 10)) !== HOT_WEEK_FIRST_DAY)
    return null;
  return {
    begin: event.begin.slice(0, 10),
    end: event.end.slice(0, 10),
    packName: event.packName,
    packIds: event.packIds ?? (event.packId ? [event.packId] : []),
  };
}

/** Fusionne des listes de semaines chaudes : une par début, la dernière liste l'emporte, triées. */
export function mergeHotWeeks(...lists: (readonly HotWeekLog[] | undefined)[]): HotWeekLog[] {
  const byBegin = new Map<string, HotWeekLog>();
  for (const list of lists) for (const log of list ?? []) byBegin.set(log.begin, log);
  return [...byBegin.values()].sort((a, b) => (a.begin < b.begin ? -1 : a.begin > b.begin ? 1 : 0));
}

/** Semaines chaudes connues d'un catalogue : celles du joueur, notées, et l'évènement en cours. */
export function knownHotWeeks(catalog: Pick<Catalog, 'hotWeeks' | 'events'>): HotWeekLog[] {
  const current = catalog.events
    .filter((e) => e.active)
    .map(hotWeekOf)
    .filter((log): log is HotWeekLog => log !== null);
  return mergeHotWeeks(KNOWN_HOT_WEEKS, catalog.hotWeeks, current);
}
