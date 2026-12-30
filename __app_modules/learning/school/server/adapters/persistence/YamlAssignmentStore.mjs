/**
 * YAML persistence for per-learner curriculum assignments (spec §7.2).
 *
 *   <dataDir>/household/school/plans/learners/{learnerId}.yml
 *
 * Parent-editable by design: this is the one School file a grown-up is expected
 * to open in a text editor, so it is a flat, obvious mapping and the reader is
 * forgiving about shape (`../../../2_domains/school/planner.mjs` normalises the
 * entries). Dumb storage — nothing here knows what a course is.
 */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import path from 'path';
import yaml from 'js-yaml';
import { schoolYamlParseCache } from './yamlParseCache.mjs';
import { IAssignmentStore } from "../../application/ports/IAssignmentStore.mjs";
import { DomainInvariantError } from '#domains/core/errors/index.mjs';
import { canonicalizeProgramPolicy } from "../../domain/flashcards/index.mjs";
import { readDirectoryAsync, readTextFromPathAsync, writeFileAtomic } from '#system/utils/FileIO.mjs';

// One flat segment starting alphanumeric: "..", "/", and hidden names cannot
// match, which is what keeps traversal out (same guard as the sibling stores).
const LEARNER_ID_RE = /^[a-z0-9][a-z0-9_-]*$/i;
const YAML_FILE_RE = /\.(yml|yaml)$/;

const dumpYaml = (value) => yaml.dump(value, { indent: 2, lineWidth: -1, noRefs: true });
const isSafeLearnerId = (id) => typeof id === 'string' && LEARNER_ID_RE.test(id);

// The persistence shape never mixes shorthand course ids with enrollment
// records. The application contract remains compatible while its callers are
// retired gradually: strings are normalized at the storage boundary.
const normalizeEnrollment = (value) => (
  typeof value === 'string' ? { courseId: value } : value
);
const toDomainRecord = (raw, learnerId) => ({
  learnerId: typeof raw?.learnerId === 'string' ? raw.learnerId : learnerId,
  courses: (Array.isArray(raw?.enrollments) ? raw.enrollments : raw?.courses ?? []).map(normalizeEnrollment),
  units: Array.isArray(raw?.standaloneWork) ? raw.standaloneWork : raw?.units ?? [],
  // A pre-rename `policy.mode: word-ladder` reads as `card-ladder` (the file is not rewritten).
  programs: Array.isArray(raw?.programs) ? raw.programs.map(canonicalizeProgramPolicy) : [],
  updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
  assignedBy: typeof raw?.assignedBy === 'string' ? raw.assignedBy : null,
});

/** What was planned and by whom, without when: two puts of one change compare equal. */
const planOf = (stored) => {
  const { learnerId, courses, units, programs, assignedBy } = toDomainRecord(stored, null);
  return JSON.parse(JSON.stringify({ learnerId, courses, units, programs, assignedBy }));
};

/** The plan change a current file carries when the history has no entry for it yet. */
const unrecordedChange = (raw, entries) => {
  const change = raw?.change;
  if (typeof change?.id !== 'string' || typeof change?.recordedAt !== 'string') return null;
  if (entries.some((entry) => entry?.changeId === change.id)) return null;
  const { change: _change, ...plan } = raw;
  return { ...plan, recordedAt: change.recordedAt, changeId: change.id };
};

export class YamlAssignmentStore extends IAssignmentStore {
  #configService;
  #logger;
  #newChangeId;
  #writeChain = Promise.resolve();

  // Same posture as YamlSchoolDatastore#readAttemptShard: missing and corrupt
  // are different answers, and ONLY corrupt is remembered here — per
  // learnerId, current-file and history-file are tracked separately since a
  // learner can have one broken without the other. A read that comes back
  // clean clears the flag, so an admin fixing the file by hand un-wedges the
  // next put() without a restart.
  #corruptCurrent = new Set();
  #corruptHistory = new Set();

  /**
   * @param {Object} config
   * @param {(learnerId: string) => string} [config.newChangeId] names a plan change; unlike every other of that learner
   */
  constructor(config = {}) {
    super();
    if (!config.configService || typeof config.configService.getHouseholdPath !== 'function') {
      throw new Error('YamlAssignmentStore: configService with getHouseholdPath() is required');
    }
    this.#configService = config.configService;
    this.#logger = config.logger || console;
    this.#newChangeId = config.newChangeId ?? (() => randomUUID());
  }

  #root() { return this.#configService.getHouseholdPath('school/plans/learners'); }

  #fileFor(learnerId) { return path.join(this.#root(), `${learnerId}.yml`); }

  // History lives one level up, alongside (not inside) the current-state
  // Plans are current intent; their immutable change history is separate evidence.
  #historyRoot() { return this.#configService.getHouseholdPath('school/records/plans/learners'); }

  #historyFileFor(learnerId) { return path.join(this.#historyRoot(), `${learnerId}.yml`); }

  /**
   * Read + parse the history file, tracking corrupt-vs-missing in
   * `#corruptHistory` (read for its SIDE EFFECT by `put`, below, before it
   * decides whether an append is safe). Missing is quiet; an existing but
   * unparseable file logs `school.assignments.history-corrupt` and answers
   * `[]` to any caller that only wants to read — the refusal to WRITE lives
   * in `put`, not here.
   */
  async #readHistory(learnerId) {
    const [entries, raw] = [await this.#readHistoryRows(learnerId), await this.#readRaw(learnerId)];
    const missing = this.#corruptHistory.has(learnerId) ? null : unrecordedChange(raw, entries);
    // toDomainRecord only knows the current-state shape (learnerId/courses/
    // units/updatedAt/assignedBy) — a history entry additionally carries
    // `recordedAt` (when THIS entry became current), which must survive the
    // read or GetReportCard's period-window filter and the admin activity
    // trail (school.mjs, `h.recordedAt`) silently see nothing.
    return [...entries, ...(missing ? [missing] : [])].map((entry) => ({
      ...toDomainRecord(entry, learnerId),
      recordedAt: typeof entry?.recordedAt === 'string' ? entry.recordedAt : null,
    }));
  }

  /** The history rows as stored. */
  async #readHistoryRows(learnerId) {
    let text;
    try {
      text = await readTextFromPathAsync(this.#historyFileFor(learnerId));
    } catch (err) {
      if (err?.code === 'ENOENT') { this.#corruptHistory.delete(learnerId); return []; }
      this.#markHistoryCorrupt(learnerId);
      return [];
    }
    try {
      const raw = yaml.load(text);
      if (!Array.isArray(raw)) { this.#markHistoryCorrupt(learnerId); return []; }
      this.#corruptHistory.delete(learnerId);
      return raw;
    } catch {
      this.#markHistoryCorrupt(learnerId);
      return [];
    }
  }

  #markHistoryCorrupt(learnerId) {
    this.#corruptHistory.add(learnerId);
    this.#logger.error?.('school.assignments.history-corrupt', { learnerId, file: this.#historyFileFor(learnerId) });
  }

  /**
   * Read + parse the current-state file, tracking corrupt-vs-missing in
   * `#corruptCurrent` (same reasoning as `#readHistory`). An admin mid-edit
   * or an absent file both answer `null` to `get()` — that half of the
   * contract is unchanged — but only the unparseable case is remembered as
   * "corrupt", which is what lets `put` refuse to clobber it.
   */
  async #read(learnerId) {
    const raw = await this.#readRaw(learnerId);
    return raw ? toDomainRecord(raw, learnerId) : null;
  }

  /** The current file's mapping as stored, or null (absent or corrupt; see `#corruptCurrent`). */
  async #readRaw(learnerId) {
    // Read through School's parse cache: the board's one-learner re-read asks
    // for this file about sixteen times (every projection, launcher and
    // gate). A read or parse failure is never kept, so it is answered as
    // before on every call.
    let raw;
    try {
      raw = await schoolYamlParseCache.read(this.#fileFor(learnerId));
    } catch (err) {
      if (err?.code === 'ENOENT') { this.#corruptCurrent.delete(learnerId); return null; }
      this.#markCurrentCorrupt(learnerId);
      return null;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      this.#markCurrentCorrupt(learnerId);
      return null;
    }
    this.#corruptCurrent.delete(learnerId);
    return raw;
  }

  #markCurrentCorrupt(learnerId) {
    this.#corruptCurrent.add(learnerId);
    this.#logger.error?.('school.assignments.file-corrupt', { learnerId, file: this.#fileFor(learnerId) });
  }

  /** Atomically replace a YAML file: write beside it, then rename over it. */
  async #writeYamlAtomic(filePath, content) {
    writeFileAtomic(filePath, dumpYaml(content));
  }

  /** @inheritdoc */
  async get(learnerId) {
    if (!isSafeLearnerId(learnerId)) return null;
    return this.#read(learnerId);
  }

  /** Synchronous read port for the synchronous language-study service. */
  readProgramEnrollment(learnerId, corpusId) {
    if (!isSafeLearnerId(learnerId)) return null;
    try {
      const raw = schoolYamlParseCache.readSync(this.#fileFor(learnerId));
      const found = (Array.isArray(raw?.programs) ? raw.programs : [])
        .find((entry) => entry?.corpusId === corpusId) ?? null;
      return found ? canonicalizeProgramPolicy(found) : null;
    } catch { return null; }
  }

  /** @inheritdoc */
  async put(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('YamlAssignmentStore: record must be a mapping');
    }
    const { learnerId } = record;
    if (!isSafeLearnerId(learnerId)) throw new Error(`YamlAssignmentStore: unsafe learnerId: ${learnerId}`);
    const stored = {
      learnerId,
      enrollments: (Array.isArray(record.courses) ? record.courses : []).map(normalizeEnrollment),
      standaloneWork: Array.isArray(record.units) ? record.units : [],
      programs: Array.isArray(record.programs) ? record.programs : [],
      // WHO changed the plan. The write is adult-only (SetAssignments), and the
      // record is the only place that fact survives — a plan that changed with
      // nobody's name on it is a plan nobody can ask about.
      assignedBy: typeof record.assignedBy === 'string' && record.assignedBy ? record.assignedBy : null,
      updatedAt: record.updatedAt ?? null,
    };
    const queued = this.#writeChain.then(async () => {
      // Freshest corruption check right before writing — inside the queued
      // task, not before it, so a put queued behind another learner's write
      // still sees the file state at the moment it actually runs.
      const current = await this.#readRaw(learnerId);
      if (this.#corruptCurrent.has(learnerId)) {
        throw new DomainInvariantError(
          `assignment file for learner '${learnerId}' is corrupt — refusing to overwrite it`,
          { code: 'ASSIGNMENTS_CORRUPT', details: { learnerId, file: this.#fileFor(learnerId) } },
        );
      }
      const history = await this.#readHistoryRows(learnerId);
      if (this.#corruptHistory.has(learnerId)) {
        throw new DomainInvariantError(
          `assignment history for learner '${learnerId}' is corrupt — refusing to overwrite it`,
          { code: 'ASSIGNMENTS_CORRUPT', details: { learnerId, file: this.#historyFileFor(learnerId) } },
        );
      }
      // Two files, two writes: the second can fail after the first landed. The
      // current file therefore carries the change's id and time (`change`), and
      // the history entry repeats the id. A change whose entry is missing is
      // still listed by `history()`, and the next put writes that entry first.
      const missing = unrecordedChange(current, history);
      if (missing) {
        history.push(missing);
        await this.#writeYamlAtomic(this.#historyFileFor(learnerId), history);
        // The same plan put again is the retry of that change, now complete.
        if (isDeepStrictEqual(planOf(current), planOf(stored))) return toDomainRecord(current, learnerId);
      }
      const change = { id: this.#newChangeId(learnerId), recordedAt: stored.updatedAt ?? new Date().toISOString() };
      await this.#writeYamlAtomic(this.#fileFor(learnerId), { ...stored, change });
      history.push({ ...stored, recordedAt: change.recordedAt, changeId: change.id });
      await this.#writeYamlAtomic(this.#historyFileFor(learnerId), history);
      return toDomainRecord(stored, learnerId);
    });
    this.#writeChain = queued.catch(() => {});
    return queued;
  }

  /** @inheritdoc */
  async history(learnerId) {
    if (!isSafeLearnerId(learnerId)) return [];
    return this.#readHistory(learnerId);
  }

  /** @inheritdoc */
  async list() {
    let names;
    try {
      names = await readDirectoryAsync(this.#root());
    } catch {
      return [];
    }
    const ids = names
      .filter((n) => YAML_FILE_RE.test(n))
      .map((n) => n.replace(YAML_FILE_RE, ''))
      .filter(isSafeLearnerId)
      .sort();
    const records = await Promise.all(ids.map((id) => this.#read(id)));
    return records.filter(Boolean);
  }
}

export default YamlAssignmentStore;
