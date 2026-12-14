import { describe, expect, it } from 'vitest';
import {
  buildContext,
  createPlan,
  curveValue,
  reserveLabel,
  resolveOptions,
  withHorizon,
  type Item,
  type Season,
  type TowerInfo,
} from '../src';
import { holdCurve } from '../src/engine/hold';
import { makeCatalog, makeContext, makeItem, makePlayer, owned, TEST_NOW } from './factory';
import { fixtureCatalog, fixturePlayer, NOW } from './helpers';

const TOWERS: TowerInfo[] = [
  { name: 'Manoir', group: 'Classique', packId: 'pack-classic' },
  { name: 'TMCUP', group: 'Autres', packId: 'pack-tmcup' },
  { name: 'ZLAN', group: 'ZLAN', packId: 'pack-zlan' },
  { name: 'ZEvent', group: 'ZEvent', packId: 'pack-zevent' },
];

/** Saison en cours le jour de TEST_NOW (11/10, 14 h) : du 05/10 au 19/10. */
const season = (group: string, overrides: Partial<Season> = {}): Season => {
  const tower = TOWERS.find((t) => t.group === group)!;
  return {
    id: 's',
    index: 118,
    begin: '2026-10-05',
    end: '2026-10-19',
    towerName: tower.name,
    group,
    packId: tower.packId,
    floors: [],
    ...overrides,
  };
};

/** Carte d'un pack d'évènement : forgeable seulement pendant le Vortex de son groupe. */
const eventItem = (identifier: number, packId: string, overrides: Partial<Item> = {}) =>
  makeItem(identifier, {
    packId,
    packSlug: packId,
    packName: packId,
    isClassic: false,
    ...overrides,
  });

const plain = { goldable: false, upgradable: false, recyclable: false } as const;
const cristaux = (loreFragment: number) => ({
  balance: 0,
  loreDust: 0,
  loreFragment,
  upgradeDust: 0,
});

describe('semaines chaudes', () => {
  const pack = (name: string, year: number | null, base: number) =>
    Array.from({ length: 12 }, (_, i) =>
      eventItem(base + i, `pack-${name}-${year}`, {
        packName: name,
        packYear: year,
        rarity: 1 + (i % 4),
      }),
    );
  // Rotation de trois packs : ZEvent (2025 et l'année en cours), BOAT (sans année), ZLAN.
  const items = [
    ...pack('ZEvent', 2025, 2000),
    ...pack('ZEvent', 2026, 2100),
    ...pack('BOAT', null, 2200),
    ...pack('ZLAN', 2025, 2300),
    ...Array.from({ length: 20 }, (_, i) => makeItem(1001 + i)),
  ];
  const rich = { balance: 20000, loreDust: 0, loreFragment: 0, upgradeDust: 0 };
  const horizon = (balances = rich) =>
    withHorizon(
      makeContext(
        makeCatalog(items, { season: season('Classique'), towers: TOWERS }),
        makePlayer({ balances }),
        { horizon: true },
      ),
    ).horizon!;

  it('anticipe chaque pack de la rotation, et garde de la ZUMonnaie pour eux', () => {
    const h = horizon();
    const hot = h.sources.filter((s) => s.kind === 'hotweek');
    expect(hot.map((s) => s.label).sort()).toEqual(['BOAT', 'ZEvent', 'ZLAN']);
    expect(reserveLabel(hot[0]!)).toMatch(/^Semaine chaude « /);
    expect(h.curves.balance?.steps.length).toBeGreaterThan(0);
    // 10 cartes pour 2 500 : la monnaie gardée a plus de valeur qu'une monnaie sans semaine chaude.
    expect(curveValue(h.curves.balance!, 2500)).toBeGreaterThan(0);
  });

  it('simule les packs passés seulement, sans l’année de la semaine', () => {
    const zevent = horizon().sources.find((s) => s.label === 'ZEvent')!;
    expect(zevent.actions[0]).toMatchObject({ kind: 'invoke', booster: 'event:prévision:ZEvent' });
    // Rotation de trois packs : semaine attendue le 15/11/2026, ZEvent 2026 en est exclu.
    expect(zevent.begin).toBe('2026-11-15');
  });

  it('compte les /journa et /bonus d’ici la semaine : un portefeuille vide en simule aussi', () => {
    const empty = horizon({ ...rich, balance: 0 }).sources.filter((s) => s.kind === 'hotweek');
    expect(empty.length).toBeGreaterThan(0);
    // Le revenu certain d'ici la première semaine couvre déjà des dépenses à venir.
    expect(horizon({ ...rich, balance: 0 }).curves.balance?.offset).toBeGreaterThan(0);
  });

  it('déduit la rotation des semaines chaudes déjà vues', () => {
    // 15/12/2026 : BOAT est en cours (décembre) et ZEvent était en novembre. Avec trois packs, ZEvent
    // revient dans deux mois, BOAT dans trois, et ZLAN, jamais vu, prend le mois restant.
    const ctx = withHorizon(
      buildContext(
        makeCatalog(items, { season: null }),
        makePlayer({ balances: rich }),
        new Date('2026-12-15T12:00:00Z'),
        resolveOptions({ horizon: true }),
      ),
    );
    const begin = (label: string) => ctx.horizon!.sources.find((s) => s.label === label)?.begin;
    expect(begin('ZLAN')).toBe('2027-01-15');
    expect(begin('ZEvent')).toBe('2027-02-15');
    expect(begin('BOAT')).toBe('2027-03-15');
    // Un pack dont la place est connue pèse plus qu'un pack à un mois inconnu : sa dépense n'est
    // pas diluée sur les autres mois.
    expect(ctx.horizon!.sources.filter((s) => s.kind === 'hotweek')).toHaveLength(3);
  });

  it('ne simule rien sans invocation', () => {
    const ctx = makeContext(
      makeCatalog(items, { season: season('Classique'), towers: TOWERS }),
      makePlayer({ balances: rich }),
      { horizon: true, allow: { invoke: false } },
    );
    expect(withHorizon(ctx).horizon!.sources.some((s) => s.kind === 'hotweek')).toBe(false);
  });
});

describe('courbe de valeur de garde', () => {
  it('est concave, et le revenu à venir couvre les premières dépenses', () => {
    const curve = holdCurve(
      [
        { amount: 100, value: 0.1, source: 0 },
        { amount: 100, value: 0.3, source: 0 },
      ],
      0,
    )!;
    expect(curveValue(curve, 100)).toBeCloseTo(30);
    expect(curveValue(curve, 200)).toBeCloseTo(40);
    expect(curveValue(curve, 1000)).toBeCloseTo(40);
    // 50 unités gagnées d'ici là : les 100 premières unités gardées valent 50 × 0,3 + 50 × 0,1.
    const income = holdCurve(curve.steps, 50)!;
    expect(curveValue(income, 100)).toBeCloseTo(20);
    expect(holdCurve([{ amount: 10, value: -1, source: 0 }], 0)).toBeNull();
  });
});

describe('libellé des monnaies gardées', () => {
  it('donne la probabilité d’un Vortex incertain', () => {
    const vortex = {
      currency: 'loreFragment' as const,
      kind: 'vortex' as const,
      label: 'ZEvent',
      begin: '2026-11-16',
      end: '2026-11-30',
      probability: 0.84,
    };
    expect(reserveLabel(vortex)).toBe('Vortex « ZEvent » du 16/11 (prévu · 84 %)');
    expect(reserveLabel({ ...vortex, probability: 0.99 })).toBe(
      'Vortex « ZEvent » du 16/11 (prévu)',
    );
  });
});

describe('cristaux et prochain Vortex', () => {
  // Vortex Autres en cours : trois cartes ★ de la TMCUP à créer, 1 point pour 50 cristaux.
  const tmcup = [1001, 1002, 1003].map((id) => eventItem(id, 'pack-tmcup', plain));
  // ZLAN : dorée possédée, constellation dorée à monter en enchantant une normale (400 cristaux
  // pour 120 points). Le Vortex ZLAN est le prochain.
  const zlan = eventItem(1101, 'pack-zlan', { recyclable: false });
  const input = (loreFragment: number, horizon: boolean, group = 'Autres') => ({
    catalog: makeCatalog([...tmcup, zlan], { season: season(group), towers: TOWERS }),
    player: makePlayer({
      balances: cristaux(loreFragment),
      inventory: Object.fromEntries([owned(zlan.id, 0, 2, 1), owned(zlan.id, 1, 1, 0)]),
    }),
    now: TEST_NOW,
    options: { horizon },
  });
  const crafts = (plan: ReturnType<typeof createPlan>) =>
    plan.steps.filter((s) => s.kind === 'craft').length;

  it('sans anticipation, dépense tout de suite les cristaux en petites créations', () => {
    const plan = createPlan(input(400, false));
    expect(crafts(plan)).toBe(3);
    expect(plan.after.balances.loreFragment).toBe(250);
    expect(plan.horizon).toBeNull();
  });

  it('avec anticipation, les garde pour la constellation dorée du Vortex ZLAN', () => {
    const plan = createPlan(input(400, true));
    expect(crafts(plan)).toBe(0);
    expect(plan.after.balances.loreFragment).toBe(400);
    expect(plan.horizon?.seasons[0]).toMatchObject({ group: 'ZLAN', begin: '2026-10-19' });
    expect(plan.horizon?.reserves).toEqual([
      expect.objectContaining({
        currency: 'loreFragment',
        kind: 'vortex',
        label: 'ZLAN',
        amount: 400,
      }),
    ]);
    expect(reserveLabel(plan.horizon!.reserves[0]!)).toBe('Vortex « ZLAN » du 19/10 (prévu)');
    // Ce que le Vortex ZLAN fera de ces cristaux : enchanter la normale, monter la constellation dorée.
    expect(plan.horizon!.reserves[0]!.preview.map((g) => g.command)).toEqual([
      '/enchantement carte:1101',
      '/constellation carte:1101+',
    ]);
    // Affiché en tête du plan, pas répété dans les conseils.
    expect(plan.advice.some((a) => a.startsWith('Garde'))).toBe(false);
  });

  it('ne garde que ce que le prochain Vortex dépensera', () => {
    // 550 cristaux : 400 pour le Vortex ZLAN, les 150 autres servent aujourd'hui.
    const plan = createPlan(input(550, true));
    expect(crafts(plan)).toBe(3);
    expect(plan.after.balances.loreFragment).toBe(400);
  });

  it("dépense aujourd'hui quand le Vortex en cours est le plus rentable", () => {
    // Vortex ZLAN en cours : la constellation dorée se fait tout de suite.
    const plan = createPlan(input(400, true, 'ZLAN'));
    expect(plan.steps.some((s) => s.kind === 'enchant')).toBe(true);
    expect(plan.after.balances.loreFragment).toBe(0);
  });

  it("ne garde rien quand l'avenir ne vaut rien (horizonDiscount : 0)", () => {
    const plan = createPlan({
      ...input(400, true),
      options: { horizon: true, horizonDiscount: 0 },
    });
    expect(crafts(plan)).toBe(3);
    expect(plan.horizon?.reserves).toEqual([]);
  });
});

describe("aperçu d'un Vortex à venir", () => {
  // Au Vortex ZLAN, le glouton enchante 1101, crée 2101, 2102 et 4101, enchante 4101, puis recrée
  // 1101 : une commande à chaque changement, comme le plan avant `regroup`.
  const enchants = [1101, 4101].map((id) =>
    eventItem(id, 'pack-zlan', { upgradable: false, recyclable: false }),
  );
  const crafts = [2101, 2102].map((id) => eventItem(id, 'pack-zlan', plain));

  it('regroupe ses commandes comme le plan', () => {
    const plan = createPlan({
      catalog: makeCatalog([...enchants, ...crafts], { season: season('Autres'), towers: TOWERS }),
      player: makePlayer({
        balances: cristaux(20000),
        inventory: Object.fromEntries(enchants.map((e) => owned(e.id, 0, 1))),
      }),
      now: TEST_NOW,
      options: { horizon: true },
    });
    expect(plan.horizon!.reserves[0]!.preview.map((g) => g.command)).toEqual([
      '/enchantement carte:1101 + 4101',
      '/création carte:2101 + 2102 + 4101 + 1101',
    ]);
  });
});

describe('poudre et ascensions à venir', () => {
  // Vortex Classique : 14 essais encore à venir d'ici le 18/10 (deux par midi), aucun aujourd'hui.
  // Une ascension rapporte bien plus par poudre qu'une création ★.
  const r1 = [1001, 1002].map((id) => makeItem(id, plain));
  const r4 = Array.from({ length: 10 }, (_, i) => makeItem(4001 + i, plain));
  const floors = Array.from({ length: 6 }, () => ({
    rate: 0.2,
    drops: [{ rarity: 4, shiny: 0 as const, rate: 1 }],
  }));
  const input = (horizon: boolean) => ({
    catalog: makeCatalog([...r1, ...r4], {
      season: season('Classique', { floors }),
      towers: TOWERS,
    }),
    player: makePlayer({
      balances: { balance: 0, loreDust: 100, loreFragment: 0, upgradeDust: 0 },
      tower: { floorsClimbed: 0, logCount: 14 },
    }),
    now: TEST_NOW,
    options: { horizon },
  });

  it('sans anticipation, dépense la poudre en créations', () => {
    expect(createPlan(input(false)).steps.filter((s) => s.kind === 'craft')).toHaveLength(2);
  });

  it('avec anticipation, la garde pour les essais à venir', () => {
    const plan = createPlan(input(true));
    expect(plan.steps.filter((s) => s.kind === 'craft')).toHaveLength(0);
    expect(plan.horizon?.reserves).toEqual([
      expect.objectContaining({ currency: 'loreDust', kind: 'ascension', amount: 100, count: 14 }),
    ]);
    expect(reserveLabel(plan.horizon!.reserves[0]!)).toBe("14 essais d'ascension d'ici le 18/10");
    const preview = plan.horizon!.reserves[0]!.preview;
    expect(preview).toHaveLength(14);
    expect(new Set(preview.map((g) => g.command))).toEqual(new Set(['/as']));
  });
});

describe('heuristiques', () => {
  const zlan = eventItem(1101, 'pack-zlan');
  const zevent = eventItem(1201, 'pack-zevent');
  const boss = eventItem(1301, 'pack-boss');
  const towers = [...TOWERS, { name: 'Boss', group: 'Boss', packId: 'pack-boss' }];

  it('ne simule ni le Classique, ni un groupe improbable, ni un Vortex sans monnaie à y dépenser', () => {
    const ctx = (loreFragment: number) =>
      withHorizon(
        makeContext(
          makeCatalog([zlan, zevent, boss], { season: season('Autres'), towers }),
          makePlayer({ balances: cristaux(loreFragment) }),
          { horizon: true },
        ),
      );
    // Classique (rien de nouveau à forger), Boss (absent de la rotation), ZLAN et ZEvent sans
    // cristaux : aucune simulation.
    const vortex = (loreFragment: number) =>
      ctx(loreFragment).horizon?.sources.filter((s) => s.kind === 'vortex');
    expect(vortex(0)).toEqual([]);
    // Avec des cristaux : ZLAN et ZEvent sont simulés, pas le Classique ni Boss.
    expect(vortex(1000)?.map((s) => s.label)).toEqual(['ZLAN', 'ZEvent']);
  });

  it('borne la valeur de l’avenir', () => {
    expect(resolveOptions({})).toMatchObject({ horizonDiscount: 0.9 });
    expect(resolveOptions({ horizonDiscount: 2 })).toMatchObject({ horizonDiscount: 1 });
    expect(resolveOptions({ horizonDiscount: -1 })).toMatchObject({ horizonDiscount: 0 });
  });

  it("n'est calculée qu'avec l'option", () => {
    const ctx = makeContext(
      makeCatalog([zlan], { season: season('Autres'), towers }),
      makePlayer(),
    );
    expect(withHorizon(ctx)).toBe(ctx);
  });
});

describe('joueur réel (fixtures)', () => {
  const catalog = fixtureCatalog();
  const player = fixturePlayer();

  it("ne change rien sans l'option", () => {
    const plan = createPlan({ catalog, player, now: NOW });
    const off = createPlan({ catalog, player, now: NOW, options: { horizon: false } });
    expect(off.hash).toBe(plan.hash);
    expect(plan.horizon).toBeNull();
    expect(plan.stats.horizon).toBeUndefined();
  });

  it('reste valide, déterministe et rapide avec l’option', () => {
    const plan = createPlan({ catalog, player, now: NOW, options: { horizon: true } });
    for (const v of Object.values(plan.after.balances)) expect(v).toBeGreaterThanOrEqual(0);
    expect(createPlan({ catalog, player, now: NOW, options: { horizon: true } }).hash).toBe(
      plan.hash,
    );
    // Vortex Classique en cours : la TMCUP (Autres) était bien la suivante.
    expect(plan.horizon?.seasons.map((s) => s.group)).toEqual(['Autres', 'ZLAN', 'ZEvent']);
    expect(plan.stats.horizon?.durationMs).toBeLessThan(2000);
    expect(plan.stats.durationMs).toBeLessThan(15_000);
  });
});
