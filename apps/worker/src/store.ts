import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hotWeekOf, mergeHotWeeks, type GameEvent, type HotWeekLog } from '@zuninja/core';
import { dirname } from 'node:path';
import { logger } from './logger';

export interface UserState {
  /** Empreinte du dernier plan notifié. */
  hash: string | null;
  notifiedAt: string | null;
  checkedAt: string | null;
  lastError: string | null;
}

interface StoreData {
  version: 1;
  users: Record<string, UserState>;
  lastTick: string | null;
  /** Semaines chaudes vues, par mode de jeu : l'API ne garde que l'évènement en cours. */
  hotWeeks?: Record<string, HotWeekLog[]>;
}

/** Petit état persistant (fichier JSON écrit de façon atomique). */
export class StateStore {
  private data: StoreData = { version: 1, users: {}, lastTick: null };
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as StoreData;
      if (parsed.version === 1) this.data = parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        logger.warn(`État illisible (${file}), on repart de zéro`, error);
    }
  }

  user(name: string): UserState {
    return (
      this.data.users[name.toLowerCase()] ?? {
        hash: null,
        notifiedAt: null,
        checkedAt: null,
        lastError: null,
      }
    );
  }

  update(name: string, patch: Partial<UserState>) {
    this.data.users[name.toLowerCase()] = { ...this.user(name), ...patch };
  }

  /** Semaines chaudes déjà vues dans ce mode de jeu, de la plus ancienne à la plus récente. */
  hotWeeks(ruleSet: string): HotWeekLog[] {
    return this.data.hotWeeks?.[ruleSet] ?? [];
  }

  /**
   * Note les semaines chaudes parmi les évènements en cours. `true` si on en a appris une nouvelle
   * (ou que son pack a changé) : à l'appelant d'enregistrer.
   */
  recordHotWeeks(ruleSet: string, events: GameEvent[]): boolean {
    const seen = this.hotWeeks(ruleSet);
    const found = events
      .filter((e) => e.active)
      .map(hotWeekOf)
      .filter((log): log is HotWeekLog => log !== null);
    const merged = mergeHotWeeks(seen, found);
    const same =
      merged.length === seen.length &&
      merged.every((log, i) => JSON.stringify(log) === JSON.stringify(seen[i]));
    if (same) return false;
    this.data.hotWeeks = { ...this.data.hotWeeks, [ruleSet]: merged };
    return true;
  }

  get lastTick() {
    return this.data.lastTick;
  }

  set lastTick(value: string | null) {
    this.data.lastTick = value;
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }
}
