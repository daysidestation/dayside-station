/**
 * The household's contest winners at
 * `<household>/economy/contest-results/<week Monday>.yml`:
 * `{ [ruleId]: { winners: [id], at: ISO, contest?: string } }`. `contest` names the
 * contest whose gem the rule pays, so the same contest under a renamed rule is
 * answered with the first rule's record.
 *
 * Read fresh on every call. A missing file is a week with nothing recorded; a
 * file that exists but is empty, corrupt or unreadable throws, on read and on
 * write alike, because taking it for "not decided yet" could pay one contest
 * to two winners. It is logged once per file and reason. `decide` calls run one
 * at a time (read, check, write) within one store of one process: two processes
 * (or two stores) deciding at once are not serialized against each other.
 */
import path from 'path';
import yaml from 'js-yaml';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { listEntries, readTextFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { IContestResults } from "../../application/ports/IContestResults.mjs";

const DIR = 'economy/contest-results';

const isMonday = (day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
  && new Date(`${day}T00:00:00.000Z`).getUTCDay() === 1;
const isWinners = (list) => Array.isArray(list) && list.length > 0 && list.every((id) => typeof id === 'string' && id);
const validResult = (winners, silver) => (isWinners(winners) || (Array.isArray(winners) && !winners.length && isWinners(silver)))
  && (silver == null || isWinners(silver));
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

export class YamlContestResultsStore extends IContestResults {
  #configService;
  #onDecided;
  #clock;
  #logger;
  #writeChain = Promise.resolve();
  #corrupt = new Map(); // file → the reason last logged; a good read clears it

  constructor({ configService, clock = () => new Date(), logger = console, onDecided = null } = {}) {
    super();
    if (!configService?.getHouseholdPath) throw new Error('YamlContestResultsStore requires configService');
    this.#configService = configService;
    this.#onDecided = onDecided;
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
      if (!validResult(record?.winners, record?.silverWinners)) throw this.#unreadable(file, `"${ruleId}" names no winners`);
    }
    this.#corrupt.delete(file);
    return doc;
  }

  #unreadable(file, reason) {
    if (this.#corrupt.get(file) !== reason) {
      this.#corrupt.set(file, reason);
      this.#logger.error?.('economy.contest-results.corrupt', { file, error: reason });
    }
    return new Error(`contest results file is unreadable (${file}): ${reason}`);
  }

  async week(monday) {
    return this.#load(this.#file(monday));
  }

  async weeks() {
    return (listEntries(this.#configService.getHouseholdPath(DIR)) ?? [])
      .filter(name => /^\d{4}-\d{2}-\d{2}\.yml$/.test(name)).map(name => name.slice(0, 10)).filter(isMonday);
  }

  async decide({ week, ruleId, contest = null, winners, gemLimit = null, silverWinners, prize }) {
    const file = this.#file(week);
    if (typeof ruleId !== 'string' || !ruleId) throw new ValidationError('a contest result needs a ruleId', { field: 'ruleId' });
    if (!validResult(winners, silverWinners)) throw new ValidationError(`contest ${ruleId} has no winners to record`, { field: 'winners' });
    const run = this.#writeChain.then(() => {
      const doc = this.#load(file);
      const held = Object.hasOwn(doc, ruleId) ? ruleId : contest && Object.keys(doc).find((id) => doc[id].contest === contest);
      if (held) return { ruleId: held, ...doc[held] };
      // Another settlement may have used the last slot since preview.
      // Refuse that stale choice so a fresh price can select the next scorer.
      if (contest && gemLimit && winners.some(id => Object.values(doc)
        .filter(result => result.contest && result.winners.includes(id)).length >= gemLimit)) {
        throw new ValidationError('Weekly Gem limit reached. Reprice the contest.', { code: 'GEM_LIMIT_REACHED' });
      }
      const record = {
        ...(silverWinners ? { silverWinners: [...new Set(silverWinners)] } : {}),
        ...(prize ? { prize } : {}), winners: [...new Set(winners)], at: this.#clock().toISOString(), ...(contest ? { contest } : {}) };
      saveYamlToPathAtomic(file, { ...doc, [ruleId]: record }, { durable: true });
      // A joint award can be final without a single wallet transaction.
      try { this.#onDecided?.(); } catch (error) {
        this.#logger.warn?.('economy.contest-results.notify-failed', { error: error.message });
      }
      this.#logger.info?.('economy.contest-results.decided', { week, ruleId, contest, winners: record.winners });
      return { ruleId, ...record };
    });
    this.#writeChain = run.catch(() => {});
    return run;
  }
}

export default YamlContestResultsStore;
