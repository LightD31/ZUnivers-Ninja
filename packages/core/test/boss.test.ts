import { describe, expect, it } from 'vitest';
import {
  applyAction,
  bossCredits,
  createPlan,
  initialState,
  normalizeBoss,
  type Achievement,
  type BossSpawn,
} from '../src';
import { makeCatalog, makeContext, makeItem, makePlayer, TEST_NOW } from './factory';

// La carte que donne le boss à sa chute vaut celle d'une ★★★★ classique.
const cardItem = makeItem(4001);
const catalog = () => makeCatalog([cardItem], { boss });

const boss: BossSpawn = {
  id: 'spawn',
  name: 'Hades',
  begin: '2026-10-09T21:00:00',
  end: '2026-10-16T23:59:59',
  multiplier: 1.5,
};

const achievement = (description: string, current: number, max: number, score: number) =>
  ({
    id: description,
    name: description,
    description,
    score,
    rewardLoreDust: 0,
    current,
    max,
  }) satisfies Achievement;

describe('coups au boss', () => {
  it('crédite un coup par jour à partir de 21 h, cumulable', () => {
    const at = (iso: string) => bossCredits(boss, new Date(iso));
    // Heure française (UTC+2 en octobre) : le boss apparaît le 9 à 21 h.
    expect(at('2026-10-09T18:00:00Z')).toBe(0);
    expect(at('2026-10-09T19:00:00Z')).toBe(1);
    expect(at('2026-10-11T12:00:00Z')).toBe(2);
    expect(at('2026-10-11T19:30:00Z')).toBe(3);
    // Après la semaine : sept jours de coups au plus (du 9 au 16).
    expect(at('2026-10-20T12:00:00Z')).toBe(8);
  });

  it('ne garde que le boss encore actif et vivant', () => {
    const spawn = (id: string, isActive: boolean, isDead: boolean) => ({
      id,
      beginDate: '2026-10-09T21:00:00',
      endDate: '2026-10-16T23:59:59',
      isActive,
      isDead,
      multiplier: 1,
      boss: { name: id },
    });
    expect(normalizeBoss(undefined)).toBeNull();
    expect(normalizeBoss([spawn('mort', false, true)])).toBeNull();
    expect(normalizeBoss([spawn('ancien', false, true), spawn('actuel', true, false)])?.name).toBe(
      'actuel',
    );
  });

  const player = (hits: number, achievements: Achievement[]) =>
    makePlayer({
      balances: { balance: 0, loreDust: 1000, loreFragment: 0, upgradeDust: 0 },
      boss: { hits: { spawn: hits }, criticalChance: 0.1 },
      achievements,
    });
  const achievements = [
    achievement('Se battre contre un boss', 0, 1, 20),
    achievement('Avoir participé à la chute de Hades', 0, 1, 100),
    achievement("Avoir participé à la chute de Xal'atath", 0, 1, 100),
    achievement('Infliger 1000 de dégâts cumulés aux boss', 0, 1000, 50),
  ];

  it('vise les succès du boss en cours et fait avancer les dégâts', () => {
    const ctx = makeContext(catalog(), player(0, achievements));
    expect(ctx.achievements.map((a) => a.counter)).toEqual(['bossFight', 'bossFall', 'bossDamage']);
    const state = initialState(ctx);
    // Le 11 à 14 h : deux coups crédités (les 9 et 10), aucun porté.
    expect(state.bossAttacksLeft).toBe(2);
    const applied = applyAction(ctx, state, { kind: 'boss' })!;
    expect(applied.balanceDelta.loreDust).toBe(-100);
    // 50 de dégâts × 1,5 de multiplicateur × 1,1 de critiques.
    expect(applied.state.bossDamage).toBeCloseTo(82.5);
    // La carte du boss arrive une fois, avec le succès de sa chute.
    expect(applied.state.ev).toBe(cardItem.scores[0]);
    expect(applied.state.expectedNewCards).toBe(1);
    expect(applied.state.achievements[0]).toBe(1);
    expect(applied.state.achievements[1]).toBe(1);
    expect(applied.state.achievements[2]).toBeCloseTo(82.5);
    expect(applied.state.achievementPoints).toBe(120);
    expect(applied.state.bossAttacksLeft).toBe(1);
    const again = applyAction(ctx, applied.state, { kind: 'boss' })!;
    expect(again.state.ev).toBe(cardItem.scores[0]);
    expect(again.state.expectedNewCards).toBe(1);
  });

  it('ne frappe pas sans coup restant, sans poudre ni sans boss', () => {
    const noneLeft = makeContext(catalog(), player(2, achievements));
    expect(applyAction(noneLeft, initialState(noneLeft), { kind: 'boss' })).toBeNull();
    const noBoss = makeContext(makeCatalog([]), player(0, achievements));
    expect(noBoss.achievements).toEqual([]);
    expect(applyAction(noBoss, initialState(noBoss), { kind: 'boss' })).toBeNull();
    const poor = makeContext(
      catalog(),
      makePlayer({
        balances: { balance: 0, loreDust: 99, loreFragment: 0, upgradeDust: 0 },
        achievements,
      }),
    );
    expect(applyAction(poor, initialState(poor), { kind: 'boss' })).toBeNull();
  });

  it('propose /taper quand les succès valent la poudre, pas sans eux', () => {
    const plan = (list: Achievement[]) =>
      createPlan({
        catalog: catalog(),
        player: player(0, list),
        options: { weights: { loreDust: 0.05 } },
        now: TEST_NOW,
      });
    // 20 + 100 points pour 100 de poudre à 0,05 le point de poudre : un coup suffit.
    const withGoals = plan(achievements);
    expect(withGoals.commands).toEqual(['/taper']);
    expect(withGoals.gain.achievements).toBe(120);
    expect(withGoals.gain.expected).toBe(cardItem.scores[0]);
    expect(plan([]).commands).toEqual([]);
    // 1 000 de dégâts : ~12 coups pour 50 points, bien plus que la poudre ne vaut : pas visé.
    expect(plan([achievements[3]!]).commands).toEqual([]);
  });

  it('respecte le refus des coups au boss', () => {
    const plan = createPlan({
      catalog: catalog(),
      player: player(0, achievements),
      options: { weights: { loreDust: 0.05 }, allow: { boss: false } },
      now: TEST_NOW,
    });
    expect(plan.commands).toEqual([]);
  });
});
