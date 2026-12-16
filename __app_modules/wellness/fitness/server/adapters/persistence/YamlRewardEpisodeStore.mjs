import fs from 'node:fs';
import path from 'node:path';
import { IRewardEpisodeStore } from '../../application/ports/IRewardEpisodeStore.mjs';
import { readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

const DAY_SCHEMA = 'fitness.reward-episodes/v1';
const PROGRESS_SCHEMA = 'fitness.reward-episode-progress/v1';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.yml$/;
const CORRUPT = 'Corrupt reward episode ledger';

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export class YamlRewardEpisodeStore extends IRewardEpisodeStore {
  #config;
  constructor({ configService }) { super(); this.#config = configService; }

  #daysDir(householdId) { return this.#config.getHouseholdPath('fitness/reward-episodes/days', householdId); }
  #dayPath({ householdId, schoolDay }) {
    if (typeof schoolDay !== 'string' || !DAY_RE.test(schoolDay)) throw new TypeError('Invalid reward episode school day');
    return path.join(this.#daysDir(householdId), `${schoolDay}.yml`);
  }
  #progressPath(householdId) {
    return path.join(this.#config.getHouseholdPath('fitness/reward-episodes', householdId), 'progress.yml');
  }
  #readFile(file) {
    let data;
    try { data = readYamlFromPath(file); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    // The file exists: an empty/whitespace document is corrupt, never "missing".
    if (!isPlainObject(data)) throw new Error(CORRUPT);
    return data;
  }
  #readDay(householdId, schoolDay) {
    const data = this.#readFile(this.#dayPath({ householdId, schoolDay }));
    if (data === null || data === undefined) return null;
    if (data.schema !== DAY_SCHEMA || data.schoolDay !== schoolDay || !isPlainObject(data.claims)) throw new Error(CORRUPT);
    return { schoolDay, claims: data.claims };
  }

  async loadDay({ householdId, schoolDay }) {
    return this.#readDay(householdId, schoolDay) ?? { schoolDay, claims: {} };
  }
  async saveDay({ householdId, schoolDay, value }) {
    const file = this.#dayPath({ householdId, schoolDay });
    if (!isPlainObject(value?.claims)) throw new TypeError('Invalid reward episode claims');
    saveYamlToPathAtomic(file, { schema: DAY_SCHEMA, schoolDay, claims: value.claims }, { durable: true });
  }
  async recentDays({ householdId, limit = 2 }) {
    let names;
    try { names = fs.readdirSync(this.#daysDir(householdId)); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const days = names.map((n) => DAY_FILE_RE.exec(n)?.[1]).filter(Boolean).sort().reverse().slice(0, Math.max(0, limit));
    return days.map((d) => this.#readDay(householdId, d)).filter(Boolean);
  }
  async loadProgress({ householdId }) {
    const data = this.#readFile(this.#progressPath(householdId));
    if (data === null || data === undefined) return { children: {} };
    if (data.schema !== PROGRESS_SCHEMA || !isPlainObject(data.children)) throw new Error(CORRUPT);
    return { children: data.children };
  }
  async saveProgress({ householdId, value }) {
    if (!isPlainObject(value?.children)) throw new TypeError('Invalid reward episode progress');
    saveYamlToPathAtomic(this.#progressPath(householdId), { schema: PROGRESS_SCHEMA, children: value.children }, { durable: true });
  }
}
