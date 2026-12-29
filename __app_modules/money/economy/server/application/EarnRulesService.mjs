/**
 * The household's earn rules: read them, and change them as numbered,
 * archived revisions. Every write is stamped with who made it and when, so a
 * week's preview (which records the revision it priced at) can always be
 * explained later. Authorization is the caller's job — each surface (teacher
 * console, admin, CLI) gates its own route and passes the verified actor.
 */
import { DEFAULT_RULESET, RULE_KINDS, validateRuleset, withUserOverride } from "../domain/earnings/index.mjs";
import { weeklyDraw } from './weeklyDraw.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

export class EarnRulesService {
  #studyDay;
  #store;
  #clock;
  #logger;
  // Read-modify-write, one at a time: two edits in flight must each build on
  // the other, not both read revision N and both write N+1.
  #chain = Promise.resolve();

  /**
   * @param {object} deps
   * @param {import('./ports/IEarnRulesStore.mjs').IEarnRulesStore} deps.store
   * @param {() => Date} deps.clock
   * @param {object} [deps.logger]
   */
  constructor({ store, clock, studyDay = ms => new Date(ms).toISOString().slice(0, 10), logger = console }) {
    if (!store) throw new Error('EarnRulesService requires store');
    if (typeof clock !== 'function') throw new Error('EarnRulesService requires clock');
    this.#studyDay = studyDay;
    this.#store = store;
    this.#clock = clock;
    this.#logger = logger;
  }

  /** The rules in force: the stored document, or the built-in default (revision 0). */
  get(day = this.#studyDay(this.#clock().getTime())) {
    return this.#resolve(doc => !doc.effectiveFrom || doc.effectiveFrom <= day);
  }

  async #latest() {
    const doc = await this.#store.read();
    return validateRuleset(doc ?? DEFAULT_RULESET);
  }

  /** Reconstruct the revision in force at the local start, even on a late first settlement. */
  async at(startMs) {
    const day = this.#studyDay(startMs);
    return this.#resolve(doc => (!doc.effectiveFrom || doc.effectiveFrom <= day)
      && (doc.revisedAt == null || Date.parse(doc.revisedAt) <= startMs));
  }

  async #resolve(available) {
    const current = await this.#latest();
    if (available(current)) return current;
    let revision = current.revision;
    for (const previous of (await this.history()).sort((a, b) => b.revision - a.revision)) {
      if (previous.revision >= revision) continue;
      if (previous.revision !== revision - 1) break;
      if (available(previous)) return validateRuleset(previous);
      revision = previous.revision;
    }
    if (revision !== 1) throw new Error('Missing earn rules history for study week');
    return validateRuleset(DEFAULT_RULESET);
  }

  /** The rules in force plus the vocabulary an editor needs (the rule kinds). */
  async describe({ scheduled = false } = {}) {
    return { ruleset: scheduled ? await this.#latest() : await this.get(), kinds: [...RULE_KINDS] };
  }

  async history() {
    return this.#store.history();
  }

  /**
   * Set or clear one learner's rates.
   * @param {{learnerId: string, patch: object, actorId: string}} args
   */
  async setUserOverride({ learnerId, patch, actorId }) {
    this.#requireActor(actorId);
    return this.#serialize(async () => {
      const current = await this.#latest();
      return this.#commit(current, withUserOverride(current, learnerId, patch ?? {}), actorId, { learnerId });
    });
  }

  /**
   * Replace the household rules. Learner overrides are kept unless the new
   * document names its own `users`; a kept override naming a removed rule is
   * refused by validation, so a rule cannot vanish under someone's rates.
   * The household makeup penalty is kept the same way: an editor that does
   * not know the block cannot wipe it; a document naming `makeup` (even null)
   * sets it. `awardsFrom` (the Monday gems and pearls start) likewise.
   */
  #candidate(current, doc, nextMonday) {
    if (nextMonday && !Number.isSafeInteger(doc?.baseRevision)) {
      throw new ValidationError('A base revision is required.', { code: 'BAD_REQUEST', field: 'baseRevision' });
    }
    if ((doc?.baseRevision != null && doc.baseRevision !== current.revision)
      || (nextMonday && doc.effectiveFrom !== nextMonday())) {
      throw new ValidationError('Earn rules or study week changed. Reload before saving.', { code: 'STALE_RULES', field: 'baseRevision' });
    }
    const makeup = Object.hasOwn(doc ?? {}, 'makeup') ? doc.makeup : current.makeup;
    const awardsFrom = Object.hasOwn(doc ?? {}, 'awardsFrom') ? doc.awardsFrom : current.awardsFrom;
    const gemLimits = awardsFrom ? doc?.gemLimits ?? current.gemLimits : [];
    const weeklyGoldFrom = awardsFrom ? current.weeklyGoldFrom : null;
    const candidate = validateRuleset({ weeklyGoldFrom, ...doc, gemLimits, users: doc?.users ?? current.users, makeup, awardsFrom,
      revision: current.revision, effectiveFrom: nextMonday ? doc.effectiveFrom : current.effectiveFrom });
    if (nextMonday) {
      const week = candidate.effectiveFrom;
      const guaranteed = candidate.gemLimits?.filter(policy => policy.from <= week).at(-1)?.draw?.guaranteed ?? [];
      const drawn = new Set(weeklyDraw({ week, rules: candidate }).map(contest => contest.id));
      if (guaranteed.some(id => !drawn.has(id))) {
        throw new ValidationError('Each guaranteed contest must be enabled.', { code: 'INVALID_EARN_RULES', field: 'gemLimits' });
      }
    }
    return candidate;
  }

  async preview({ doc, nextMonday }) {
    return this.#candidate(await this.#latest(), doc, nextMonday);
  }

  async replace({ doc, actorId, nextMonday }) {
    this.#requireActor(actorId);
    return this.#serialize(async () => {
      const current = await this.#latest();
      const next = this.#candidate(current, doc, nextMonday);
      return this.#commit(current, next, actorId, { rules: next.rules.length });
    });
  }

  #serialize(task) {
    const run = this.#chain.then(task);
    this.#chain = run.catch(() => {});
    return run;
  }

  #requireActor(actorId) {
    if (typeof actorId !== 'string' || !actorId) {
      throw new ValidationError('an actor is required to change earn rules', { code: 'ACTOR_REQUIRED', field: 'actorId' });
    }
  }

  async #commit(current, next, actorId, context) {
    const doc = {
      ...next,
      revision: current.revision + 1,
      revisedAt: this.#clock().toISOString(),
      revisedBy: actorId,
    };
    await this.#store.write(doc, { previous: current });
    this.#logger.info?.('economy.earn-rules.revised', { revision: doc.revision, revisedBy: actorId, ...context });
    return doc;
  }
}

export default EarnRulesService;
