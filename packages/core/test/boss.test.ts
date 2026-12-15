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
import { makeCatalog, makeContext, makeItem, makePlayer, owned, TEST_NOW } from './factory';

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

  describe('collection ★★★★ et carte du boss', () => {
    const four = [makeItem(4001), makeItem(4002)];
    const description = 'Obtenir toutes les cartes ★★★★ classiques';
    // 2 cartes au catalogue et 4 hors catalogue (Hades, Lil Bark, Sarah Kerrigan, Xal'atath).
    const goal = (current: number) => achievement(description, current, 6, 600);
    const fall = (name: string) => achievement(`Avoir participé à la chute de ${name}`, 0, 1, 100);
    const make = (current: number, extra: Achievement[], spawn: BossSpawn = boss, dust = 2200) =>
      makeContext(
        makeCatalog(four, { boss: spawn }),
        makePlayer({
          balances: { balance: 0, loreDust: dust, loreFragment: 0, upgradeDust: 0 },
          inventory: Object.fromEntries([owned(four[0]!.id, 0, 1)]),
          achievements: [goal(current), ...extra],
        }),
      );

    it('vise la collection quand la carte du boss en cours est la dernière à manquer', () => {
      // 1 carte du catalogue + 3 cartes de boss déjà reçues : il manque Hades et 4002.
      const goals = make(4, [fall('Hades')]).achievements;
      expect(goals.map((g) => [g.name === description, g.bossCard, g.current, g.max])).toEqual([
        [true, true, 4, 6],
        [false, false, 0, 1],
      ]);
      // Deux cartes de boss manquent : un seul coup ne suffit pas.
      expect(make(3, [fall('Hades')]).achievements.map((g) => g.bossCard)).toEqual([false]);
      // Toutes les cartes de boss comptent, Lil Bark comme les autres.
      const bark = { ...boss, name: 'Lil Bark' };
      expect(make(4, [fall('Lil Bark')], bark).achievements.map((g) => g.bossCard)).toEqual([
        true,
        false,
      ]);
      // Le boss en cours n'est pas à recevoir : sa carte est déjà là.
      expect(make(4, []).achievements).toEqual([]);
      // Rien ne manque hors catalogue : la collection reste visée comme avant.
      expect(make(5, [fall('Hades')]).achievements.map((g) => g.bossCard)).toEqual([false, false]);
    });

    it('suit la collection quand plusieurs cartes de boss manquent, sans la promettre', () => {
      // 1 carte du catalogue + 2 cartes de boss reçues : il manque Hades (en cours) et Xal'atath.
      const missing = [fall('Hades'), fall("Xal'atath")];
      const ctx = make(3, missing);
      expect(ctx.achievements[0]).toMatchObject({
        bossCard: true,
        bossCardsMissing: 2,
        bossNames: ['Hades', "Xal'atath"],
        current: 3,
      });
      // Le nombre de cartes de boss qui manquent doit correspondre aux succès « chute » en attente.
      expect(make(3, [fall('Hades')]).achievements.map((g) => g.bossCard)).toEqual([false]);

      const plan = createPlan({
        catalog: makeCatalog(four, { boss }),
        player: makePlayer({
          balances: { balance: 0, loreDust: 2200, loreFragment: 0, upgradeDust: 0 },
          inventory: Object.fromEntries([owned(four[0]!.id, 0, 1)]),
          boss: { hits: {}, criticalChance: 0 },
          achievements: [goal(3), ...missing],
        }),
        options: { weights: { loreDust: 0.05 } },
        now: TEST_NOW,
      });
      expect(plan.commands).toContain('/taper');
      expect(plan.commands).not.toContain('/création carte:4002');
      expect(plan.achievements.find((a) => a.name === description)).toMatchObject({
        before: 3,
        after: 4,
        max: 6,
      });
      expect(plan.advice).toContain(
        `« ${description} » : encore 1 carte de boss à recevoir (Xal'atath), un boss par mois.`,
      );
    });

    it('termine la collection avec le coup au boss', () => {
      // La carte 4002 est déjà là : il ne manque que celle du boss.
      const ctx = makeContext(
        makeCatalog(four, { boss }),
        makePlayer({
          balances: { balance: 0, loreDust: 500, loreFragment: 0, upgradeDust: 0 },
          inventory: Object.fromEntries(four.map((i) => owned(i.id, 0, 1))),
          achievements: [goal(5), fall('Hades')],
        }),
      );
      const applied = applyAction(ctx, initialState(ctx), { kind: 'boss' })!;
      expect(applied.state.achievements).toEqual([6, 1]);
      expect(applied.state.achievementPoints).toBe(700);
    });

    it('forge la dernière carte du catalogue puis prend celle du boss', () => {
      const plan = (dust: number) =>
        createPlan({
          catalog: makeCatalog(four, { boss }),
          player: makePlayer({
            balances: { balance: 0, loreDust: dust, loreFragment: 0, upgradeDust: 0 },
            inventory: Object.fromEntries([owned(four[0]!.id, 0, 1)]),
            boss: { hits: {}, criticalChance: 0 },
            achievements: [goal(4), fall('Hades')],
          }),
          options: { weights: { loreDust: 0.05 } },
          now: TEST_NOW,
        });
      const full = plan(2200);
      expect(full.commands).toEqual(['/création carte:4002', '/taper']);
      expect(full.gain.achievements).toBe(700);
      // Sans la poudre du coup en plus de la carte, on n'en forge pas : le coup seul reste utile.
      expect(plan(2050).commands).toEqual(['/taper']);
    });
  });
});
