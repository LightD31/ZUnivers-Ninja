import { describe, expect, it } from 'vitest';
import { KNOWN_HOT_WEEKS, hotWeekOf, knownHotWeeks, mergeHotWeeks, type GameEvent } from '../src';

const event = (overrides: Partial<GameEvent> = {}): GameEvent => ({
  id: 'e',
  name: 'boat',
  packId: 'pack-boat',
  packSlug: 'boat',
  packName: 'BOAT',
  balanceCost: 2500,
  loreDustCost: 0,
  oneTime: false,
  active: true,
  invokeCount: 10,
  begin: '2027-01-15T00:00:00',
  end: '2027-01-21T23:59:59',
  itemIds: [],
  ...overrides,
});

describe('semaines chaudes notées', () => {
  it('reconnaît une semaine chaude : un 15, dans un pack d’évènement', () => {
    expect(hotWeekOf(event())).toEqual({
      begin: '2027-01-15',
      end: '2027-01-21',
      packName: 'BOAT',
      packIds: ['pack-boat'],
    });
    expect(hotWeekOf(event({ packIds: ['a', 'b'] }))?.packIds).toEqual(['a', 'b']);
    // L'invocation de la semaine (Classique, du mardi au lundi) n'en est pas une.
    expect(hotWeekOf(event({ packSlug: 'classique', packName: 'Classique' }))).toBeNull();
    expect(hotWeekOf(event({ begin: '2026-12-08T00:00:00' }))).toBeNull();
    expect(hotWeekOf(event({ packName: null, packId: null }))).toBeNull();
  });

  it('fusionne par début, la dernière liste l’emportant, dans l’ordre', () => {
    const a = { begin: '2027-02-15', end: '2027-02-21', packName: 'ZLAN', packIds: [] };
    const b = { begin: '2027-01-15', end: '2027-01-21', packName: 'RPZ', packIds: [] };
    const c = { ...a, packName: 'TMCUP' };
    expect(mergeHotWeeks([a, b], [c]).map((l) => l.packName)).toEqual(['RPZ', 'TMCUP']);
    expect(mergeHotWeeks(undefined, [])).toEqual([]);
  });

  it('ajoute aux semaines déjà connues celles notées et l’évènement en cours', () => {
    const noted = { begin: '2027-01-15', end: '2027-01-21', packName: 'RPZ', packIds: [] };
    const known = knownHotWeeks({
      hotWeeks: [noted],
      events: [event({ begin: '2027-02-15T00:00:00', end: '2027-02-21T23:59:59' })],
    });
    expect(known.map((l) => l.packName)).toEqual(['ZEvent', 'BOAT', 'RPZ', 'BOAT']);
    expect(known.slice(0, KNOWN_HOT_WEEKS.length)).toEqual([...KNOWN_HOT_WEEKS]);
    // Un évènement inactif n'est pas noté.
    expect(knownHotWeeks({ events: [event({ active: false })] })).toHaveLength(2);
  });
});
