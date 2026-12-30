/**
 * SessionService - Session CRUD and listing operations
 *
 * Application service that orchestrates session operations through ISessionStore port.
 * Uses Session entity for domain logic and TimelineService for series encoding.
 */

import moment from 'moment-timezone';
import { Session } from "../../domain/entities/Session.mjs";
import { SessionId } from "../../domain/value-objects/SessionId.mjs";
import { mergeTimelines } from "../../domain/services/TimelineService.mjs";
import { ValidationError, EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { SESSION_RESUME_MERGE_WINDOW_MS, evaluateRecapReadiness } from "../sessionConsolidationPolicy.mjs";
import { reconstituteSession, serializeSession, extensionFieldsOf, canonicalSaveId } from "../sessionRecords.mjs";

// Local time text of a session: what the kiosk writes, and what older files hold.
const LOCAL_TIME_FORMATS = ['YYYY-MM-DD HH:mm:ss.SSS', 'YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD H:mm:ss', 'YYYY-MM-DD h:mm:ss a'];

/**
 * Parse a timestamp into Unix milliseconds. Local time text is read in the
 * session's own timezone, UTC when it names none: the same rule the store uses.
 * @param {string|number|null} timestamp
 * @param {string} [timezone]
 * @returns {number|null}
 */
function parseTimestamp(timestamp, timezone) {
  if (timestamp == null) return null;
  if (typeof timestamp === 'number') return timestamp;
  if (typeof timestamp !== 'string') return null;

  const zone = typeof timezone === 'string' && moment.tz.zone(timezone) ? timezone : 'UTC';
  const local = moment.tz(timestamp.replace('T', ' '), LOCAL_TIME_FORMATS, true, zone);
  if (local.isValid()) return local.valueOf();
  // Text that carries its own offset, such as an ISO instant.
  const parsed = Date.parse(timestamp);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Convert v3 participants object to v1 roster array.
 * @param {Object} participants - { participantId: { display_name, is_primary, hr_device, ... } }
 * @returns {Array} - [{ name, isPrimary, hrDeviceId, ... }]
 */
function convertParticipantsToRoster(participants) {
  if (!participants || typeof participants !== 'object') return [];

  for (const [id, meta] of Object.entries(participants)) {
    if (!meta || typeof meta !== 'object') {
      throw new ValidationError('A participant must be an object', { code: 'INVALID_PARTICIPANT', field: `participants.${id}` });
    }
  }
  return Object.entries(participants).map(([id, meta]) => ({
    name: meta.display_name || id,
    profileId: id,
    isPrimary: meta.is_primary === true,
    isGuest: meta.is_guest === true,
    ...(meta.hr_device ? { hrDeviceId: meta.hr_device } : {})
  }));
}

/**
 * Normalize a session payload to internal structure for reconstitution.
 *
 * Handles payloads with nested session block:
 *   - session.id, session.start, session.end, session.duration_seconds
 *   - participants: { id: { display_name, is_primary, hr_device, ... } }
 *   - timeline.series at root level
 *
 * Converts to internal format:
 *   - sessionId, startTime, endTime, durationMs at root
 *   - roster: [{ name, isPrimary, hrDeviceId, ... }]
 *   - timeline.series (unchanged)
 *
 * @param {Object} data - Raw session payload
 * @returns {Object} - Normalized payload
 */
function normalizePayload(data) {
  // Detect v3 format: has session block or version marker
  const isV3 = (data.version === 3 || (data.session && typeof data.session === 'object'));

  if (!isV3) {
    // Even for non-v3, merge root events into timeline.events if timeline.events is empty
    if (Array.isArray(data.events) && data.events.length > 0) {
      const timelineEvents = data.timeline?.events || [];
      if (!timelineEvents.length) {
        data.timeline = {
          ...(data.timeline || {}),
          events: data.events
        };
      }
    }
    return data;
  }

  const session = data.session || {};

  // Merge root events into timeline.events (frontend sends events at root, not timeline.events)
  const rootEvents = Array.isArray(data.events) ? data.events : [];
  const timelineEvents = data.timeline?.events || [];
  const mergedEvents = timelineEvents.length > 0 ? timelineEvents : rootEvents;

  // Preserve timeline metadata (interval_seconds, tick_count, encoding)
  const timelineBase = data.timeline || {};

  // Parse timestamps: prefer session.start/end (readable), fall back to root startTime/endTime
  const startTime = parseTimestamp(session.start, data.timezone) || parseTimestamp(data.startTime, data.timezone) || data.startTime;
  const endTime = parseTimestamp(session.end, data.timezone) || parseTimestamp(data.endTime, data.timezone) || data.endTime;

  return {
    ...data,
    startTime,
    endTime,
    durationMs: session.duration_seconds != null
      ? session.duration_seconds * 1000
      : data.durationMs,
    // Convert participants object to roster array
    roster: convertParticipantsToRoster(data.participants) || data.roster || [],
    // Timeline: preserve all metadata + merge events
    timeline: {
      ...timelineBase,
      series: timelineBase.series || {},
      events: mergedEvents
    },
    // Preserve v3 fields for round-trip through Session entity
    events: rootEvents,
    participants: data.participants || {},
    entities: data.entities || [],
    treasureBox: data.treasureBox || null,
    session: data.session,
    version: data.version || 3
  };
}

export class SessionService {
  constructor({ sessionStore, defaultHouseholdId = null, logger = null, now = () => Date.now() }) {
    this.sessionStore = sessionStore;
    this.defaultHouseholdId = defaultHouseholdId;
    this.logger = logger;
    this.now = now;
  }

  /**
   * Resolve household ID with fallback to default
   */
  resolveHouseholdId(explicit) {
    return explicit || this.defaultHouseholdId;
  }

  /**
   * Create a new session
   * @param {Object} data - Session data (startTime required)
   * @param {string} householdId - Household ID
   */
  async createSession(data, householdId) {
    const hid = this.resolveHouseholdId(householdId);

    // startTime is required - caller must provide timestamp
    if (data.startTime == null) {
      throw new ValidationError('startTime is required', {
        code: 'MISSING_START_TIME',
        field: 'startTime'
      });
    }

    const sessionId = data.sessionId || Session.generateSessionId(new Date(data.startTime));

    const session = new Session({
      sessionId,
      startTime: data.startTime,
      timezone: data.timezone || null,
      roster: data.roster || [],
      timeline: data.timeline || { series: {}, events: [] },
      snapshots: data.snapshots || { captures: [], updatedAt: null },
      metadata: { ...data.metadata, householdId: hid }
    });

    await this.sessionStore.save(session, hid);
    return session;
  }

  /**
   * Get a session by ID
   * @param {string} sessionId - Session ID (YYYYMMDDHHmmss format)
   * @param {string} householdId - Household ID
   * @param {Object} options - Options { decodeTimeline: boolean, timezone: string }
   */
  async getSession(sessionId, householdId, options = {}) {
    const hid = this.resolveHouseholdId(householdId);
    const sanitizedId = Session.sanitizeSessionId(sessionId);
    if (!sanitizedId) return null;

    const data = await this.sessionStore.findById(sanitizedId, hid);
    if (!data) return null;

    const session = reconstituteSession(data);

    return session;
  }

  /**
   * List all dates that have sessions
   * @param {string} householdId - Household ID
   * @returns {Promise<string[]>} Array of YYYY-MM-DD date strings
   */
  async listDates(householdId) {
    const hid = this.resolveHouseholdId(householdId);
    return this.sessionStore.listDates(hid);
  }

  /**
   * List sessions by date (returns summaries, not full session data)
   * @param {string} date - Date in YYYY-MM-DD format
   * @param {string} householdId - Household ID
   */
  async listSessionsByDate(date, householdId) {
    const hid = this.resolveHouseholdId(householdId);
    return this.sessionStore.findByDate(date, hid);
  }

  /**
   * List sessions in date range
   * @param {string} startDate - Start date YYYY-MM-DD
   * @param {string} endDate - End date YYYY-MM-DD
   * @param {string} householdId - Household ID
   */
  async listSessionsInRange(startDate, endDate, householdId) {
    const hid = this.resolveHouseholdId(householdId);
    return this.sessionStore.findInRange(startDate, endDate, hid);
  }

  /**
   * The session files of a date range that could not be read, given the session
   * ids a listing of that range returned (see ISessionDatastore.findUnread).
   */
  async listUnreadSessions(startDate, endDate, householdId, listed) {
    return this.sessionStore.findUnread(startDate, endDate, this.resolveHouseholdId(householdId), listed);
  }

  memoDecision(sessionId, householdId, ref) {
    return this.sessionStore.memoDecision(Session.sanitizeSessionId(sessionId), this.resolveHouseholdId(householdId), ref);
  }

  reviewVoiceMemo(sessionId, householdId, decision) {
    return this.sessionStore.reviewVoiceMemo(Session.sanitizeSessionId(sessionId), this.resolveHouseholdId(householdId), decision);
  }

  /**
   * Append a voice memo to a historical session's persisted YAML.
   *
   * Used by the /voice_memo route when the target session is no longer
   * actively running (retroactive capture from the session-history
   * detail view). For an actively running session, the frontend's
   * voiceMemoManager handles in-memory persistence and the next tick
   * save writes to YAML — so the route skips this call in that case
   * to avoid double-writes / races.
   *
   * @param {string} sessionId
   * @param {string} householdId
   * @param {Object} memo
   * @returns {Promise<Object|null>}
   */
  async appendVoiceMemo(sessionId, householdId, memo) {
    const hid = this.resolveHouseholdId(householdId);
    // Sanitize the id the same way getSession does — callers may pass a
    // prefixed id like "fs_20260601192802". Without stripping the prefix the
    // datastore derives a bogus date from the raw string and silently drops
    // the memo.
    const sanitizedId = Session.sanitizeSessionId(sessionId);
    if (!sanitizedId) return null;
    return this.sessionStore.appendVoiceMemo(sanitizedId, hid, memo);
  }

  /**
   * Save/update a session
   * @param {Object} sessionData - Raw session data (v2 or v3 format)
   * @param {string} householdId - Household ID
   * @returns {Promise<Session>} The session as saved, under its canonical ID
   */
  async saveSession(sessionData, householdId) {
    const hid = this.resolveHouseholdId(householdId);
    // One ID for the read, the write and what the caller announces. Refused
    // here, before anything is read, when the payload names two sessions.
    const sessionId = canonicalSaveId(sessionData);

    // Normalize payload to internal structure
    const normalized = normalizePayload(sessionData);

    // One step of the store's write queue: a snapshot or a strength run racing
    // this save lands wholly before or wholly after it.
    return this.sessionStore.update(sessionId, hid, (existing) => {
      // Extension fields come from the stored record only: a client payload
      // carries many keys that are not part of the record.
      const session = new Session({ ...normalized, sessionId, extensions: extensionFieldsOf(existing) });
      // Snapshots and strength runs are kept by the server, not by the client
      // that posts this save. Keep the stored ones.
      if (existing?.snapshots) session.replaceSnapshots(existing.snapshots);
      session.absorbStrengthRuns(existing?.strength);
      // End is final. An autosave that was already on its way when the session
      // was ended must not make it resumable and unsettled again.
      if (existing?.finalized === true) session.finalized = true;
      return session;
    }, { create: true });
  }

  /**
   * Load a stored session, change it and save it, as one step of the store's
   * write queue, so no other write of the session is lost.
   * @returns {Promise<Session>}
   */
  async #edit(sessionId, householdId, change) {
    const id = Session.sanitizeSessionId(sessionId);
    const session = id && await this.sessionStore.update(id, this.resolveHouseholdId(householdId), (record) => {
      const stored = reconstituteSession(record);
      change(stored);
      return stored;
    });
    if (!session) throw new EntityNotFoundError('Session', sessionId);
    return session;
  }

  /**
   * End a session
   * @param {string} sessionId - Session ID
   * @param {string} householdId - Household ID
   * @param {number} endTime - End timestamp in milliseconds (required)
   * @returns {Promise<Session>} The session as stored after the edit
   */
  async endSession(sessionId, householdId, endTime) {
    if (endTime == null) {
      throw new ValidationError('endTime is required', {
        code: 'MISSING_END_TIME',
        field: 'endTime'
      });
    }
    const session = await this.#edit(sessionId, householdId, (stored) => stored.end(endTime));
    // Return what was stored, so the caller's response and the ended event carry
    // the stored end (a v3 record keeps whole seconds).
    return (await this.getSession(sessionId, householdId, { decodeTimeline: false })) ?? session;
  }

  /**
   * Find a resumable session for the given content ID.
   * A session is resumable if:
   * - Same date (today)
   * - Same media.primary.contentId
   * - Ended less than maxGapMs ago
   *
   * With `options.sessionId` the content does not matter: that workout itself is
   * resumable, for a screen that reloaded while showing it.
   *
   * @param {string|null} contentId - Media content ID (e.g., "plex:674227")
   * @param {string} householdId - Household ID
   * @param {Object} [options]
   * @param {string|null} [options.sessionId] - the workout to carry on
   * @param {number} [options.maxGapMs] - Max gap in ms (defaults to the shared
   *   SESSION_RESUME_MERGE_WINDOW_MS — the same window the recap defers on)
   * @returns {Promise<{resumable: boolean, session?: Object, finalized?: boolean}>}
   */
  async findResumable(contentId, householdId, { sessionId: wantedId = null, maxGapMs = SESSION_RESUME_MERGE_WINDOW_MS } = {}) {
    if (!contentId && !wantedId) return { resumable: false };
    const bareId = (id) => String(id ?? '').replace(/^fs_/, '');

    // Defensive normalization: callers (especially the frontend pre-2026-05-06)
    // may send a bare local id like '664042' instead of 'plex:664042'. The
    // session YAML always stores the prefixed form, so a bare id would never
    // match. Prefix bare numeric/string ids with 'plex:' as the fitness app
    // default.
    const normalizedContentId = !contentId ? null
      : String(contentId).includes(':') ? String(contentId) : `plex:${contentId}`;

    const hid = this.resolveHouseholdId(householdId);
    // Use local date (not UTC) since session dates are stored in local time
    const now_ = new Date();
    const today = `${now_.getFullYear()}-${String(now_.getMonth() + 1).padStart(2, '0')}-${String(now_.getDate()).padStart(2, '0')}`;
    const now = Date.now();

    this.logger?.info?.('fitness.resumable.check.start', { contentId: normalizedContentId, householdId: hid, today });

    let sessions;
    try {
      sessions = await this.sessionStore.findByDate(today, hid);
    } catch {
      return { resumable: false };
    }

    if (!Array.isArray(sessions) || sessions.length === 0) return { resumable: false };

    // Filter: same contentId, ended within maxGapMs, not explicitly finalized.
    // A finalized session was ended by the user via POST /sessions/:id/end — a
    // "clean split" — and must not be offered for auto-merge.
    const candidates = sessions.filter(s => {
      if (s.finalized) return false;

      const mediaId = s.media?.primary?.contentId
        || s.contentId
        || null;
      if (wantedId ? bareId(s.sessionId || s.session?.id) !== bareId(wantedId) : mediaId !== normalizedContentId) return false;

      // Must have an endTime (session is over, not active)
      const endTime = typeof s.endTime === 'number' ? s.endTime
        : (s.startTime && s.durationMs ? s.startTime + s.durationMs : null);
      if (!endTime) return false;

      return (now - endTime) < maxGapMs;
    });

    this.logger?.info?.('fitness.resumable.check.candidates', {
      contentId: normalizedContentId,
      totalSessions: sessions.length,
      candidateCount: candidates.length,
      rejected: sessions.length - candidates.length,
      candidateIds: candidates.map(c => c.sessionId || c.session?.id).filter(Boolean)
    });

    if (candidates.length === 0) {
      this.logger?.info?.('fitness.resumable.check.no_match', { contentId: normalizedContentId });
      return { resumable: false };
    }

    // Take the most recent by endTime
    candidates.sort((a, b) => {
      const endA = typeof a.endTime === 'number' ? a.endTime : (a.startTime + (a.durationMs || 0));
      const endB = typeof b.endTime === 'number' ? b.endTime : (b.startTime + (b.durationMs || 0));
      return endB - endA;
    });

    const match = candidates[0];
    const sessionId = match.sessionId || match.session?.id;

    // Load full session data for the frontend to hydrate from
    const fullSession = await this.getSession(sessionId, hid, { decodeTimeline: true });
    if (!fullSession) return { resumable: false };

    this.logger?.info?.('fitness.resumable.check.match', {
      contentId: normalizedContentId,
      matchedSessionId: sessionId,
      finalized: !!fullSession.finalized,
      ageMs: now - (typeof match.endTime === 'number' ? match.endTime : (match.startTime + (match.durationMs || 0)))
    });

    return {
      resumable: true,
      session: serializeSession(fullSession),
      finalized: !!fullSession.finalized
    };
  }

  /**
   * Merge source session into target session.
   * Source timeline is prepended to target's with null-filled gap.
   * The source is retired once the merged target has been verified on disk.
   *
   * @param {string} sourceSessionId - Session to merge from (earlier)
   * @param {string} targetSessionId - Session to merge into (later, keeps its ID)
   * @param {string} householdId - Household ID
   * @returns {Promise<Object>} Merged session
   */
  async mergeSessions(sourceSessionId, targetSessionId, householdId) {
    return (await this.mergeSessionsWithOutcome(sourceSessionId, targetSessionId, householdId)).session;
  }

  /**
   * The canonical ids of a merge request, or a ValidationError. Two spellings
   * of one id (`fs_20261010020000` and `20261010020000`) are the same session:
   * merging them would save the record and then delete it.
   * @returns {{ sourceId: string, targetId: string }}
   */
  canonicalMergeIds(sourceSessionId, targetSessionId) {
    const invalid = (field, value) => new ValidationError(
      'Both sourceSessionId and targetSessionId are required as 14-digit ids naming a real date and time',
      { code: 'INVALID_SESSION_ID', field, value }
    );
    const sourceId = Session.sanitizeSessionId(sourceSessionId);
    const targetId = Session.sanitizeSessionId(targetSessionId);
    if (!sourceId || !SessionId.isCalendarValid(sourceId)) throw invalid('sourceSessionId', sourceSessionId);
    if (!targetId || !SessionId.isCalendarValid(targetId)) throw invalid('targetSessionId', targetSessionId);
    if (sourceId === targetId) {
      throw new ValidationError('Cannot merge a session into itself', {
        code: 'SAME_SESSION', field: 'targetSessionId', value: targetSessionId,
      });
    }
    return { sourceId, targetId };
  }

  /**
   * Merge, and say whether the source could be retired.
   *
   * Steps, each recorded in the store's merge journal so a call that stopped
   * part way is finished by calling again with the same ids:
   *   copy    frames are copied into the target's folder (the source is not touched)
   *   verify  the folded target is saved durably, reloaded and checked
   *   retire  the source's frames, manifest and record are removed
   * The source loses nothing before `retire`, and `retire` starts only after
   * the stored target was checked to hold every strength run and frame.
   *
   * @returns {Promise<{ session: Object, sourceRetired: boolean, resumed: boolean }>}
   */
  async mergeSessionsWithOutcome(sourceSessionId, targetSessionId, householdId) {
    const hid = this.resolveHouseholdId(householdId);
    const { sourceId: srcId, targetId: tgtId } = this.canonicalMergeIds(sourceSessionId, targetSessionId);
    const store = this.sessionStore;

    let journal = await store.readMergeJournal(srcId, tgtId, hid);
    const resumed = !!journal;
    const source = await this.getSession(srcId, hid, { decodeTimeline: true });
    const target = await this.getSession(tgtId, hid, { decodeTimeline: true });
    if (!target) throw new EntityNotFoundError('Session', tgtId);
    if (!source) {
      // The record went in an earlier call that stopped before the journal was cleared.
      if (!journal) throw new EntityNotFoundError('Session', srcId);
      return { session: target, resumed, sourceRetired: await this.#retireMergedSource(srcId, tgtId, hid, journal) };
    }

    if (!journal) {
      // Refuse to merge if either side was explicitly finalized. That flag is
      // set when the user hits "End Session" and means "do not auto-merge."
      if (source.finalized || target.finalized) {
        throw new ValidationError(
          'Cannot merge a finalized session',
          { code: 'SESSION_FINALIZED', sourceFinalized: !!source.finalized, targetFinalized: !!target.finalized }
        );
      }
      // Past the merge window the recap may already have rendered a session and
      // cleared its frames (see sessionConsolidationPolicy), so it is settled.
      const now = this.now();
      for (const [role, session] of [['source', source], ['target', target]]) {
        const readiness = evaluateRecapReadiness({ finalized: false, endTime: session.endTime, now });
        if (readiness.settled) {
          throw new ValidationError('Cannot merge a session that ended outside the merge window', {
            code: 'MERGE_WINDOW_ELAPSED', field: `${role}SessionId`,
            details: { msSinceEnd: readiness.msSinceEnd, windowMs: SESSION_RESUME_MERGE_WINDOW_MS },
          });
        }
      }
      journal = { step: 'copy', startedAt: now };
      await store.writeMergeJournal(srcId, tgtId, hid, journal);
    }

    if (journal.step === 'copy') {
      const copied = await store.copyCaptures(srcId, tgtId, hid);
      // Fold inside the target's write queue, on the record as it is then, so
      // an autosave of the target cannot land between the read and the write.
      await store.update(tgtId, hid, (record) => {
        const current = reconstituteSession(record);
        // An earlier call saved the fold and stopped before the journal moved on.
        if (current.metadata?.mergedFrom?.includes(srcId)) return null;
        this.#foldInto(current, source, copied.captures);
        return current;
      }, { durable: true });
      journal = { ...journal, step: 'verify', files: copied.files };
      await store.writeMergeJournal(srcId, tgtId, hid, journal);
    }

    if (journal.step === 'verify') {
      const problems = await this.#mergeProblems(source, tgtId, hid, journal);
      if (problems.length > 0) {
        this.logger?.error?.('fitness.sessions.merge.not_verified', { sourceSessionId: srcId, targetSessionId: tgtId, problems });
        // Back to the copy step: the source is whole, so the next call copies
        // again whatever the target is missing before it checks again.
        await store.writeMergeJournal(srcId, tgtId, hid, { ...journal, step: 'copy' });
        const error = new Error(`Merged session ${tgtId} could not be verified on disk; source ${srcId} was kept`);
        error.code = 'MERGE_NOT_VERIFIED';
        error.problems = problems;
        throw error;
      }
      journal = { ...journal, step: 'retire' };
      await store.writeMergeJournal(srcId, tgtId, hid, journal);
    }

    const sourceRetired = await this.#retireMergedSource(srcId, tgtId, hid, journal);
    const session = (await this.getSession(tgtId, hid, { decodeTimeline: true })) ?? target;
    return { session, resumed, sourceRetired };
  }

  /** What the stored target lacks of the source. Empty when the merge is safely on disk. */
  async #mergeProblems(source, tgtId, hid, journal) {
    const stored = await this.sessionStore.findById(tgtId, hid);
    if (!stored) return ['target record is missing'];
    const problems = [];
    const srcId = source.sessionId.toString();
    if (!stored.metadata?.mergedFrom?.includes(srcId)) problems.push('target is not marked as holding the source');
    const storedRuns = (stored.strength?.runs || []).map((run) => JSON.stringify(run));
    for (const run of source.getStrengthRuns()) {
      if (!storedRuns.includes(JSON.stringify(run))) problems.push(`strength run ${run.workoutId ?? ''} ${run.completedAt ?? ''} is missing`);
    }
    const copiedNames = Object.values(journal.files || {});
    const listed = new Set((stored.snapshots?.captures || []).map((capture) => capture?.filename));
    for (const capture of source.snapshots?.captures || []) {
      const name = journal.files?.[capture?.filename] ?? capture?.filename;
      if (!listed.has(name)) problems.push(`manifest entry ${name} is missing`);
    }
    for (const name of await this.sessionStore.missingCaptureFiles(tgtId, hid, copiedNames)) {
      problems.push(`frame file ${name} is missing`);
    }
    return problems;
  }

  /** Remove the source of a verified merge. The journal stays while anything is left. */
  async #retireMergedSource(srcId, tgtId, hid, journal) {
    const result = await this.sessionStore.retireMergedSource(srcId, tgtId, hid, journal.files || {});
    if (result.retired) {
      await this.sessionStore.clearMergeJournal(srcId, tgtId, hid);
      return true;
    }
    this.logger?.warn?.('fitness.sessions.merge.source_not_retired', {
      sourceSessionId: srcId, targetSessionId: tgtId, leftover: result.leftover,
    });
    return false;
  }

  /** Fold the source session into the target entity. `sourceCaptures`: the source's manifest entries, already pointing at the target's folder. */
  #foldInto(target, source, sourceCaptures) {
    // Determine which is earlier
    const srcStart = source.startTime;
    const tgtStart = target.startTime;
    const [earlier, later] = srcStart <= tgtStart ? [source, target] : [target, source];

    // Calculate gap ticks
    const earlierEnd = earlier.endTime || (earlier.startTime + (earlier.durationMs || 0));
    const laterStart = later.startTime;
    const intervalMs = (earlier.timeline?.interval_seconds || 5) * 1000;
    const gapMs = Math.max(0, laterStart - earlierEnd);
    const gapTicks = Math.floor(gapMs / intervalMs);

    // Merge timelines (both already decoded from getSession with decodeTimeline: true)
    const merged = mergeTimelines(earlier.timeline, later.timeline, gapTicks);

    // Update target with merged data. Span the full merged window: earliest start
    // to the latest end of either side (target is not guaranteed to be the
    // later-ending session).
    const mergedStart = earlier.startTime;
    const mergedEnd = Math.max(earlier.endTime || 0, later.endTime || 0) || (target.endTime || this.now());
    // The store rewrites the readable v3 session block from this span. The
    // start and end are re-derived from that block on the next load, so a merge
    // that left it stale would revert on reload and corrupt chained merges.
    target.setSpan({ startTime: mergedStart, endTime: mergedEnd });
    target.replaceTimeline(merged);

    // Fold the SOURCE's aggregates into the (surviving) target. NOTE: use `source`,
    // not `earlier`. `target` may be the earlier-starting session, in which case
    // `earlier === target` and unioning `earlier` would drop the source's data
    // (participants/strava/events) entirely. Timeline ordering still uses
    // earlier/later above; these non-temporal aggregates just union source→target.

    // Merge participants (union; target wins on conflicting sub-fields, but fill
    // in any source-only sub-fields rather than discarding the source participant
    // wholesale). A shallow "skip if key exists" loses source-only blocks like the
    // participant's `strava` link (activityId etc.) when both sides have the same
    // participant id, which breaks the merged session's Strava linkage without any error.
    if (source.participants && typeof source.participants === 'object') {
      if (!target.participants || typeof target.participants !== 'object') target.participants = {};
      for (const [key, val] of Object.entries(source.participants)) {
        const existing = target.participants[key];
        if (!existing) {
          target.participants[key] = val;
        } else if (val && typeof val === 'object' && existing && typeof existing === 'object') {
          for (const [subKey, subVal] of Object.entries(val)) {
            if (existing[subKey] === undefined) existing[subKey] = subVal;
          }
        }
      }
    }

    // Merge v3 events at root level
    if (Array.isArray(source.events) && source.events.length > 0) {
      target.events = [...source.events, ...(target.events || [])].sort(
        (a, b) => (a?.timestamp || 0) - (b?.timestamp || 0)
      );
    }

    // Merge treasureBox rings
    if (source.treasureBox && target.treasureBox) {
      target.treasureBox.totalRings = (target.treasureBox.totalRings || 0)
        + (source.treasureBox.totalRings || 0);
    } else if (source.treasureBox && !target.treasureBox) {
      target.treasureBox = source.treasureBox;
    }

    // Merge strava (target wins; fold in the source's when target has none)
    if (!target.strava && source.strava) target.strava = source.strava;
    if (!target.strava_notes && source.strava_notes) target.strava_notes = source.strava_notes;

    // Join voice memos (union by timestamp, chronological). Voice memos live under
    // `summary.voiceMemos` (the read path's primary source, see YamlSessionDatastore).
    // Without this, merging DROPS every recording made in the source fragment.
    const srcMemos = Array.isArray(source.summary?.voiceMemos) ? source.summary.voiceMemos : [];
    if (srcMemos.length > 0) {
      if (!target.summary || typeof target.summary !== 'object') target.summary = {};
      const tgtMemos = Array.isArray(target.summary.voiceMemos) ? target.summary.voiceMemos : [];
      const memoKey = (m) => m?.timestamp ?? m?.createdAt ?? m?.memoId ?? JSON.stringify(m);
      const seen = new Set(tgtMemos.map(memoKey));
      target.summary.voiceMemos = [...tgtMemos, ...srcMemos.filter((m) => !seen.has(memoKey(m)))]
        .sort((a, b) => {
          const at = a?.timestamp ?? Date.parse(a?.createdAt ?? '') ?? 0;
          const bt = b?.timestamp ?? Date.parse(b?.createdAt ?? '') ?? 0;
          return (at || 0) - (bt || 0);
        });
    }

    // Strength runs: every run of both sessions, oldest first.
    target.absorbStrengthRuns(source.strength);

    // Frames: the source's manifest entries join the target's. The files were
    // copied into the target's folder before this fold.
    if (sourceCaptures.length > 0) {
      const held = Array.isArray(target.snapshots?.captures) ? target.snapshots.captures : [];
      const names = new Set(held.map((capture) => capture?.filename));
      const captures = [...held, ...sourceCaptures.filter((capture) => !names.has(capture.filename))]
        .sort((a, b) => (a?.timestamp ?? 0) - (b?.timestamp ?? 0));
      target.replaceSnapshots({ ...(target.snapshots || {}), captures, updatedAt: this.now() });
    }

    // Marks the stored target as holding this source, so a merge that stopped
    // after this save is not folded in a second time when it is resumed.
    const mergedFrom = Array.isArray(target.metadata?.mergedFrom) ? target.metadata.mergedFrom : [];
    target.metadata = { ...(target.metadata || {}), mergedFrom: [...new Set([...mergedFrom, source.sessionId.toString()])] };
  }

  /**
   * Add participant to session
   * @param {string} sessionId - Session ID
   * @param {Object} participant - Participant data
   * @param {string} householdId - Household ID
   */
  async addParticipant(sessionId, participant, householdId) {
    return this.#edit(sessionId, householdId, (stored) => stored.addParticipant(participant));
  }

  /**
   * Record a finished strength run on an existing session.
   *
   * @param {string} sessionId
   * @param {Object} run Run block from `makeStrengthRun` (2_domains/fitness/workout)
   * @param {string} householdId
   * @returns {Promise<Session>} The saved session
   */
  async recordStrengthRun(sessionId, run, householdId) {
    return this.#edit(sessionId, householdId, (stored) => stored.addStrengthRun(run));
  }

  /**
   * Add a snapshot to session
   * @param {string} sessionId - Session ID
   * @param {Object} capture - Capture info { filename, path, timestamp, size }
   * @param {string} householdId - Household ID
   * @param {number} timestamp - Timestamp in milliseconds (required)
   */
  async addSnapshot(sessionId, capture, householdId, timestamp) {
    if (timestamp == null) {
      throw new ValidationError('timestamp is required', {
        code: 'MISSING_TIMESTAMP',
        field: 'timestamp'
      });
    }
    const hid = this.resolveHouseholdId(householdId);
    const sanitizedId = Session.sanitizeSessionId(sessionId);
    if (!sanitizedId) {
      throw new ValidationError('Invalid sessionId', {
        code: 'INVALID_SESSION_ID',
        field: 'sessionId'
      });
    }

    return this.sessionStore.update(sanitizedId, hid, (existing) => {
      // A frame can arrive before the first save: open a minimal session for it.
      const session = existing ? reconstituteSession(existing) : new Session({ sessionId: sanitizedId });
      session.removeDuplicateSnapshot(capture.filename);
      session.addSnapshot(capture, timestamp);
      return session;
    }, { create: true });
  }

  /**
   * Get active sessions
   * @param {string} householdId - Household ID
   */
  async getActiveSessions(householdId) {
    const hid = this.resolveHouseholdId(householdId);
    const sessions = await this.sessionStore.findActive(hid);
    return sessions.map(reconstituteSession);
  }

  /**
   * Delete a session
   * @param {string} sessionId - Session ID
   * @param {string} householdId - Household ID
   */
  async deleteSession(sessionId, householdId) {
    const hid = this.resolveHouseholdId(householdId);
    await this.sessionStore.delete(sessionId, hid);
  }

  /**
   * Get storage paths for a session (for screenshot storage, etc.)
   * @param {string} sessionId - Session ID
   * @param {string} householdId - Household ID
   */
  getStoragePaths(sessionId, householdId) {
    const hid = this.resolveHouseholdId(householdId);
    const sanitizedId = Session.sanitizeSessionId(sessionId);
    if (!sanitizedId) return null;
    return this.sessionStore.getStoragePaths(sanitizedId, hid);
  }
}

export default SessionService;
