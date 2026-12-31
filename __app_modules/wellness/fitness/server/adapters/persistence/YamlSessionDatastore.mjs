import { takeTurns } from '#system/utils/takeTurns.mjs';
/**
 * YamlSessionDatastore - YAML-based session persistence
 *
 * Implements ISessionDatastore port for fitness session storage.
 * Sessions are stored at: household[-{id}]/fitness/log/{YYYY-MM-DD}/{sessionId}.yml
 * Screenshots at: {mediaRoot}/fitness/households/{id}/sessions/{YYYY-MM-DD}/{sessionId}/screenshots/
 * The shared folder of older versions is read when its owner is clear: see LegacySessionMedia.
 */
import { sportOf } from './activityFacts.mjs';
import { discarded, reconcileMemoEvents } from '../../domain/services/reconcileMemoEvents.mjs';
import path from 'path';
import moment from 'moment-timezone';
import {
  ensureDir,
  dirExists,
  loadYamlSafe,
  loadYaml,
  resolveYamlPath,
  loadYamlCachedEntry,
  saveYaml,
  saveYamlToPathAtomic,
  listYamlFiles,
  fileSignature,
  listDirsMatching,
  deleteYaml,
  deleteDir,
  deleteFile,
  removeEmptyDirectory,
  listFiles,
  fileExists,
  yamlExists,
  readBinary,
  writeBinaryAtomic,
  readFile,
  writeFile,
  getStats
} from '#system/utils/FileIO.mjs';
import { ISessionDatastore } from "../../application/ports/ISessionDatastore.mjs";
import { serializeSession } from "../../domain/entities/Session.mjs";
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ItemId } from "../../../../../../__capabilities/content-catalog/server/domain/value-objects/ItemId.mjs";
import { selectPrimaryMedia, selectPrimaryMediaSummary, buildSelectionConfig } from "../../domain-services-select-primary-media.mjs";
import { LegacySessionMedia } from "./LegacySessionMedia.mjs";
import { sessionMediaPaths } from "./sessionMediaPaths.mjs";
import { hydrateTimeline, dehydrateTimeline } from "./SessionTimelineCodec.mjs";
import { stampIntegrity } from "../../domain-services-session-integrity.mjs";
import { evaluateJunkSessionRecord } from "../../../shared/junkSession.mjs";
import { mergeStrengthRuns } from "../../domain/workout/strengthLog.mjs";

// ── Session list index (derived read cache) ──────────────────────────────
// The /sessions?since=Nd and /suggestions endpoints build per-session summaries
// by reading+parsing every session YAML in the window. That cost grows linearly
// with history. The index caches each day's computed summaries in a per-month
// JSON shard so a range query reads ~one shard per month instead of hundreds of
// YAML files. It lives in a sibling `_index/` dir (NOT inside the day folders) so
// writing it never disturbs the day-folder mtimes the staleness check relies on.
const INDEX_DIR_NAME = '_index';
// Journals of session merges that have not finished: fitness/log/_merge/{target}_{source}.yml
const MERGE_JOURNAL_DIR_NAME = '_merge';
// Bump when the cached summary shape changes — a mismatch is treated as empty
// (rebuilt on demand), so old shards never serve stale-shaped data.
// v4: primary-media selection became longest-wins (near-tie recency tiebreak),
//     so every cached list summary's title had to be re-derived.
// v5: media.primary carries the episode's description (Health's exercise rows).
// v6: each participant carries hrAvg (Health credits home sessions from it).
// v7: each participant carries isGuest (the show screen's per-rider episode badge).
// v8: junk sessions (shared/junkSession.mjs) are left out of the list.
// v9: media.items lists every video played (episode history credits each).
const INDEX_VERSION = 12; // Rows carry the sport and the activity link as plain facts.

/**
 * Derive session date from sessionId
 * @param {string} sessionId - YYYYMMDDHHmmss format
 * @returns {string|null} YYYY-MM-DD date string
 */
function deriveSessionDate(sessionId) {
  if (!sessionId) return null;
  // Defensive: strip any non-digit prefix (e.g. "fs_20260601192802") so the
  // date is always derived from the canonical 14-digit timestamp. Without this
  // a prefixed id slices to a bogus date and points at a non-existent dir.
  const digits = String(sessionId).replace(/\D/g, '');
  if (digits.length < 8) return null;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

/** The record to store: the session's projection with its timeline and v3 span in stored form. */
export function dehydrateSessionRecord(session) {
  if (typeof session?.getDurationMs !== 'function') return session;
  const record = serializeSession(session);
  if (record.session) record.session = storedSpanBlock(session);
  record.timeline = dehydrateTimeline(session.timeline);
  return record;
}

/**
 * The nested v3 `session` block to store. A session whose span was revised
 * (ended at a new time, merged) gets the revised sides rewritten from the root
 * span: local time text in the record's timezone, and the duration converted
 * from milliseconds to whole seconds. This is the only place that conversion
 * is made for storage. A side whose instant did not change keeps its stored
 * text, and a session whose span was not revised keeps the whole block.
 */
function storedSpanBlock(session) {
  const block = session.session;
  if (!session.spanRevised) return block;
  // Same timezone rule as the read in findById, so the text reads back to the same instant.
  const tz = typeof session.timezone === 'string' ? session.timezone : 'UTC';
  const next = { ...block };
  for (const [key, ms] of [['start', session.startTime], ['end', session.endTime]]) {
    if (!Number.isFinite(ms)) continue;
    const wholeSecond = Math.floor(ms / 1000) * 1000;
    if (parseToUnixMs(block[key], tz) === wholeSecond) continue;
    next[key] = moment.tz(wholeSecond, tz).format('YYYY-MM-DD HH:mm:ss');
  }
  const start = parseToUnixMs(next.start, tz);
  const end = parseToUnixMs(next.end, tz);
  if (start != null && end != null) next.duration_seconds = Math.max(0, Math.round((end - start) / 1000));
  else if (Number.isFinite(session.durationMs)) next.duration_seconds = Math.round(session.durationMs / 1000);
  return next;
}

/**
 * Parse timestamp to unix milliseconds
 * @param {unknown} value - Timestamp value (number or string)
 * @param {string} timezone - Timezone for parsing strings
 * @returns {number|null}
 */
function parseToUnixMs(value, timezone = 'UTC') {
  if (Number.isFinite(Number(value))) return Number(value);
  if (typeof value !== 'string') return null;
  const tz = timezone || 'UTC';
  const parsed = moment.tz(value, 'YYYY-MM-DD h:mm:ss a', tz);
  const ms = parsed?.valueOf?.();
  return Number.isFinite(ms) ? ms : null;
}

export class YamlSessionDatastore extends ISessionDatastore {
  #legacyMedia;
  #unlisted = new Map(); // session file no listing shows → what it was at its last signature

  /**
   * @param {Object} config
   * @param {Object} config.configService - ConfigService instance for path resolution
   * @param {string} config.mediaRoot - Base media directory
   */
  constructor(config) {
    super();
    if (!config.configService) throw new InfrastructureError('YamlSessionDatastore requires configService', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'configService'
      });
    this.configService = config.configService;
    this.mediaRoot = config.mediaRoot || path.join(process.cwd(), 'media');
    this.logger = config.logger || null;
    this.#legacyMedia = new LegacySessionMedia({
      mediaRoot: this.mediaRoot, configService: this.configService, logger: this.logger,
    });
  }

  // Server-owned delivery metadata, outside session/day files and browser saves.
  readTransportIncidents(householdId) {
    const file = path.join(this.configService.getHouseholdPath('fitness/log', householdId), '_transport', 'incidents.yml');
    return loadYaml(file) || { version: 1, incidents: {} };
  }

  writeTransportIncidents(householdId, records) {
    const file = path.join(this.configService.getHouseholdPath('fitness/log', householdId), '_transport', 'incidents.yml');
    saveYamlToPathAtomic(file, records, { durable: true });
  }

  /**
   * Get storage paths for a session
   * @param {string} sessionId
   * @param {string} householdId
   * @returns {{sessionDate: string, sessionsDir: string, sessionFilePath: string, screenshotsDir: string, captureDirs: string[], legacyMedia: Object|null}}
   */
  getStoragePaths(sessionId, householdId) {
    const sessionDate = deriveSessionDate(sessionId);
    if (!sessionDate) return null;

    // Defensive: derive every path component from the canonical digit id so a
    // prefixed id (e.g. "fs_20260601192802") resolves to the same dir/file as
    // the bare id. SessionService already sanitizes, this is belt-and-suspenders.
    const canonicalId = String(sessionId).replace(/\D/g, '');

    const sessionsDir = path.join(
      this.configService.getHouseholdPath('fitness/log', householdId),
      sessionDate
    );

    const sessionFilePath = path.join(sessionsDir, canonicalId);

    // The household is part of the media key: two households can hold the same
    // session ID. The frame manifest is stored beside the frames and not in the
    // session file: inline it is by far the largest thing in data/ (one measured
    // session was 294 lines of history and 90,849 lines of manifest).
    const household = householdId ?? this.configService.getDefaultHouseholdId?.() ?? 'default';
    const media = sessionMediaPaths(this.mediaRoot, household, sessionDate, canonicalId);
    const legacyMedia = this.#legacyMedia.ownedBy(sessionDate, canonicalId, household);

    return {
      canonicalId,
      household,
      sessionDate,
      sessionsDir,
      sessionFilePath,
      pendingMemoPath: path.join(path.dirname(sessionsDir), '_memo-review', canonicalId),
      // mediaDir, screenshotsDir, screenshotsRelativeBase, snapshotsFilePath and
      // trashDir (where a confirmed recap puts the frames): the place to write.
      ...media,
      // The shared folder of older versions, when this household is its only owner. Read only.
      legacyMedia,
      // Every folder that can hold this session's frames, the one to write to first.
      captureDirs: [media, legacyMedia].filter(Boolean).map((folder) => folder.screenshotsDir),
    };
  }

  /**
   * Save a session
   * @param {Object} session - Session entity or plain object
   * @param {string} householdId
   * @returns {Promise<void>}
   */
  async save(session, householdId, { durable = false } = {}) {
    const data = dehydrateSessionRecord(session);
    const paths = this.getStoragePaths(data.sessionId, householdId);
    if (!paths) throw new InfrastructureError('Invalid sessionId', {
        code: 'VALIDATION_ERROR'
      });

    return this.#enqueue(paths, () => this.#reconcileAndSave(data, paths, householdId, { durable }));
  }

  /**
   * Load a session, change it and save it as one step of the session's write
   * queue, so no other save of the same session can land between the read and
   * the write. `mutate` gets the record as `findById` returns it and returns
   * the session to store (or a falsy value to store nothing). It must not call
   * `save` or `update` for the same session: that would wait on itself.
   *
   * @param {string} sessionId
   * @param {string} householdId
   * @param {(record: Object|null) => Object|null|Promise<Object|null>} mutate
   * @param {Object} [options]
   * @param {boolean} [options.durable] Flush to disk before returning
   * @param {boolean} [options.create] Also call `mutate`, with null, when there is no such session
   * @returns {Promise<Object|null>} What `mutate` returned, or null when there is no such session
   */
  async update(sessionId, householdId, mutate, { durable = false, create = false } = {}) {
    const paths = this.getStoragePaths(sessionId, householdId);
    if (!paths) return null;
    return this.#enqueue(paths, async () => {
      const record = this.#read(paths);
      if (!record && !create) return null;
      const next = await mutate(record);
      if (!next) return null;
      this.#reconcileAndSave(dehydrateSessionRecord(next), paths, householdId, { durable });
      return next;
    });
  }

  // Runs inside the session's write queue. What the server holds in the stored
  // record and a whole-session save does not carry is put back before the write:
  // memo decisions, strength runs and the merged-from list.
  #reconcileAndSave(data, paths, householdId, { durable = false } = {}) {
    const existing = loadYamlCachedEntry(paths.sessionFilePath).value;
    const pending = existing ? null : loadYamlCachedEntry(paths.pendingMemoPath).value;
    const previous = existing ?? pending ?? {};
    const held = { ...data };
    const strength = mergeStrengthRuns(existing?.strength, data.strength);
    if (strength) held.strength = strength;
    const mergedFrom = [...new Set([...(existing?.metadata?.mergedFrom || []), ...(data.metadata?.mergedFrom || [])])];
    if (mergedFrom.length > 0) held.metadata = { ...(data.metadata || {}), mergedFrom };
    this.#saveUnlocked(reconcileMemoEvents(held, previous.metadata?.memoDecisions, previous), paths, householdId, { durable });
    // Only retire the pre-save journal after the durable session write.
    if (pending) deleteYaml(paths.pendingMemoPath);
  }

  // Finished instructor runs go through the same writer and per-session
  // queue as ordinary saves. A collision cannot replace a kiosk session.
  readCoached(id, householdId) {
    try {
      if (!/^\d{14}$/.test(id)) throw new Error('Invalid workout ID');
      const { sessionFilePath } = this.getStoragePaths(id, householdId);
      const path = resolveYamlPath(sessionFilePath);
      if (!path) return null;
      const row = loadYaml(path);
      if (!row || String(row.sessionId) !== id) throw new Error('Invalid workout record');
      return row;
    } catch (cause) {
      throw new InfrastructureError('Workout read failed', { cause });
    }
  }

  async saveCoached(session, householdId, current) {
    const data = dehydrateSessionRecord(session);
    const paths = this.getStoragePaths(data.sessionId, householdId);
    return this.#enqueue(paths, () => {
      if (this.readCoached(data.sessionId, householdId) || resolveYamlPath(paths.pendingMemoPath) || !current()) return false;
      this.#saveUnlocked(data, paths, householdId);
      return true;
    });
  }

  #writes = new Map();

  async #enqueue(paths, operation) {
    const key = paths.sessionFilePath;
    const pending = (this.#writes.get(key) || Promise.resolve()).then(operation, operation);
    this.#writes.set(key, pending);
    try {
      return await pending;
    } finally {
      if (this.#writes.get(key) === pending) this.#writes.delete(key);
    }
  }

  #saveUnlocked(data, paths, householdId, { durable = false } = {}) {
    ensureDir(paths.sessionsDir);

    // Split the frame manifest out to media before the session hits data/.
    // `snapshots` is destructured off a shallow copy so the caller's entity is
    // not mutated by having been saved.
    const { snapshots, ...unstamped } = data;
    // Integrity stamp (see sessionIntegrity.mjs). Home sessions autosave during
    // the workout, so a violation logs at debug; the stamp in the file is the
    // durable signal, recomputed on every save.
    const history = stampIntegrity(unstamped, new Date());
    if (history?.integrity) {
      this.logger?.debug?.('fitness.session.integrity_violation', {
        sessionId: data.sessionId,
        source: 'home',
        checks: history.integrity.violations.map(v => v.check),
      });
    }
    // Same predicate Session.toJSON uses to decide the field is worth emitting —
    // an empty captures array with an updatedAt still counts, so it must not be
    // dropped on the way to the sidecar.
    const hasManifest = !!snapshots
      && ((Array.isArray(snapshots.captures) && snapshots.captures.length > 0)
        || snapshots.updatedAt != null);
    if (hasManifest) saveYaml(paths.snapshotsFilePath, snapshots, durable ? { durable: true } : {});

    saveYaml(paths.sessionFilePath, history, { durable: durable || Boolean(history.metadata?.memoDecisions || history.metadata?.coaching) });
    this.#invalidateIndexDay(paths.sessionDate, householdId);
  }

  /**
   * Append a retroactive voice memo to a historical session's YAML.
   *
   * Writes to BOTH `summary.voiceMemos` (the read path's primary source)
   * and `timeline.events` (the fallback source) so the memo survives
   * regardless of which surface a later reader consults. This is a narrow
   * read-modify-write on the raw YAML — it intentionally skips the Session-
   * entity normalization path that `save()` uses, to avoid reshaping other
   * fields while adding a single memo.
   *
   * @param {string} sessionId
   * @param {string} householdId
   * @param {{ transcriptClean?: string, transcriptRaw?: string, durationSeconds?: number, createdAt?: string, memoId?: string }} memo
   * @returns {Promise<Object|null>} The appended memo, or null if session not found.
   */
  async appendVoiceMemo(sessionId, householdId, memo) {
    const paths = this.getStoragePaths(sessionId, householdId);
    if (!paths) return null;
    return this.#enqueue(paths, () => {
      const data = loadYamlCachedEntry(paths.sessionFilePath).value;
      if (!data || discarded(data.metadata?.memoDecisions?.[memo?.memoId])) return null;
      const appended = this.#appendUnlocked(data, memo);
      if (appended) this.#writeMemos(data, paths, householdId);
      return appended;
    });
  }

  memoDecision(sessionId, householdId, ref) {
    const paths = this.getStoragePaths(sessionId, householdId);
    if (!paths) return null;
    const data = loadYamlCachedEntry(paths.sessionFilePath).value ?? loadYamlCachedEntry(paths.pendingMemoPath).value;
    return data?.metadata?.memoDecisions?.[ref];
  }

  async reviewVoiceMemo(sessionId, householdId, { action, ref, nextRef, memo }) {
    const paths = this.getStoragePaths(sessionId, householdId);
    if (!paths) return { status: 404 };
    return this.#enqueue(paths, () => {
      // The service has verified artifact ownership. Do not create a phantom
      // workout while the browser is still below its first-save threshold.
      const existing = loadYamlCachedEntry(paths.sessionFilePath).value;
      const data = existing ?? loadYamlCachedEntry(paths.pendingMemoPath).value ?? {};
      data.metadata ??= {};
      const decisions = data.metadata.memoDecisions ??= {};
      const current = decisions[ref];
      const activeRef = action === 'delete' ? null : nextRef || ref;
      if (discarded(current)) {
        if (current.deleted && action === 'delete') return { ok: true, activeRef: null };
        if (action === 'replace' && current.replacedBy === nextRef && !discarded(decisions[nextRef])) {
          return { ok: true, activeRef };
        }
        return { status: 409 };
      }
      if (nextRef && (nextRef === ref || discarded(decisions[nextRef]) ||
          Object.values(decisions).some(d => d.replacedBy === nextRef))) return { status: 409 };
      if (activeRef && !this.#appendUnlocked(data, memo)) return { status: 409 };
      decisions[ref] = action === 'delete' ? { deleted: true }
        : action === 'replace' ? { replacedBy: nextRef } : { kept: true };
      if (existing) this.#writeMemos(data, paths, householdId);
      else saveYaml(paths.pendingMemoPath, reconcileMemoEvents(data, decisions), { durable: true });
      return { ok: true, activeRef };
    });
  }

  #writeMemos(data, paths, householdId) {
    const result = reconcileMemoEvents(data, data.metadata?.memoDecisions);
    saveYaml(paths.sessionFilePath, result, { durable: true });
    this.#invalidateIndexDay(paths.sessionDate, householdId);
  }

  #appendUnlocked(data, memo) {
    const transcript = memo?.transcriptClean || memo?.transcriptRaw || '';
    if (!transcript) return null;

    const canonicalMemo = {
      ...(memo.reviewPending ? { reviewPending: true } : {}),
      ...(memo.reviewReason ? { reviewReason: memo.reviewReason } : {}),
      transcript,
      durationSeconds: Number.isFinite(memo?.durationSeconds) ? memo.durationSeconds : 0,
      createdAt: memo?.createdAt || new Date().toISOString(),
      ...(memo?.memoId ? { memoId: String(memo.memoId) } : {}),
    };
    // A memo with no id is matched to its timeline event by time and text. Without the
    // same time on both, the summary is rebuilt with a second copy of the sentence.
    const eventAt = Date.now();
    if (!canonicalMemo.memoId) canonicalMemo.timestamp = eventAt;

    if (!data.summary || typeof data.summary !== 'object') data.summary = {};
    if (!Array.isArray(data.summary.voiceMemos)) data.summary.voiceMemos = [];

    // Idempotent by memoId. The retry worker can crash between appending a
    // recovered memo and marking its artifact done; when it comes back it must
    // find the memo already here rather than add a second copy of the same
    // sentence. A memo with no id keeps the old append-always behaviour.
    if (canonicalMemo.memoId) {
      const existing = data.summary.voiceMemos.find(
        (entry) => entry && String(entry.memoId) === canonicalMemo.memoId,
      );
      if (existing && data.timeline?.events?.some(e => e.type === 'voice_memo' &&
          e.data?.memoId === canonicalMemo.memoId)) return existing;
      if (!existing) data.summary.voiceMemos.push(canonicalMemo);
    } else {
      data.summary.voiceMemos.push(canonicalMemo);
    }

    if (!data.timeline || typeof data.timeline !== 'object') data.timeline = {};
    if (!Array.isArray(data.timeline.events)) data.timeline.events = [];
    data.timeline.events.push({
      type: 'voice_memo',
      timestamp: eventAt,
      data: {
        ...(canonicalMemo.reviewPending ? { reviewPending: true } : {}),
        ...(canonicalMemo.reviewReason ? { reviewReason: canonicalMemo.reviewReason } : {}),
        transcript: canonicalMemo.transcript,
        durationSeconds: canonicalMemo.durationSeconds,
        retroactive: true,
        ...(canonicalMemo.memoId ? { memoId: canonicalMemo.memoId } : {}),
      },
    });

    return canonicalMemo;
  }

  /**
   * Find session by ID
   * @param {string} sessionId
   * @param {string} householdId
   * @returns {Promise<Object|null>}
   */
  async findById(sessionId, householdId) {
    const paths = this.getStoragePaths(sessionId, householdId);
    if (!paths) return null;
    return this.#read(paths);
  }

  /** The stored record at `paths`, in the shape `findById` returns. */
  #read(paths) {
    const data = loadYamlSafe(paths.sessionFilePath);
    if (!data) return null;

    // Rehydrate the frame manifest from media so consumers (TimelapseFrameMapper,
    // YamlRecapSnapshotStore) see the same shape they always did. An inline
    // manifest wins: every session written before the split still carries one, and
    // those files are left alone until migrated.
    if (!data.snapshots) {
      const sidecar = loadManifest(paths);
      if (sidecar) data.snapshots = sidecar;
    }

    // Parse timestamps to unix ms for API compatibility
    // New v3 files use session.start/end; older files use root startTime/endTime
    const tz = typeof data.timezone === 'string' ? data.timezone : 'UTC';
    const startMs = parseToUnixMs(data.startTime, tz)
      || parseToUnixMs(data.session?.start, tz);
    const endMs = parseToUnixMs(data.endTime, tz)
      || parseToUnixMs(data.session?.end, tz);
    if (startMs != null) data.startTime = startMs;
    if (endMs != null) data.endTime = endMs;

    data.timeline = hydrateTimeline(data.timeline);

    // Derive durationMs from session block if missing at root
    if (data.durationMs == null && data.session?.duration_seconds != null) {
      data.durationMs = data.session.duration_seconds * 1000;
    }

    // Parse event timestamps (timeline.events)
    if (data.timeline?.events && Array.isArray(data.timeline.events)) {
      data.timeline.events = data.timeline.events.map(evt => {
        if (!evt || typeof evt !== 'object') return evt;
        const ts = parseToUnixMs(evt.timestamp, tz) || parseToUnixMs(evt.at, tz);
        if (ts == null) return evt;
        return { ...evt, timestamp: ts };
      });
    }

    // Parse event timestamps (root events with 'at' field from v3 format)
    if (Array.isArray(data.events)) {
      data.events = data.events.map(evt => {
        if (!evt || typeof evt !== 'object') return evt;
        const ts = parseToUnixMs(evt.at, tz) || parseToUnixMs(evt.timestamp, tz);
        if (ts == null) return evt;
        return { ...evt, timestamp: ts };
      });
    }

    // Compatibility: synthesize roster from v2 participants if missing
    if ((!Array.isArray(data.roster) || data.roster.length === 0) &&
        data.participants && typeof data.participants === 'object') {
      data.roster = synthesizeRosterFromParticipants(data.participants);
    }

    return data;
  }

  /**
   * List all dates that have sessions
   * @param {string} householdId
   * @returns {Promise<string[]>}
   */
  async listDates(householdId) {
    const sessionsRoot = this.configService.getHouseholdPath('fitness/log', householdId);

    return listDirsMatching(sessionsRoot, /^\d{4}-\d{2}-\d{2}$/)
      .sort()
      .reverse();
  }

  /**
   * Find sessions by date
   * @param {string} date - YYYY-MM-DD format
   * @param {string} householdId
   * @returns {Promise<Object[]>}
   */
  async findByDate(date, householdId) {
    const sessionsDir = path.join(
      this.configService.getHouseholdPath('fitness/log', householdId),
      date
    );

    if (!dirExists(sessionsDir)) return [];

    // Selection config (warmup / deprioritized labels) for re-deriving primary
    // media below — must match what the frontend detail view uses so the list
    // and detail agree. Best-effort: config-less selection still filters audio
    // and keys on played time.
    const fitnessCfg = this.configService.getHouseholdAppConfig?.(householdId, 'fitness');
    const selectionConfig = buildSelectionConfig(fitnessCfg?.content || fitnessCfg?.plex);

    const baseNames = listYamlFiles(sessionsDir);
    const sessions = [];

    const breathe = takeTurns();
    for (const baseName of baseNames) {
      await breathe();
      const basePath = path.join(sessionsDir, baseName);
      const data = loadYamlSafe(basePath);
      if (!data) continue;
      // A stray strap's few seconds of HR is not a workout — keep it out of
      // history (and everything built on this list). The file stays on disk.
      if (evaluateJunkSessionRecord(data).junk) continue;

      const tz = typeof data.timezone === 'string' ? data.timezone : 'UTC';
      const startTime = parseToUnixMs(data.startTime, tz)
        || parseToUnixMs(data.session?.start, tz);
      const endTime = parseToUnixMs(data.endTime, tz)
        || parseToUnixMs(data.session?.end, tz);

      // Derive durationMs: root field → session.duration_seconds → computed from timestamps
      const durationMs = Number.isFinite(Number(data.durationMs))
        ? Number(data.durationMs)
        : (data.session?.duration_seconds != null
            ? data.session.duration_seconds * 1000
            : (startTime && endTime ? Math.max(0, endTime - startTime) : null));

      const summary = data.summary;

      // Build participants — displayName + per-zone minutes (the momentum widget
      // credits active/warm/hot/fire and omits cool, so it needs the breakdown).
      const participants = {};
      for (const [slug, info] of Object.entries(data.participants || {})) {
        const p = summary?.participants?.[slug];
        participants[slug] = {
          displayName: info.display_name || slug,
          zoneMinutes: p?.zone_minutes || null,
          // PER-PARTICIPANT RINGS. Already computed and stored; it simply was
          // never surfaced, so the only ring figure the API exposed was the
          // session-wide `totalRings`. Summing a week per learner without this
          // would mean decoding every session's series — far too heavy for a
          // board that repaints every five minutes.
          //
          // `coins` is the pre-2026-08-26 name and is read until the migration
          // clears it (the retired rings migration). `?? null` distinguishes "no
          // ring data recorded" from a real zero.
          rings: p?.rings ?? p?.coins ?? null,
          // Average heart rate over the session — what the Health budget needs
          // to credit a workout Strava has not caught up with yet.
          hrAvg: Number.isFinite(Number(p?.hr_avg)) && Number(p.hr_avg) > 0 ? Number(p.hr_avg) : null,
          // Guests ride but never earn the household's per-episode badge.
          isGuest: info?.is_guest === true,
        };
      }

      // Build media from summary block: { primary, others }
      let media = null;
      const summaryMediaObjects = (summary?.media || []).filter(m => typeof m === 'object' && m !== null);
      if (summaryMediaObjects.length > 0) {
        // Re-derive primary from the played-time cascade rather than trusting a
        // stored `primary` flag — old sessions carry stale flags on the wrong
        // item (a bleed-over episode or a music track). Only correct a session
        // that HAD a flag: when none was ever set (all-audio, or a degenerate
        // title-less stub), keep the prior behavior and fall through to the
        // timeline-event derivation below rather than inventing a primary.
        const storedPrimary = summaryMediaObjects.find(m => m.primary);
        const primaryItem = storedPrimary
          ? (selectPrimaryMediaSummary(summaryMediaObjects, selectionConfig) || storedPrimary)
          : null;
        const formatMedia = (m) => {
          const source = ItemId.extractSource(m.contentId);
          return {
            contentId: ItemId.normalize(m.contentId, source),
            title: m.title,
            showTitle: m.showTitle,
            seasonTitle: m.seasonTitle,
            grandparentId: ItemId.normalize(m.grandparentId, source),
            parentId: ItemId.normalize(m.parentId, source),
          };
        };
        media = {
          primary: primaryItem ? formatMedia(primaryItem) : null,
          // Every video the session played — episode history credits each one
          // and caps riders' minutes at how long it ran.
          items: summaryMediaObjects
            // A video that never ran (opened and backed out of) is not "played".
            .filter(m => m.contentId && m.mediaType !== 'audio' && !(Number(m.durationMs) <= 0))
            .map(m => ({
              contentId: ItemId.normalize(m.contentId, ItemId.extractSource(m.contentId)),
              playedMs: m.durationMs != null && Number.isFinite(Number(m.durationMs)) ? Number(m.durationMs) : null,
              rings: m.rings != null && Number.isFinite(Number(m.rings)) ? Number(m.rings) : null,
            })),
        };
      }

      // Patch: if summary.media has null grandparentId/parentId, try filling from timeline events
      if (media?.primary && (!media.primary.grandparentId || !media.primary.parentId)) {
        const matchingEvt = (data.timeline?.events || []).find(e =>
          e.type === 'media' && e.data?.contentId && ItemId.normalize(e.data.contentId, ItemId.extractSource(e.data.contentId)) === media.primary.contentId
        );
        if (matchingEvt?.data) {
          const evtSource = ItemId.extractSource(matchingEvt.data.contentId);
          if (!media.primary.grandparentId && matchingEvt.data.grandparentId) {
            media.primary.grandparentId = ItemId.normalize(matchingEvt.data.grandparentId, evtSource);
          }
          if (!media.primary.parentId && matchingEvt.data.parentId) {
            media.primary.parentId = ItemId.normalize(matchingEvt.data.parentId, evtSource);
          }
        }
      }

      // Fallback: if no structured summary.media, try extracting from timeline.events
      if (!media && data.timeline?.events?.length > 0) {
        const mediaEvents = (data.timeline.events || []).filter(e => e.type === 'media');
        if (mediaEvents.length > 0) {
          const formatFromEvent = (evt) => {
            const d = evt.data || {};
            const source = ItemId.extractSource(d.contentId);
            return {
              contentId: ItemId.normalize(d.contentId, source),
              title: d.title,
              showTitle: d.grandparentTitle,
              seasonTitle: d.parentTitle,
              grandparentId: ItemId.normalize(d.grandparentId, source),
              parentId: ItemId.normalize(d.parentId, source),
            };
          };
          // Primary derivation is a domain policy (4-tier cascade); delegate to
          // the fitness domain service rather than duplicating a "pick longest"
          // loop here. Falls back to the first media event only when the domain
          // returns null (every event is audio) to preserve the prior contract
          // that a session with media events always surfaces a primary.
          const primaryEvent = selectPrimaryMedia(mediaEvents) || mediaEvents[0];
          media = {
            primary: formatFromEvent(primaryEvent),
          };
        }

        // Second fallback: extract from media_start events (older v3 sessions)
        if (!media) {
          const videoStarts = (data.timeline.events || [])
            .filter(e => e.type === 'media_start' && e.data?.source === 'video_player');
          if (videoStarts.length > 0) {
            // Pick longest-duration video as primary
            let primaryIdx = 0;
            for (let i = 1; i < videoStarts.length; i++) {
              if ((videoStarts[i].data?.durationSeconds || 0) > (videoStarts[primaryIdx].data?.durationSeconds || 0)) {
                primaryIdx = i;
              }
            }
            const d = videoStarts[primaryIdx].data || {};
            const contentId = ItemId.normalize(d.contentId) || (d.plexId ? `plex:${d.plexId}` : null);
            media = {
              primary: {
                contentId,
                title: d.title,
                showTitle: d.show,
                seasonTitle: d.season,
                grandparentId: null,
                parentId: null,
              },
            };
          }
        }
      }

      // The primary episode's own description, from its timeline media event —
      // the summary block does not keep it. Flattened and capped for list use.
      if (media?.primary?.contentId && !media.primary.description) {
        const described = (data.timeline?.events || []).find(e => e?.type === 'media' && e.data?.description
          && ItemId.normalize(e.data.contentId, ItemId.extractSource(e.data.contentId)) === media.primary.contentId);
        if (described) media.primary.description = String(described.data.description).replace(/\s+/g, ' ').trim().slice(0, 400);
      }

      // Extract suffer scores and corresponding activityId across participants
      let maxSufferScore = null;
      let totalSufferScore = 0;
      let stravaActivityId = null;
      for (const [slug, info] of Object.entries(data.participants || {})) {
        const ss = info.strava?.sufferScore;
        if (ss != null) {
          totalSufferScore += ss;
          if (maxSufferScore === null || ss > maxSufferScore) {
            maxSufferScore = ss;
            stravaActivityId = info.strava?.activityId || null;
          }
        }
      }

      // Extract session-level strava display data
      let strava = null;
      if (data.strava?.name || data.strava?.type) {
        strava = {
          name: data.strava.name || null,
          type: data.strava.type || null,
          sportType: data.strava.sportType || null,
          distance: data.strava.distance || 0,
          trainer: data.strava.trainer ?? true,
          avgHeartrate: data.strava.avgHeartrate || 0,
          elevation: data.strava.totalElevationGain || 0,
          hasMap: !!(data.strava.map?.polyline),
          ...(data.strava.map?.polyline ? { mapPolyline: data.strava.map.polyline } : {}),
          ...(data.strava.map?.startLatLng ? { mapStart: data.strava.map.startLatLng } : {}),
        };
      }

      // Legacy `coins` read alongside `rings` — see the participant block above.
      const totalRings = summary?.rings?.total ?? summary?.coins?.total
        ?? data.treasureBox?.totalRings ?? data.treasureBox?.totalCoins ?? 0;

      // Voice memos: prefer summary, fall back to timeline events
      let rawMemos = summary?.voiceMemos;
      if ((!rawMemos || rawMemos.length === 0) && data.timeline?.events?.length > 0) {
        rawMemos = data.timeline.events
          .filter(e => e.type === 'voice_memo' && e.data)
          .map(e => ({
            memoId: e.data.memoId,
            reviewPending: e.data.reviewPending,
            reviewReason: e.data.reviewReason,
            transcript: e.data.transcript || e.data.transcriptPreview || '',
            durationSeconds: e.data.durationSeconds ?? e.data.duration_seconds ?? 0,
            timestamp: e.timestamp,
          }));
      }
      const voiceMemos = (rawMemos || [])
        .filter(m => m.transcript)
        .map(m => ({
          ...(m.memoId ? { memoId: m.memoId } : {}),
          ...(m.reviewPending ? { reviewPending: true } : {}),
          ...(m.reviewReason ? { reviewReason: m.reviewReason } : {}),
          transcript: typeof m.transcript === 'string' ? m.transcript.slice(0, 300) : '',
          durationSeconds: m.durationSeconds ?? 0,
        }));

      // Extract strava_notes text if present
      const stravaNotes = data.strava_notes?.text || null;

      sessions.push({
        sessionId: data.sessionId || baseName,
        date: date,
        startTime: startTime || null,
        durationMs,
        timezone: data.timezone,
        participants,
        media,
        totalRings,
        maxSufferScore,
        totalSufferScore,
        stravaActivityId,
        // What grouping reads: the facts, whichever provider field held them.
        sport: sportOf(data),
        activityLinkId: stravaActivityId,
        strava,
        voiceMemos,
        stravaNotes,
        hasVideo: deriveHasVideo(data),
      });
    }

    // Sort by startTime descending
    return sessions.sort((a, b) => (b.startTime || 0) - (a.startTime || 0));
  }

  #dayInvalidations = new Map();

  /**
   * Find sessions in date range
   * @param {string} startDate - YYYY-MM-DD
   * @param {string} endDate - YYYY-MM-DD
   * @param {string} householdId
   * @returns {Promise<Object[]>}
   */
  async findInRange(startDate, endDate, householdId) {
    const started = new Map(this.#dayInvalidations);
    const dates = await this.listDates(householdId);
    const filtered = dates.filter(d => d >= startDate && d <= endDate);

    // Keep one read snapshot per month and merge only rebuilt days at save time.
    const shardCache = new Map(); // 'YYYY-MM' -> shard object (fresh per call)
    const rebuilt = new Map();
    const getShard = (yyyymm) => {
      if (!shardCache.has(yyyymm)) shardCache.set(yyyymm, this.#loadIndexShard(householdId, yyyymm));
      return shardCache.get(yyyymm);
    };

    const sessions = [];
    const breathe = takeTurns();
    for (const date of filtered) {
      await breathe();
      const yyyymm = date.slice(0, 7);
      const shard = getShard(yyyymm);
      const mtimeMs = this.#dayDirMtimeMs(householdId, date);
      const entry = shard.days?.[date];

      let daySessions;
      if (entry && entry.mtimeMs === mtimeMs && Array.isArray(entry.sessions)) {
        daySessions = entry.sessions; // HIT — folder unchanged since indexed
      } else {
        // MISS (new/changed day, unindexed day, or external Dropbox sync): rebuild
        // this one day from the YAML files and refresh its shard entry.
        daySessions = await this.findByDate(date, householdId);
        shard.days = shard.days || {};
        shard.days[date] = { mtimeMs, sessions: daySessions };
        if (!rebuilt.has(yyyymm)) rebuilt.set(yyyymm, []);
        rebuilt.get(yyyymm).push(date);
      }
      // findByDate already stamps `date`; ensure it for safety on cached entries.
      for (const s of daySessions) sessions.push(s.date ? s : { ...s, date });
    }

    for (const [yyyymm, days] of rebuilt) {
      const unchanged = days.filter(date => {
        const key = path.join(this.#indexShardPath(householdId, yyyymm), date);
        return started.get(key) === this.#dayInvalidations.get(key);
      });
      if (!unchanged.length) continue;
      const current = this.#loadIndexShard(householdId, yyyymm);
      for (const date of unchanged) current.days[date] = shardCache.get(yyyymm).days[date];
      this.#saveIndexShard(householdId, yyyymm, current);
    }

    return sessions.sort((a, b) => (b.startTime || 0) - (a.startTime || 0));
  }

  /**
   * The session files of a date range that a listing (`listed`: its session
   * ids) lacks because they could not be read. Files already listed are not
   * opened, and each other file is parsed once per version. A file that reads
   * now, is not junk and is still not listed was mended in place, which leaves
   * the day's index stale: it is named this once, and its day is dropped from
   * the index so the next listing has it.
   */
  async findUnread(startDate, endDate, householdId, listed = []) {
    const known = new Set(listed.map(String));
    const unread = [];
    for (const date of await this.listDates(householdId)) {
      if (date < startDate || date > endDate) continue;
      const dir = path.join(this.configService.getHouseholdPath('fitness/log', householdId), date);
      for (const name of listYamlFiles(dir)) {
        if (known.has(name)) continue;
        const state = this.#unlistedState(path.join(dir, name));
        if (state.junk || (state.sessionId && known.has(state.sessionId))) continue;
        if (state.readable) this.#invalidateIndexDay(date, householdId);
        unread.push({ sessionId: name, date, startMs: this.#startOfId(name, householdId) });
      }
    }
    return unread;
  }

  /** `{readable, junk, sessionId}` of a session file no listing shows, kept until the file changes. */
  #unlistedState(basePath) {
    const signature = fileSignature(`${basePath}.yml`);
    const hit = this.#unlisted.get(basePath);
    if (signature && hit?.signature === signature) return hit.state;
    const data = loadYamlSafe(basePath);
    const readable = data != null && typeof data === 'object' && !Array.isArray(data);
    const state = {
      readable, junk: readable && evaluateJunkSessionRecord(data).junk === true,
      sessionId: readable && data.sessionId ? String(data.sessionId) : null,
    };
    this.#unlisted.set(basePath, { signature, state });
    return state;
  }

  /** The instant a session id (YYYYMMDDHHmmss, household time) names; null for any other name. */
  #startOfId(name, householdId) {
    const at = /^\d{14}$/.test(name) ? moment.tz(name, 'YYYYMMDDHHmmss', this.configService.getHouseholdTimezone?.(householdId) || 'UTC') : null;
    return at?.isValid() ? at.valueOf() : null;
  }

  // ── Index internals ─────────────────────────────────────────────────────

  /**
   * Path to a month's index shard: fitness/log/_index/{YYYY-MM}.json
   * @param {string} householdId
   * @param {string} yyyymm - 'YYYY-MM'
   * @returns {string}
   */
  #indexShardPath(householdId, yyyymm) {
    return path.join(
      this.configService.getHouseholdPath('fitness/log', householdId),
      INDEX_DIR_NAME,
      `${yyyymm}.json`
    );
  }

  /**
   * Load a month shard, or an empty shard if missing/corrupt/version-mismatched.
   * The index is a disposable cache — any problem reading it just means a rebuild.
   * @returns {{ version: number, days: Record<string, { mtimeMs: number|null, sessions: Object[] }> }}
   */
  #loadIndexShard(householdId, yyyymm) {
    const empty = { version: INDEX_VERSION, days: {} };
    const raw = readFile(this.#indexShardPath(householdId, yyyymm));
    if (!raw) return empty;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== INDEX_VERSION || typeof parsed.days !== 'object' || parsed.days === null) {
        return empty;
      }
      return parsed;
    } catch {
      return empty;
    }
  }

  /**
   * Persist a month shard. Failures are swallowed: the index is derived data, so
   * a read-only mount or transient write error must never break the read path
   * (the next read simply rebuilds the affected days).
   */
  #saveIndexShard(householdId, yyyymm, shard) {
    try {
      writeFile(this.#indexShardPath(householdId, yyyymm), JSON.stringify(shard));
    } catch {
      // intentionally ignored — see doc comment
    }
  }

  /**
   * mtime of a day's session folder. Changes whenever a session file is added or
   * removed in that day, which is the staleness signal the cache checks against.
   * @returns {number|null} mtimeMs, or null if the folder doesn't exist
   */
  #dayDirMtimeMs(householdId, date) {
    const dir = path.join(
      this.configService.getHouseholdPath('fitness/log', householdId),
      date
    );
    const stats = getStats(dir);
    return stats ? stats.mtimeMs : null;
  }

  /**
   * Drop a day from its month shard so the next read rebuilds it. Called after
   * every local mutation (save/appendVoiceMemo/delete) so in-place edits — which
   * don't change the day-folder mtime — are still reflected. No-op if the shard
   * or day entry is absent.
   * @param {string|null} date - 'YYYY-MM-DD'
   * @param {string} householdId
   */
  #invalidateIndexDay(date, householdId) {
    if (!date) return;
    const yyyymm = date.slice(0, 7);
    // Even a day absent from disk may be in a pending range read.
    const key = path.join(this.#indexShardPath(householdId, yyyymm), date);
    this.#dayInvalidations.set(key, (this.#dayInvalidations.get(key) ?? 0) + 1);
    const shard = this.#loadIndexShard(householdId, yyyymm);
    if (shard.days && Object.prototype.hasOwnProperty.call(shard.days, date)) {
      delete shard.days[date];
      this.#saveIndexShard(householdId, yyyymm, shard);
    }
  }

  /**
   * Find active (not ended) sessions
   * @param {string} householdId
   * @returns {Promise<Object[]>}
   */
  async findActive(householdId) {
    // Check recent dates for active sessions
    const dates = await this.listDates(householdId);
    const recentDates = dates.slice(0, 7); // Last 7 days

    const active = [];
    for (const date of recentDates) {
      const sessions = await this.findByDate(date, householdId);
      for (const summary of sessions) {
        if (summary.endTime === null) {
          const session = await this.findById(summary.sessionId, householdId);
          if (session) active.push(session);
        }
      }
    }

    return active;
  }

  /**
   * Delete a session
   * @param {string} sessionId
   * @param {string} householdId
   * @returns {Promise<void>}
   */
  async delete(sessionId, householdId) {
    const paths = this.getStoragePaths(sessionId, householdId);
    if (!paths) return;

    this.#quarantineUnclearMedia(paths);
    deleteYaml(paths.sessionFilePath);
    for (const { mediaDir } of [paths, paths.legacyMedia].filter(Boolean)) {
      // deleteDir answers false both for "was not there" and for "could not remove".
      if (deleteDir(mediaDir) || !dirExists(mediaDir)) continue;
      this.logger?.warn?.('fitness.session.delete.media_not_removed', { sessionId: String(sessionId), sessionDate: paths.sessionDate });
    }
    this.#invalidateIndexDay(paths.sessionDate, householdId);
  }

  // Before this household lets go of its record. A shared folder it does not own
  // alone stays, and its claim is written down.
  #quarantineUnclearMedia({ sessionDate, canonicalId, household, legacyMedia, sessionFilePath }) {
    if (legacyMedia || !yamlExists(sessionFilePath) || !this.#legacyMedia.exists(sessionDate, canonicalId)) return;
    this.#legacyMedia.quarantine(sessionDate, canonicalId, household);
  }

  // ── Session merge: journal, frame copy, verification, source retirement ──

  #mergeJournalPath(sourceId, targetId, householdId) {
    const digits = (id) => String(id).replace(/\D/g, '');
    return path.join(
      this.configService.getHouseholdPath('fitness/log', householdId),
      MERGE_JOURNAL_DIR_NAME,
      `${digits(targetId)}_${digits(sourceId)}`
    );
  }

  /** The journal of a merge of `sourceId` into `targetId` that has not finished, or null. */
  async readMergeJournal(sourceId, targetId, householdId) {
    return loadYamlSafe(this.#mergeJournalPath(sourceId, targetId, householdId)) || null;
  }

  /** Record how far a merge has got. Written durably: a restart reads it to resume. */
  async writeMergeJournal(sourceId, targetId, householdId, entry) {
    const digits = (id) => String(id).replace(/\D/g, '');
    saveYaml(this.#mergeJournalPath(sourceId, targetId, householdId), {
      version: 1, sourceSessionId: digits(sourceId), targetSessionId: digits(targetId), ...entry,
    }, { durable: true });
  }

  async clearMergeJournal(sourceId, targetId, householdId) {
    deleteYaml(this.#mergeJournalPath(sourceId, targetId, householdId));
  }

  /**
   * Copy every frame file of the source session into the target's frame folder
   * and return the source's manifest entries rewritten for the target. Nothing
   * of the source is changed. Safe to repeat: a frame already in the target
   * with the same bytes is not copied again. A source frame whose name is taken
   * in the target by a different image is stored under a name that carries the
   * source id, so neither image is lost.
   *
   * @returns {Promise<{files: Object<string,string>, captures: Object[]}>} `files` maps each source
   *   file name to its name in the target.
   */
  async copyCaptures(sourceId, targetId, householdId) {
    const source = this.getStoragePaths(sourceId, householdId);
    const target = this.getStoragePaths(targetId, householdId);
    if (!source || !target) throw new InfrastructureError('Invalid sessionId', { code: 'VALIDATION_ERROR' });

    if (!source.legacyMedia && this.#legacyMedia.exists(source.sessionDate, source.canonicalId)) {
      throw new InfrastructureError('Several households claim the frames of this session', { code: 'LEGACY_MEDIA_OWNER_UNCLEAR' });
    }

    const files = {};
    const heldAs = (name) => target.captureDirs.map((dir) => path.join(dir, name)).find((file) => fileExists(file));
    for (const dir of source.captureDirs) {
      for (const name of listFiles(dir).sort()) {
        if (files[name]) continue;
        const bytes = readBinary(path.join(dir, name));
        if (!bytes) throw new InfrastructureError(`Cannot read frame ${name}`, { code: 'FRAME_UNREADABLE' });
        let dest = name;
        for (let n = 1; heldAs(dest) && !sameBytes(heldAs(dest), bytes); n += 1) {
          dest = alternateFrameName(name, source.sessionFilePath, n);
        }
        if (!heldAs(dest)) {
          ensureDir(target.screenshotsDir);
          writeBinaryAtomic(path.join(target.screenshotsDir, dest), bytes, { durable: true });
        }
        files[name] = dest;
      }
    }

    const record = loadYamlSafe(source.sessionFilePath);
    const manifest = record?.snapshots || loadManifest(source);
    const captures = (Array.isArray(manifest?.captures) ? manifest.captures : [])
      .filter((capture) => capture && typeof capture === 'object')
      .map((capture) => {
        const filename = files[capture.filename] ?? capture.filename;
        return { ...capture, filename, path: `${target.screenshotsRelativeBase}/${filename}` };
      });
    return { files, captures };
  }

  /** Which of `filenames` are not in the session's frame folder. */
  async missingCaptureFiles(sessionId, householdId, filenames) {
    const paths = this.getStoragePaths(sessionId, householdId);
    if (!paths) return [...filenames];
    return filenames.filter((name) => !paths.captureDirs.some((dir) => fileExists(path.join(dir, name))));
  }

  /**
   * Retire a source session whose content is already in the target. A source
   * frame is removed only when the target holds a byte-identical copy under the
   * name `files` gives it. The source record is removed last, and only when its
   * media folder is gone, so an incomplete retirement leaves a session that is
   * still listed and can be retired again.
   *
   * @param {Object<string,string>} files Source file name to target file name, from `copyCaptures`.
   * @returns {Promise<{retired: boolean, leftover: string[]}>} `leftover`: what is still in the
   *   source media folder.
   */
  async retireMergedSource(sourceId, targetId, householdId, files = {}) {
    const source = this.getStoragePaths(sourceId, householdId);
    const target = this.getStoragePaths(targetId, householdId);
    if (!source || !target) throw new InfrastructureError('Invalid sessionId', { code: 'VALIDATION_ERROR' });

    const leftover = [];
    for (const { mediaDir, screenshotsDir, snapshotsFilePath } of [source, source.legacyMedia].filter(Boolean)) {
      for (const name of listFiles(screenshotsDir)) {
        const dest = files[name];
        const sourcePath = path.join(screenshotsDir, name);
        const bytes = readBinary(sourcePath);
        if (dest && bytes && target.captureDirs.some((dir) => sameBytes(path.join(dir, dest), bytes))) deleteFile(sourcePath);
      }
      deleteYaml(snapshotsFilePath);
      removeEmptyDirectory(screenshotsDir);
      removeEmptyDirectory(mediaDir);
      if (dirExists(mediaDir)) {
        leftover.push(
          ...listFiles(screenshotsDir, { excludeHidden: false }).map((name) => `screenshots/${name}`),
          ...listFiles(mediaDir, { excludeHidden: false }),
        );
      }
    }
    if ([source, source.legacyMedia].some((folder) => folder && dirExists(folder.mediaDir))) return { retired: false, leftover };

    this.#quarantineUnclearMedia(source);
    deleteYaml(source.sessionFilePath);
    this.#invalidateIndexDay(source.sessionDate, householdId);
    const retired = !yamlExists(source.sessionFilePath);
    return { retired, leftover: retired ? [] : [path.basename(source.sessionFilePath)] };
  }
}


/** The frame manifest: the household's own, or the shared folder's until the first new save. */
function loadManifest(paths) {
  return loadYamlSafe(paths.snapshotsFilePath)
    || (paths.legacyMedia && loadYamlSafe(paths.legacyMedia.snapshotsFilePath)) || null;
}

function sameBytes(filePath, bytes) {
  const existing = readBinary(filePath);
  return Buffer.isBuffer(existing) && existing.equals(bytes);
}

/** `2026-10-10_0003.jpg` from source `…/20261010020000` → `2026-10-10_0003_m20261010020000.jpg`. */
function alternateFrameName(name, sourceFilePath, attempt) {
  const extension = path.extname(name);
  const stem = name.slice(0, name.length - extension.length);
  const suffix = attempt > 1 ? `-${attempt}` : '';
  return `${stem}_m${path.basename(sourceFilePath)}${suffix}${extension}`;
}

/**
 * Synthesize a normalized roster from the v2 `participants` map (keyed by slug).
 *
 * Downstream (TimelapseFrameMapper) keys EVERY per-participant series off the
 * roster entry's `id` — HR (`{id}:hr`), zone (`{id}:zone`), avatar (`avatarBuffers[id]`),
 * and the coin curve — and reads the label from `display_name`. The slug IS that id,
 * so it must be carried through. Dropping it (the previous bug) made every name
 * resolve to "Unknown" and every HR collapse onto the first participant's series.
 */
export function synthesizeRosterFromParticipants(participants) {
  if (!participants || typeof participants !== 'object') return [];
  return Object.entries(participants)
    .map(([slug, entry]) => {
      if (!entry || typeof entry !== 'object') return null;
      return {
        id: slug,
        name: entry.display_name || slug,
        display_name: entry.display_name || slug,
        color: entry.color || null,
        avatarRef: slug,
        hrDeviceId: entry.hr_device || null,
        isGuest: entry.is_guest === true,
        isPrimary: entry.is_primary === true
      };
    })
    .filter(Boolean);
}

/**
 * True iff a persisted session doc has a finished, playable timelapse recap.
 * Powers the lightweight `hasVideo` flag on the list summary so the Fitness home
 * can badge recap-bearing sessions without loading each full session file.
 * @param {object|null|undefined} data - parsed session YAML doc
 * @returns {boolean}
 */
export function deriveHasVideo(data) {
  return data?.timelapse?.status === 'ready' && !!data?.timelapse?.videoPath;
}

export default YamlSessionDatastore;
