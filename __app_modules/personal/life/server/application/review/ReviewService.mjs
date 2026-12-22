import {
  MAX_LOADS, MAX_REVIEWS, ReviewRuleError, applySave, completeFollowUp, followUpStatus, hasMemory, localDateIn, newReview, recordLoad, refKey,
  sealReview, zoneOf,
} from "../../domain/review/reviewRules.mjs";
import { bySlice, pickMoments, rankedPool } from "../../domain/review/reviewSelection.mjs";
import { presentReview, presentRow } from "./reviewPresenter.mjs";

const sourceOf = (ref) => (ref?.context === 'notes' ? 'notes' : ref?.source);

/**
 * The Review use cases. Every method takes the owner the API derived from the
 * session, { ownerKey, sub }, and works through a store built for that owner
 * key alone. A refusal is a thrown error with a `code`.
 *
 * Log lines written here carry counts and a ranking label only.
 */
export class ReviewService {
  #storeFor;
  #reader;
  #ranker;
  #newId;
  #random;
  #clock;
  #logger;

  /**
   * @param {Object} deps
   * @param {(ownerKey: string) => Object} deps.storeFor - builds an IReviewRepository for one owner
   * @param {Object} deps.candidateReader - ReviewCandidateReader
   * @param {Object} deps.ranker - ReviewRanker
   * @param {() => string} deps.newId
   * @param {() => number} deps.random
   * @param {{ now(): Date }} deps.clock
   * @param {Object} [deps.logger]
   */
  constructor({ storeFor, candidateReader, ranker, newId, random, clock, logger = null }) {
    this.#storeFor = storeFor;
    this.#reader = candidateReader;
    this.#ranker = ranker;
    this.#newId = newId;
    this.#random = random;
    this.#clock = clock;
    this.#logger = logger;
  }

  #today(doc) {
    return localDateIn(zoneOf(doc), this.#clock.now());
  }

  #present(doc) {
    return presentReview(doc, this.#today(doc));
  }

  /** A file in this owner's directory that names another owner is treated as absent. */
  #owned(owner, doc) {
    if (doc?.ownerKey !== owner.ownerKey) throw new ReviewRuleError('not_found');
    return doc;
  }

  /** A revision that is missing or not a whole number is a bad request, not a stale one. */
  #revision(revision) {
    if (!Number.isInteger(revision)) throw new ReviewRuleError('invalid', 'revision');
  }

  #change(owner, id, revision, mutate) {
    this.#revision(revision);
    const doc = this.#storeFor(owner.ownerKey).update(id, revision, (stored) => {
      this.#owned(owner, stored);
      mutate(stored);
    });
    return { review: this.#present(doc) };
  }

  #all(owner) {
    return this.#storeFor(owner.ownerKey).list().filter((doc) => doc.ownerKey === owner.ownerKey);
  }

  list(owner) {
    return this.#all(owner)
      .map((doc) => presentRow(doc, this.#today(doc)))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  /** Whether any of the owner's reviews has a follow-up that is due. */
  due(owner) {
    return this.#all(owner).some((doc) => followUpStatus(doc, this.#today(doc)).state === 'due');
  }

  create(owner, { question, period }) {
    const doc = newReview({ id: this.#newId(), ownerKey: owner.ownerKey, question, period, now: this.#clock.now() });
    const store = this.#storeFor(owner.ownerKey);
    if (store.list().length >= MAX_REVIEWS) throw new ReviewRuleError('review_limit');
    store.create(doc);
    return { review: this.#present(doc) };
  }

  async open(owner, { id }) {
    const doc = this.#owned(owner, this.#storeFor(owner.ownerKey).read(id));
    const unavailable = await this.#reader.unavailable({ ownerKey: owner.ownerKey, sub: owner.sub, materials: doc.materials ?? [] });
    return { review: this.#present(doc), unavailable, notes: this.#reader.notesAccess(owner.sub) };
  }

  save(owner, { id, revision, patch }) {
    return this.#change(owner, id, revision, (doc) => applySave(doc, patch, { now: this.#clock.now() }));
  }

  /**
   * One step 2 load. Nothing is read from the person's records, and no model
   * is asked, until the review holds a memory response. The write at the end
   * carries the revision the caller loaded, so a save that landed in between
   * makes this load fail and leaves the file as that save wrote it.
   */
  async moments(owner, { id, revision }) {
    this.#revision(revision);
    const doc = this.#owned(owner, this.#storeFor(owner.ownerKey).read(id));
    if (doc.status !== 'draft') throw new ReviewRuleError('sealed');
    if (!hasMemory(doc)) throw new ReviewRuleError('baseline_required');
    if (doc.revision !== revision) throw new ReviewRuleError('stale_revision');
    if ((doc.loads ?? []).length >= MAX_LOADS) throw new ReviewRuleError('load_limit');

    const { candidates, coverage, notes } = await this.#reader.read({ ownerKey: owner.ownerKey, sub: owner.sub, period: doc.period });
    const held = new Set((doc.materials ?? []).map((material) => refKey(material.ref)));
    const fresh = candidates.filter((candidate) => !held.has(refKey(candidate.ref)));
    const slices = bySlice(fresh, doc.period);
    const ranked = await this.#ranker.rank(doc.question, rankedPool(slices, this.#random));
    const picked = pickMoments({
      slices,
      ranks: ranked?.ranks ?? null,
      shownSources: new Set((doc.materials ?? []).map((material) => sourceOf(material.ref))),
      random: this.#random,
    });
    const ranking = ranked ? 'model' : 'fallback';

    const result = this.#change(owner, id, revision, (stored) => recordLoad(stored, {
      shown: picked.map(({ candidate, pickedBy }) => ({ ref: candidate.ref, label: candidate.caption, pickedBy })),
      coverage,
      load: { ranking, model: ranked?.model ?? null },
    }, { now: this.#clock.now() }));

    this.#logger?.info?.('life.review.moments-loaded', { candidates: fresh.length, shown: picked.length, ranking });
    return { ...result, shown: picked.length, ranking, notes };
  }

  seal(owner, { id, revision }) {
    return this.#change(owner, id, revision, (doc) => sealReview(doc, { now: this.#clock.now() }));
  }

  followUp(owner, { id, revision, answers }) {
    return this.#change(owner, id, revision, (doc) => completeFollowUp(doc, answers, { now: this.#clock.now() }));
  }
}
