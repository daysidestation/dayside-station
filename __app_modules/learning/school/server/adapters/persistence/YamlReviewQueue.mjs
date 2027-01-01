/**
 * YAML persistence for the parent review queue (spec §7.3).
 *
 *   <dataDir>/household/school/runtime/review/{sessionId}.yml            (live — has unresolved items)
 *   <dataDir>/household/school/runtime/review/{sessionId}.settled.yml    (every item resolved)
 *
 * One file per session, so a queue read for a session that has just been
 * submitted costs one read, and a corrupt file isolates to the one piece of work
 * it describes. Dumb storage: what belongs in the queue and what a verdict means
 * are the submission use case's business.
 *
 * A session's items live under EXACTLY ONE of the two names at a time.
 * `resolve` renames live -> settled the moment zero items remain unresolved,
 * so `listPending`'s household-wide scan never has to open a file that
 * cannot possibly contribute a pending row. `enqueue` renames settled -> live
 * when new, unresolved items land on an already-settled session (the scan
 * bridge can re-open one: a re-fed card can surface a fresh ambiguous row on
 * a session that was previously fully cleared). Grading needs one verified
 * copy. A restart between publication and removal can leave both names.
 * Legacy .yaml files keep their extension.
 */
import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';
import { IReviewQueue } from "../../application/ports/IReviewQueue.mjs";
import { readSchoolRecord } from './readSchoolRecord.mjs';
import {
  deleteFileStrict, fileSignature, getLinkStatsIfPresent, getStats, loadYamlForUpdate, readDirectory, readTextFromPath, writeFileAtomic,
} from '#system/utils/FileIO.mjs';

const SESSION_ID_RE = /^[a-z0-9][a-z0-9_-]*$/i;
const YAML_FILE_RE = /\.(yml|yaml)$/;
const SETTLED_FILE_RE = /\.settled\.(yml|yaml)$/;

const VERDICTS = new Set(['correct', 'incorrect', 'void']);
const dumpYaml = (value) => yaml.dump(value, { indent: 2, lineWidth: -1, noRefs: true });
const isSafeSessionId = (id) => typeof id === 'string' && SESSION_ID_RE.test(id);

const validQueue = (items, sessionId) => Array.isArray(items)
      && items.every(item => item?.sessionId === sessionId && typeof item.itemId === 'string' && item.itemId
        && (item.verdict == null || VERDICTS.has(item.verdict)))
      && new Set(items.map(item => item.itemId)).size === items.length;

// A crash can leave both names between writing the next state and retiring the
// previous one. Recognize only transitions the writer itself can produce.
function completedTransition(live, settled) {
  if (!live.length || !settled.length || !settled.every(row => row.verdict)) return;
  if (isDeepStrictEqual(live, settled)) return 'settled';
  const pending = live.filter(row => !row.verdict);
  if (!pending.length) return;
  if (live.length > settled.length && isDeepStrictEqual(live.slice(0, settled.length), settled)) return 'live';
  if (live.length !== settled.length || pending.length !== 1) return;

  const index = live.indexOf(pending[0]);
  const expected = { ...pending[0] };
  for (const key of ['note', 'internalNote', 'gradedBy', 'gradedAt']) {
    if (expected[key] != null && !isDeepStrictEqual(expected[key], settled[index][key])) return;
  }
  for (const key of ['verdict', 'gradedBy', 'gradedAt', 'note', 'internalNote']) {
    if (Object.hasOwn(settled[index], key)) expected[key] = settled[index][key];
  }
  if (typeof settled[index].gradedAt !== 'string' || !Number.isFinite(Date.parse(settled[index].gradedAt))) return;
  const next = [...live];
  next[index] = expected;
  if (isDeepStrictEqual(next, settled)) return 'settled';
}

export class YamlReviewQueue extends IReviewQueue {
  #configService;
  #logger;
  #writeChain = Promise.resolve();
  // file path -> { signature, items }. `listPending` (the teacher day, every
  // status-board refresh) and `listForLearner` re-read the queue's files
  // synchronously on every call; a file is now parsed again only when its
  // signature (mtime, size, inode) changes, and callers get clones.
  #parsed = new Map();

  constructor(config = {}) {
    super();
    if (!config.configService || typeof config.configService.getHouseholdPath !== 'function') {
      throw new Error('YamlReviewQueue: configService with getHouseholdPath() is required');
    }
    this.#configService = config.configService;
    this.#logger = config.logger || console;
  }

  #root() { return this.#configService.getHouseholdPath('school/runtime/review'); }

  #base(sessionId, settled) {
    return path.join(this.#root(), settled ? `${sessionId}.settled` : sessionId);
  }

  #files(sessionId) {
    const live = this.#base(sessionId, false);
    const settled = this.#base(sessionId, true);
    return [live + '.yml', live + '.yaml', settled + '.yml', settled + '.yaml'];
  }

  #readFile(file) {
    const signature = fileSignature(file);
    const cached = signature ? this.#parsed.get(file) : null;
    if (cached && cached.signature === signature) return structuredClone(cached.items);
    const items = this.#parseFile(file);
    if (signature && items !== null) this.#parsed.set(file, { signature, items: structuredClone(items) });
    else this.#parsed.delete(file);
    return items;
  }

  #parseFile(file) {
    // `null` means "no queue file here", which callers treat as nothing pending.
    // A corrupt file answering the same way would hide work waiting on a
    // grown-up, so absent stays quiet and unreadable is reported.
    let text;
    try {
      text = readTextFromPath(file);
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        this.#logger.error?.('school.review-queue.unreadable', { file: path.basename(file), code: err?.code });
      }
      return null;
    }
    try {
      const raw = yaml.load(text);
      return Array.isArray(raw) ? raw.filter((i) => i && typeof i === 'object' && !Array.isArray(i)) : [];
    } catch {
      this.#logger.error?.('school.review-queue.corrupt', { file: path.basename(file), code: 'YAML_MALFORMED' });
      return null;
    }
  }

  #conflict(paths) {
    const files = paths.map(file => path.basename(file));
    const message = `Multiple review queues in school/runtime/review (${files.join(', ')}). `
      + 'Back up all copies and reconcile the answers and verdicts into one verified file before grading.';
    this.#logger.error?.('school.review-queue.conflict', { files, message });
    return Object.assign(new Error(message), { code: 'REVIEW_QUEUE_CONFLICT' });
  }

  #sessionFile(sessionId, { forUpdate = false } = {}) {
    const copies = readSchoolRecord('review queue files', () =>
      this.#files(sessionId).filter(file => getLinkStatsIfPresent(file)));
    if (copies.length < 2) return copies[0];
    const [live, settled] = copies;
    if (copies.length === 2 && !SETTLED_FILE_RE.test(live) && SETTLED_FILE_RE.test(settled)
        && path.extname(live) === path.extname(settled) && copies.every(file => getLinkStatsIfPresent(file)?.isFile())) {
      let state;
      try {
        const read = file => loadYamlForUpdate(file, items => validQueue(items, sessionId)).value;
        state = completedTransition(read(live), read(settled));
      } catch { /* An incomplete comparison is a conflict. Never guess by mtime. */ }
      if (state) {
        const active = state === 'live' ? live : settled;
        if (forUpdate) deleteFileStrict(active === live ? settled : live);
        return active;
      }
    }
    throw this.#conflict(copies);
  }

  // The display path can skip damaged rows or use a cached parse. A write
  // must read the complete, current copy and refuse an ambiguous transition.
  #readForUpdate(sessionId) {
    const valid = items => validQueue(items, sessionId);
    const file = this.#sessionFile(sessionId, { forUpdate: true });
    if (!file) return { file: null, value: [] };
    const current = readSchoolRecord(path.basename(file), () => loadYamlForUpdate(file, valid));
    if (!current.found) throw new Error('Review queue changed during update. Reload before grading.');
    return current;
  }

  #write(sessionId, items, previous) {
    const settled = items.length > 0 && items.every((i) => i.verdict);
    const target = this.#base(sessionId, settled) + (previous ? path.extname(previous) : '.yml');
    writeFileAtomic(target, dumpYaml(items), { preserveMode: true });
    if (previous && previous !== target) deleteFileStrict(previous);
    return items;
  }

  #enqueueWrite(run) {
    const queued = this.#writeChain.then(run);
    this.#writeChain = queued.catch(() => {});
    return queued;
  }

  /** @inheritdoc */
  async enqueue(items) {
    const incoming = (Array.isArray(items) ? items : []).filter(
      (i) => i && typeof i === 'object' && isSafeSessionId(i.sessionId) && typeof i.itemId === 'string' && i.itemId,
    );
    if (!incoming.length) return [];
    if (incoming.some(item => item.verdict != null && !VERDICTS.has(item.verdict))) {
      throw new Error('YamlReviewQueue: invalid initial verdict');
    }
    const sessionId = incoming[0].sessionId;
    if (incoming.some((i) => i.sessionId !== sessionId)) {
      throw new Error('YamlReviewQueue: enqueue takes items from one session at a time');
    }
    return this.#enqueueWrite(() => {
      const { file, value: merged } = this.#readForUpdate(sessionId);
      incoming.forEach((item) => {
        const at = merged.findIndex((e) => e.itemId === item.itemId);
        if (at === -1) {
          merged.push({
            verdict: null, gradedBy: null, gradedAt: null, note: null, internalNote: null, ...item,
          });
          return;
        }
        // A re-submission must not un-mark what a grown-up already marked.
        if (merged[at].verdict) return;
        merged[at] = { ...merged[at], ...item };
      });
      return this.#write(sessionId, merged, file);
    });
  }

  /** @inheritdoc */
  async listForSession(sessionId) {
    if (!isSafeSessionId(sessionId)) return [];
    const file = this.#sessionFile(sessionId);
    return file ? this.#readFile(file) ?? [] : [];
  }

  /** @inheritdoc */
  async resolve({
    sessionId, itemId, verdict, gradedBy = null, note = null, internalNote = null, at,
  } = {}) {
    if (!isSafeSessionId(sessionId)) return null;
    // `void` ("not markable from the evidence") is a resolution like the other
    // two as far as this store is concerned: it is truthy, so `#write` below
    // files the session as settled once every row has one, and `listPending`
    // stops offering it. What the verdict MEANS — that the question leaves the
    // score's denominator — is the grading use case's business, not storage's.
    if (!VERDICTS.has(verdict)) {
      throw new Error(`YamlReviewQueue: verdict must be correct|incorrect|void, got: ${verdict}`);
    }
    if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) {
      throw new Error('YamlReviewQueue: resolve requires an ISO-8601 `at`');
    }
    return this.#enqueueWrite(() => {
      const { file, value: items } = this.#readForUpdate(sessionId);
      const index = items.findIndex((i) => i.itemId === itemId);
      if (index === -1) return null;
      // A note is what the parent wants the child to read; `internalNote` is
      // the record-only twin (never printed — see IReviewQueue.mjs). Both
      // keep whatever was written before when re-marking arrives without
      // one: changing a verdict is not a reason to throw away either
      // sentence.
      const written = typeof note === 'string' && note.trim() ? note.trim() : null;
      const writtenInternal = typeof internalNote === 'string' && internalNote.trim() ? internalNote.trim() : null;
      const resolved = {
        ...items[index], verdict, gradedBy, gradedAt: at,
        note: written ?? items[index].note ?? null,
        internalNote: writtenInternal ?? items[index].internalNote ?? null,
      };
      items[index] = resolved;
      this.#write(sessionId, items, file);
      return resolved;
    });
  }

  /**
   * @inheritdoc
   *
   * A learner's own review files are not day-bucketed the way work sessions
   * are (`YamlWorkSessionDatastore`'s `{YYYY-MM-DD}/{sessionId}/` layout) —
   * this store is flat, one file per session, forever. So "windowed to the
   * last 60 days" is expressed against each FILE's own mtime rather than a
   * day-directory listing: a session's review file stops being written the
   * moment every item on it is resolved, so its mtime IS the date of the
   * last verdict recorded against it. A file untouched in the window is
   * skipped WITHOUT opening it — the whole point of bounding this scan, since
   * the review directory only ever grows across a household's lifetime.
   */
  async listForLearner(learnerId, { limit = 20, maxAgeDays = 60 } = {}) {
    if (typeof learnerId !== 'string' || !learnerId.trim()) return [];
    let entries;
    try {
      entries = readDirectory(this.#root(), { withFileTypes: true });
    } catch {
      return [];
    }
    const sessionIds = new Set();
    entries.forEach((entry) => {
      if (!entry.isFile() || !YAML_FILE_RE.test(entry.name)) return;
      const sessionId = entry.name.replace(SETTLED_FILE_RE, '').replace(YAML_FILE_RE, '');
      if (isSafeSessionId(sessionId)) sessionIds.add(sessionId);
    });

    const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    const collected = [];
    for (const sessionId of sessionIds) {
      let file;
      try {
        file = this.#sessionFile(sessionId);
      } catch (error) {
        // Never show a disputed grade. Other sessions are independent.
        if (error.code === 'REVIEW_QUEUE_CONFLICT') continue;
        throw error;
      }
      if (!file || getStats(file)?.mtimeMs < cutoffMs) continue;
      (this.#readFile(file) ?? [])
        .filter((item) => item && item.learnerId === learnerId
          && (item.verdict === 'correct' || item.verdict === 'incorrect'))
        .forEach((item) => collected.push(item));
    }

    return collected
      .sort((a, b) => String(b.gradedAt ?? '').localeCompare(String(a.gradedAt ?? '')))
      .slice(0, limit);
  }

  /** @inheritdoc */
  async listPending() {
    let names;
    try {
      names = readDirectory(this.#root());
    } catch {
      return [];
    }
    const files = names
      // A `.settled.yml` file has zero unresolved items by construction (see
      // `#write`) — skip it without opening it, so a household's backlog of
      // long-cleared sessions never costs a read here.
      .filter((n) => YAML_FILE_RE.test(n) && !SETTLED_FILE_RE.test(n))
      .filter((n) => isSafeSessionId(n.replace(YAML_FILE_RE, '')))
      .sort();
    const present = new Set(names);
    const perSession = files.map(name => {
      // Keep pending work visible. Opening this session for grading requires
      // reconciliation if an interrupted transition left two copies.
      const copies = this.#files(name.replace(YAML_FILE_RE, '')).filter(file => present.has(path.basename(file)));
      if (copies.length > 1) {
        try { return this.#readFile(this.#sessionFile(name.replace(YAML_FILE_RE, ''))); }
        catch (error) { if (error.code !== 'REVIEW_QUEUE_CONFLICT') throw error; }
      }
      return this.#readFile(path.join(this.#root(), name));
    });
    return perSession.flat().filter((i) => i && !i.verdict);
  }
}

export default YamlReviewQueue;
