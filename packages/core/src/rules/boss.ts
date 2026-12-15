import type { Context } from '../engine/context';
import type { BossSpawn, Player } from '../model/types';
import { BOSS_ATTACK_HOUR, BOSS_BASE_DAMAGE, BOSS_CARD_RARITY } from './constants';
import { gameClock } from './time';

const DAY_MS = 86_400_000;

/**
 * Coups crédités depuis l'apparition du boss : un par jour à partir de 21 h, de son apparition
 * (le 1ᵉʳ à 21 h) jusqu'à la fin de la semaine. Ils se cumulent tant qu'on ne les utilise pas.
 */
export function bossCredits(boss: BossSpawn, now: Date): number {
  const clock = gameClock(now);
  const first = boss.begin.slice(0, 10);
  const end = boss.end.slice(0, 10);
  const last = end < clock.date ? end : clock.date;
  if (last < first) return 0;
  const days =
    Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS) + 1;
  // Le coup du jour n'est crédité qu'à 21 h : avant, il ne compte pas encore.
  return last === clock.date && clock.hour < BOSS_ATTACK_HOUR ? days - 1 : days;
}

/** Coups que le joueur peut encore porter au boss en cours. */
export function bossAttacksLeft(
  boss: BossSpawn | null | undefined,
  player: Player,
  now: Date,
): number {
  if (!boss) return 0;
  return Math.max(0, bossCredits(boss, now) - (player.boss?.hits[boss.id] ?? 0));
}

/** Dégâts moyens d'un coup : 50 en moyenne, fois le multiplicateur du boss, coups critiques compris. */
export function bossDamagePerHit(boss: BossSpawn, criticalChance: number): number {
  return BOSS_BASE_DAMAGE * boss.multiplier * (1 + criticalChance);
}

/**
 * Points de la carte que donne un boss à sa chute : une ★★★★ classique (80 points), comme les
 * autres cartes de cette rareté. Les cartes de boss ne sont pas dans le catalogue public.
 */
export function bossCardPoints(ctx: Context): number {
  const card = ctx.itemList.find((i) => i.isClassic && i.counting && i.rarity === BOSS_CARD_RARITY);
  return card?.scores[0] ?? 0;
}
