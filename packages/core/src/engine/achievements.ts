import { BOSS_CARD_RARITY } from '../rules/constants';
import {
  SHINIES,
  cardKey,
  type Achievement,
  type Catalog,
  type Item,
  type OwnedCard,
  type Player,
  type Shiny,
} from '../model/types';

/**
 * Actions comptées par les succès à compteur (« Recycler 100 cartes »…). `challenge` compte les
 * défis terminés, `weekChallenges` les semaines dont tous les défis sont terminés, `hotWeek` les
 * invocations d'une semaine chaude, `reputation` la réputation gagnée en ascension, `bossFight` les
 * coups portés à un boss, `bossDamage` les dégâts infligés, `bossFall` la participation à la chute
 * du boss en cours.
 */
export type AchievementCounter =
  | 'recycle'
  | 'fusion'
  | 'ascension'
  | 'challenge'
  | 'weekChallenges'
  | 'hotWeek'
  | 'reputation'
  | 'bossFight'
  | 'bossDamage'
  | 'bossFall';

export interface GoalCard {
  itemId: string;
  /** Brillance à posséder, `null` pour n'importe laquelle. */
  shiny: Shiny | null;
}

/** Succès que le planificateur sait faire progresser. */
export interface AchievementGoal {
  id: string;
  name: string;
  description: string;
  score: number;
  rewardLoreDust: number;
  current: number;
  max: number;
  /** Cartes à réunir (succès de collection), `null` pour un succès à compteur. */
  cards: GoalCard[] | null;
  /** Les cartes doivent avoir leur constellation au niveau maximal. */
  constellation: boolean;
  counter: AchievementCounter | null;
  /** Faction et réputation à gagner dans son Vortex pour atteindre le niveau visé. */
  reputation: { faction: string; needed: number } | null;
  /**
   * Collection classique à laquelle il manque, hors catalogue, des cartes de boss dont celle du
   * boss en cours : un coup `/taper` la donne (voir `bossCardStatus`).
   */
  bossCard: boolean;
  /** Cartes de boss qui manquent à cette collection, et leurs boss (un par mois, le 1ᵉʳ à 21 h). */
  bossCardsMissing: number;
  bossNames: string[];
}

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[’`]/g, "'")
    .toLowerCase()
    .trim();

const count = (text: string) => (/^une?$|^un$/.test(text) ? 1 : Number(text.replace(/\s/g, '')));

/**
 * La carte compte-t-elle pour le succès ? Comme pour les points de collection, une carte
 * Constellation seule ne vaut pas possession de la carte : il faut un exemplaire.
 */
export function goalCardMet(
  get: (shiny: Shiny) => OwnedCard | undefined,
  rarity: number,
  shiny: Shiny | null,
  constellation: boolean,
): boolean {
  for (const s of shiny === null ? SHINIES : [shiny]) {
    const card = get(s);
    if (!card) continue;
    if (constellation ? card.constellation >= rarity : card.copies > 0) return true;
  }
  return false;
}

const RE_CLASSIC = /^obtenir toutes les cartes (?:(★+) )?(dorees )?classiques$/;
const RE_CONSTELLATION =
  /^completer toutes les cartes constellation (?:(★+) )?(dorees )?classiques$/;
const RE_PACK = /^obtenir toutes les cartes du pack (.+)$/;
const RE_CARD = /^obtenir la carte (?:\S+ )?["«“]\s*(.+?)\s*["»”]$/;
const RE_FUSIONS = /^faire toutes les fusions classiques$/;
const RE_RECYCLE = /^recycler (une|[\d ]+) cartes? avec la commande/;
const RE_FUSION_COUNT = /^faire (une|[\d ]+) fusions? de cartes/;
const RE_CHALLENGES = /^completer (un|[\d ]+) defis?$/;
const RE_WEEK_CHALLENGES = /^completer tous les defis d'une semaine$/;
const RE_HOT_WEEK = /^invoquer des cartes pendant une semaine chaude$/;
const RE_BOSS_FIGHT = /^se battre contre un boss$/;
const RE_BOSS_DAMAGE = /^infliger ([\d ]+) de degats cumules aux boss$/;
const RE_BOSS_FALL = /^avoir participe a la chute de (.+)$/;
const RE_REPUTATION = /^atteindre le niveau (\S+) de la reputation (.+)$/;
/**
 * Réputation à atteindre pour chaque niveau : le début du niveau, d'après les paliers de réputation
 * du site (Neutre 3 000 points, Amical 6 000, Honoré 12 000, Révéré 21 000 avant Exalté).
 */
const REPUTATION_LEVELS: Record<string, number> = {
  amical: 3000,
  honore: 9000,
  revere: 21000,
  exalte: 42000,
};
/**
 * Cartes d'une collection classique absentes du catalogue public (les cartes de boss, par exemple) :
 * l'API les compte, mais le planificateur ne peut ni les voir ni les obtenir.
 */
const OUTSIDE_CATALOG_MAX = 5;
/**
 * Boss dont la carte compte pour les collections classiques (Obtenir toutes les cartes ★★★★,
 * classiques…) : vérifié le 15/12/2026 sur 60 joueurs, la progression de l'API monte d'un cran pour
 * Hades, Sarah Kerrigan et Xal'atath, pas pour Lil Bark. Les autres boss sont inconnus.
 */
const COLLECTION_BOSSES = new Set(['hades', 'sarah kerrigan', "xal'atath"]);

/** Cartes visées par un succès de collection, d'après sa description. */
function goalCards(catalog: Catalog, items: Item[], description: string): GoalCard[] | null {
  const classic = RE_CLASSIC.exec(description) ?? RE_CONSTELLATION.exec(description);
  if (classic) {
    const rarity = classic[1]?.length;
    const golden = !!classic[2];
    const constellation = description.startsWith('completer');
    return (
      items
        .filter(
          (i) =>
            i.isClassic &&
            i.counting &&
            (rarity === undefined || i.rarity === rarity) &&
            i.shinyAvailable[golden ? 1 : 0] &&
            (!constellation || i.upgradable),
        )
        // Hors constellations, une carte normale peut être possédée dans n'importe quelle brillance.
        .map((i) => ({ itemId: i.id, shiny: golden ? 1 : constellation ? 0 : null }))
    );
  }

  const pack = RE_PACK.exec(description);
  if (pack) {
    const name = pack[1];
    return items
      .filter(
        (i) =>
          !i.isClassic &&
          i.counting &&
          (normalize(`${i.packName} ${i.packYear ?? ''}`) === name ||
            normalize(i.packName) === name),
      )
      .map((i) => ({ itemId: i.id, shiny: null }));
  }

  const single = RE_CARD.exec(description);
  if (single) {
    const item = items.find((i) => normalize(i.name) === single[1]);
    return item ? [{ itemId: item.id, shiny: null }] : null;
  }

  if (RE_FUSIONS.test(description)) {
    return catalog.fusions
      .filter((f) => catalog.items[f.resultId]?.isClassic)
      .map((f) => ({ itemId: f.resultId, shiny: null }));
  }
  return null;
}

function goalCounter(catalog: Catalog, description: string): AchievementCounter | null {
  if (RE_RECYCLE.test(description)) return 'recycle';
  if (RE_FUSION_COUNT.test(description)) return 'fusion';
  if (RE_CHALLENGES.test(description)) return 'challenge';
  if (RE_WEEK_CHALLENGES.test(description)) return 'weekChallenges';
  if (RE_HOT_WEEK.test(description)) return 'hotWeek';
  // Les succès de boss ne se font avancer que pendant son apparition ; la chute, celle du boss en cours.
  const boss = catalog.boss;
  if (boss) {
    if (RE_BOSS_FIGHT.test(description)) return 'bossFight';
    if (RE_BOSS_DAMAGE.test(description)) return 'bossDamage';
    if (RE_BOSS_FALL.exec(description)?.[1] === normalize(boss.name)) return 'bossFall';
  }
  // « Participer à l'Ascension du ZEvent 2026 » : une ascension de la saison en cours suffit.
  const season = catalog.season;
  if (season && description === normalize(`participer a l'${season.towerName}`)) return 'ascension';
  return null;
}

/**
 * Succès que le planificateur sait faire progresser : collections (toutes les cartes d'une
 * rareté, d'un pack, toutes les constellations…) et compteurs (recyclages, fusions, ascension).
 *
 * L'API ne décrit un succès que par son texte. Pour ne jamais viser un mauvais objectif, un succès
 * de collection n'est retenu que si les cartes trouvées redonnent exactement la progression
 * affichée par l'API (possédées et total).
 */
export function resolveAchievements(
  catalog: Catalog,
  player: Player,
  items: Item[],
): AchievementGoal[] {
  const goals: AchievementGoal[] = [];
  for (const achievement of player.achievements) {
    const goal = resolveAchievement(catalog, player, items, achievement);
    if (goal) goals.push(goal);
  }
  return goals;
}

function resolveAchievement(
  catalog: Catalog,
  player: Player,
  items: Item[],
  achievement: Achievement,
): AchievementGoal | null {
  if (achievement.current >= achievement.max) return null;
  const description = normalize(achievement.description);
  const base = {
    ...achievement,
    constellation: false,
    cards: null,
    counter: null,
    reputation: null,
    bossCard: false,
    bossCardsMissing: 0,
    bossNames: [] as string[],
  };

  // « Atteindre le niveau Exalté de la réputation RPZ » : seul le Vortex en cours peut la faire monter.
  const reputation = RE_REPUTATION.exec(description);
  if (reputation) {
    const threshold = REPUTATION_LEVELS[reputation[1]!];
    const faction = catalog.season?.reputation;
    if (threshold === undefined || !faction || normalize(faction) !== reputation[2]) return null;
    const needed = threshold - (player.reputations[faction] ?? 0);
    if (needed <= 0) return null;
    return { ...base, counter: 'reputation', max: 1, current: 0, reputation: { faction, needed } };
  }

  const counter = goalCounter(catalog, description);
  if (counter) {
    const target = (RE_RECYCLE.exec(description) ??
      RE_FUSION_COUNT.exec(description) ??
      RE_CHALLENGES.exec(description) ??
      RE_BOSS_DAMAGE.exec(description))?.[1];
    const max = target ? count(target) : 1;
    if (!Number.isFinite(max) || max <= 0) return null;
    // Sans barre de progression dans l'API, on part de zéro : au pire, le succès arrive plus tard.
    const current = achievement.max === max ? achievement.current : 0;
    return { ...base, counter, max, current };
  }

  const cards = goalCards(catalog, items, description);
  if (!cards || cards.length === 0) return null;
  const constellation = RE_CONSTELLATION.test(description);
  let met = 0;
  for (const card of cards) {
    const rarity = catalog.items[card.itemId]?.rarity ?? 0;
    const get = (s: Shiny) => player.inventory[cardKey(card.itemId, s)];
    if (goalCardMet(get, rarity, card.shiny, constellation)) met++;
  }
  // Les cartes hors catalogue d'une collection classique ne s'obtiennent pas par le plan : le
  // succès n'est atteignable que si le joueur les a déjà toutes, ce que dit l'écart entre la
  // progression de l'API et les cartes trouvées.
  const outside = achievement.max - cards.length;
  const allowed = RE_CLASSIC.test(description) ? OUTSIDE_CATALOG_MAX : 0;
  const owned = achievement.current - met;
  if (outside < 0 || outside > allowed || owned < 0 || owned > outside) return null;
  if (owned === outside) return { ...base, cards, constellation, current: met + outside };
  // Il manque des cartes hors catalogue : celles de boss que le joueur n'a pas encore. Le boss en
  // cours donne la sienne d'un coup ; les autres demandent un boss de plus, un par mois.
  const bossNames = missingBossCards(catalog, player, description);
  if (bossNames && bossNames.length === outside - owned)
    return {
      ...base,
      cards,
      constellation,
      current: met + owned,
      bossCard: true,
      bossCardsMissing: bossNames.length,
      bossNames,
    };
  return null;
}

/**
 * Boss dont la carte manque à cette collection, si le boss en cours en fait partie : il faut que sa
 * carte compte pour elle (toutes les ★★★★ ou toutes les classiques, pas les dorées) et que le
 * joueur ne l'ait pas encore (son succès « chute » n'est pas obtenu). Les autres sont ceux de la
 * même liste dont le succès « chute » manque aussi. `null` si le boss en cours ne donne rien.
 */
function missingBossCards(catalog: Catalog, player: Player, description: string): string[] | null {
  const boss = catalog.boss;
  const classic = RE_CLASSIC.exec(description);
  if (!boss || !classic || classic[2] || (classic[1] && classic[1].length !== BOSS_CARD_RARITY))
    return null;
  const names = player.achievements
    .filter((a) => a.current < a.max)
    .flatMap((a) => {
      const name = RE_BOSS_FALL.exec(normalize(a.description))?.[1];
      return name && COLLECTION_BOSSES.has(name)
        ? [a.description.replace(/^.*chute de /i, '')]
        : [];
    });
  return names.some((n) => normalize(n) === normalize(boss.name)) ? names : null;
}
