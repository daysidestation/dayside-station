/**
 * The household's contest winners at
 * `<household>/economy/contest-results/<week Monday>.yml`:
 * `{ [ruleId]: { winners: [id], at: ISO } }`.
 *
 * Read fresh on every call. A missing file is a week with nothing recorded; a
 * file that exists but is empty, corrupt or unreadable throws, on read and on
 * write alike, because taking it for "not decided yet" could pay one contest
 * to two winners. `decide` calls run one at a time (read, check, write), so
 * this process never overwrites a record.
 */
import path from 'path';
import yaml from 'js-yaml';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { IContestResults } from "../../application/ports/IContestResults.mjs";

const DIR = 'economy/contest-results';

const isMonday = (day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
  && new Date(`${day}T00:00:00.000Z`).getUTCDay() === 1;
const isWinners = (list) => Array.isArray(list) && list.length > 0 && list.every((id) => typeof id === 'string' && id);
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

export class YamlContestResultsStore extends IContestResults {
  #configService;
  #clock;
  #logger;
  #writeChain = Promise.resolve();

  constructor({ configService, clock = () => new Date(), logger = console } = {}) {
    super();
    if (!configService?.getHouseholdPath) throw new Error('YamlContestResultsStore requires configService');
    this.#configService = configService;
    this.#clock = clock;
    this.#logger = logger;
  }

  #file(monday) {
    if (!isMonday(monday)) throw new ValidationError(`contest results are kept by the week's Monday (YYYY-MM-DD), got ${monday}`, { code: 'INVALID_WEEK', field: 'week' });
    return path.join(this.#configService.getHouseholdPath(DIR), `${monday}.yml`);
  }

  #load(file) {
    let text;
    try {
      text = readTextFromPath(file);
    } catch (err) {
      if (err?.code === 'ENOENT') return {};
      throw this.#unreadable(file, err.message);
    }
    let doc;
    try {
      doc = yaml.load(text);
    } catch (err) {
      throw this.#unreadable(file, err.message);
    }
    if (!isMap(doc)) throw this.#unreadable(file, 'not a map of rules');
    for (const [ruleId, record] of Object.entries(doc)) {
      if (!isWinners(record?.winners)) throw this.#unreadable(file, `"${ruleId}" names no winners`);
    }
    return doc;
  }

  #unreadable(file, reason) {
    this.#logger.error?.('economy.contest-results.corrupt', { file, error: reason });
    return new Error(`contest results file is unreadable (${file}): ${reason}`);
  }

  async week(monday) {
    return this.#load(this.#file(monday));
  }

  async decide({ week, ruleId, winners }) {
    const file = this.#file(week);
    if (typeof ruleId !== 'string' || !ruleId) throw new ValidationError('a contest result needs a ruleId', { field: 'ruleId' });
    if (!isWinners(winners)) throw new ValidationError(`contest ${ruleId} has no winners to record`, { field: 'winners' });
    const run = this.#writeChain.then(() => {
      const doc = this.#load(file);
      if (Object.hasOwn(doc, ruleId)) return doc[ruleId];
      const record = { winners: [...new Set(winners)], at: this.#clock().toISOString() };
      saveYamlToPathAtomic(file, { ...doc, [ruleId]: record });
      this.#logger.info?.('economy.contest-results.decided', { week, ruleId, winners: record.winners });
      return record;
    });
    this.#writeChain = run.catch(() => {});
    return run;
  }
}

export default YamlContestResultsStore;
