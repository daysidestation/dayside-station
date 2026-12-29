/**
 * Fitness side of the School/Fitness contract. School freezes the requested
 * plan here before dispatch; Fitness later derives attributed observations from
 * its own session records, stores one assessment per attempt, and publishes only
 * the normalized verdict/pointer back to School.
 *
 * An attempt changes one step at a time: every operation on it waits for the one
 * before (`#turn`), so two submissions cannot both decide it. The verdict is
 * stored together with a pending publication, and stays pending until School
 * says it has closed the lesson (`acknowledgeAssessment`). Until then the same
 * verdict is published again on a repeated submission, and School can ask for it
 * (`pendingAssessments`).
 */
import { evaluateSchoolFitnessAttempt } from "../domain/schoolCourseAssessment.mjs";
import { revisionFor } from "../../../../learning/school/server/domain-fitness-course.mjs";
import { SessionId } from "../domain/value-objects/SessionId.mjs";
import { strengthEvidence } from "../domain/workout/strengthEvidence.mjs";
import { serializeSession } from "./sessionRecords.mjs";

export class FitnessSchoolCourseService {
  #store; #sessions; #publications; #clock; #logger; #defaultHouseholdId; #turns = new Map();
  constructor({ attemptStore, sessionService, publications = null, clock, defaultHouseholdId = null, logger = console } = {}) {
    if (!attemptStore) throw new Error('FitnessSchoolCourseService requires attemptStore');
    if (typeof clock !== 'function') throw new Error('FitnessSchoolCourseService requires clock');
    this.#store = attemptStore;
    this.#sessions = sessionService;
    this.#publications = publications;
    this.#clock = clock;
    this.#defaultHouseholdId = defaultHouseholdId;
    this.#logger = logger;
  }

  async prepare({ workSessionId, learnerId, unitId, activity, householdId = null }) {
    return this.#turn(workSessionId, householdId, async (home) => {
      const existing = await this.#store.get(workSessionId, home);
      if (existing) return publicAttempt(existing);
      const now = this.#now();
      const record = {
        schema: 'fitness.school-attempt/v1', workSessionId, learnerId, unitId,
        provider: 'fitness', courseRevision: activity.courseRevision,
        policyRevision: activity.policyRevision, source: structuredClone(activity.source ?? null),
        segments: structuredClone(activity.segments), successPolicy: structuredClone(activity.successPolicy),
        status: 'prepared', preparedAt: now, acceptedAt: null, declinedAt: null,
        fitnessSessionIds: [], assessment: null,
      };
      await this.#store.put(record, home);
      this.#logger.info?.('fitness.school-attempt.prepared', { workSessionId, learnerId, unitId, courseRevision: activity.courseRevision });
      return record;
    });
  }

  async get(workSessionId, householdId = null) {
    return publicAttempt(await this.#store.get(workSessionId, this.#home(householdId)));
  }

  async accept({ workSessionId, learnerId, householdId = null }) {
    return this.#turn(workSessionId, householdId, async (home) => {
      const record = await this.#owned(workSessionId, learnerId, home);
      if (record.assessment) return publicAttempt(record);
      const updated = { ...record, status: 'accepted', acceptedAt: record.acceptedAt ?? this.#now(), declinedAt: null };
      await this.#store.put(updated, home);
      await this.#publish('accepted', {
        workSessionId, learnerId, unitId: record.unitId, provider: 'fitness',
        courseRevision: record.courseRevision, policyRevision: record.policyRevision,
        acceptedAt: updated.acceptedAt,
      });
      this.#logger.info?.('fitness.school-attempt.accepted', { workSessionId, learnerId });
      return updated;
    });
  }

  async decline({ workSessionId, learnerId, householdId = null }) {
    return this.#turn(workSessionId, householdId, async (home) => {
      const record = await this.#owned(workSessionId, learnerId, home);
      if (record.assessment) return publicAttempt(record);
      const updated = { ...record, status: 'declined', declinedAt: this.#now() };
      await this.#store.put(updated, home);
      this.#logger.info?.('fitness.school-attempt.declined', { workSessionId, learnerId });
      return updated;
    });
  }

  async assess({ workSessionId, learnerId, fitnessSessionIds = [], clientObservations = {}, householdId = null }) {
    return this.#turn(workSessionId, householdId, async (home) => {
      const record = await this.#owned(workSessionId, learnerId, home);
      if (record.assessment) {
        // The first verdict stands. School may never have heard it.
        if (record.publication?.status === 'pending') await this.#publish('assessed', assessedFact(record));
        return publicAttempt(record);
      }
      if (record.status !== 'accepted') throw new Error('School attempt has not been accepted');
      // One session has several spellings (`fs_…`, a formatted stamp): one ID each.
      const ids = [...new Set(fitnessSessionIds.map((id) => SessionId.sanitize(id)).filter(Boolean))];
      const sessions = [];
      for (const id of ids) {
        // eslint-disable-next-line no-await-in-loop
        const session = await this.#sessions?.getSession?.(id, home, { decodeTimeline: true });
        if (session) sessions.push(serializeSession(session));
      }
      const trusted = deriveObservations({ record, learnerId, sessions });
      // Only media/segment observations may come from the coordinator. Sensor,
      // strength and memo evidence are always re-derived from Fitness records.
      const observations = mergeClientPlaybackObservations(trusted, clientObservations);
      const evaluated = evaluateSchoolFitnessAttempt({ policy: record.successPolicy, observations });
      const assessment = {
        assessmentId: `fitness-assessment:${workSessionId}:${record.policyRevision}`,
        assessedAt: this.#now(), result: evaluated.result, criteria: evaluated.criteria,
        observations, sourceRefs: ids.map((sessionId) => ({ kind: 'fitness-session', sessionId })),
        evidenceRevision: revisionFor({ ids, observations }),
      };
      const updated = { ...record, status: 'assessed', fitnessSessionIds: ids, assessment, publication: { status: 'pending' } };
      await this.#store.put(updated, home);
      await this.#publish('assessed', assessedFact(updated));
      this.#logger.info?.('fitness.school-attempt.assessed', { workSessionId, learnerId, result: assessment.result, assessmentId: assessment.assessmentId });
      return publicAttempt(updated);
    });
  }

  /**
   * Verdicts School has not said it closed. `tracked` is false for a verdict
   * stored before publications were recorded: nobody knows whether it arrived.
   * @returns {Promise<Array<{fact: Object, tracked: boolean}>>}
   */
  async pendingAssessments(householdId = null) {
    const records = await this.#store.list(this.#home(householdId));
    return records.filter((record) => record.assessment && record.publication?.status !== 'delivered')
      .map((record) => ({ fact: assessedFact(record), tracked: record.publication?.status === 'pending' }));
  }

  /** School has closed the lesson from this verdict: stop offering it. */
  async acknowledgeAssessment({ workSessionId, assessmentId, householdId = null }) {
    return this.#turn(workSessionId, householdId, async (home) => {
      const record = await this.#store.get(workSessionId, home);
      if (!record?.assessment || record.assessment.assessmentId !== assessmentId) return false;
      if (record.publication?.status !== 'delivered') {
        await this.#store.put({ ...record, publication: { status: 'delivered', deliveredAt: this.#now() } }, home);
      }
      return true;
    });
  }

  /** The write is already stored, so a bus that fails is a warning, never a failed request. */
  async #publish(kind, fact) {
    try {
      await this.#publications?.[kind]?.(fact);
    } catch (error) {
      this.#logger.warn?.('fitness.school-attempt.publish-failed', { kind, workSessionId: fact.workSessionId, error: error?.message });
    }
  }

  #home(householdId) { return householdId || this.#defaultHouseholdId; }

  /** Run `step` after every earlier step on the same attempt of the same household. */
  async #turn(workSessionId, householdId, step) {
    const home = this.#home(householdId);
    const key = JSON.stringify([home, workSessionId]);
    const turn = (this.#turns.get(key) ?? Promise.resolve()).then(() => step(home));
    const tail = turn.catch(() => {});
    this.#turns.set(key, tail);
    try {
      return await turn;
    } finally {
      if (this.#turns.get(key) === tail) this.#turns.delete(key);
    }
  }

  async #owned(id, learnerId, home) {
    const record = await this.#store.get(id, home);
    if (!record) throw new Error('School Fitness attempt not found');
    if (record.learnerId !== learnerId) throw new Error('learner does not own this School attempt');
    return record;
  }
  #now() { return this.#clock().toISOString(); }
}

/** An attempt as its callers see it; the publication is this service's own bookkeeping. */
function publicAttempt(record) {
  if (!record) return record;
  const { publication: _publication, ...attempt } = record;
  return attempt;
}

/** The fact School closes the lesson from. The same record always gives the same fact. */
function assessedFact(record) {
  const { assessment } = record;
  return {
    workSessionId: record.workSessionId, learnerId: record.learnerId, unitId: record.unitId, provider: 'fitness',
    courseRevision: record.courseRevision, policyRevision: record.policyRevision,
    assessmentId: assessment.assessmentId, assessedAt: assessment.assessedAt, result: assessment.result,
    criteria: assessment.criteria, observations: normalizedSchoolMeasures(assessment.observations),
  };
}

export function deriveObservations({ record, learnerId, sessions }) {
  let totalTicks = 0; let hrTicks = 0; let cadenceTicks = 0;
  const hr = []; const rpm = []; const zoneSeconds = {};
  const hrRanges = requestedRanges(record.successPolicy, 'heart_rate.seconds_in_range');
  const cadenceRanges = requestedRanges(record.successPolicy, 'cadence.seconds_in_range');
  const hrRangeSeconds = new Map(hrRanges.map((range) => [range.join(':'), 0]));
  const cadenceRangeSeconds = new Map(cadenceRanges.map((range) => [range.join(':'), 0]));
  let voiceCount = 0; let voiceDuration = 0; let completedSteps = 0; let plannedSteps = 0;
  let mediaSeconds = 0; let mediaItems = 0; let sensorTicks = 0;
  const completedWorkoutIds = new Set();
  // A course that names a saved workout is scored on that workout alone.
  const assignedWorkoutIds = new Set(record.segments.filter((segment) => segment.kind === 'saved-workout')
    .map((segment) => String(segment.workoutId)));
  for (const session of sessions) {
    const participant = session.participants?.[learnerId] ?? null;
    const summaryParticipant = session.summary?.participants?.[learnerId] ?? null;
    const interval = Number(session.timeline?.interval_seconds ?? session.timeline?.timebase?.intervalSeconds
      ?? ((session.timeline?.timebase?.intervalMs ?? 5000) / 1000)) || 5;
    const tickCount = Number(session.timeline?.tick_count ?? session.timeline?.timebase?.tickCount ?? 0);
    totalTicks += tickCount;
    if (participant || summaryParticipant) sensorTicks += tickCount;
    const hrSeries = decodedMetric(session, learnerId, 'heart_rate', 'hr');
    const rpmSeries = decodedMetric(session, learnerId, 'rpm', 'rpm');
    hr.push(...hrSeries.filter(Number.isFinite));
    rpm.push(...rpmSeries.filter(Number.isFinite));
    accumulateRangeSeconds(hrSeries, interval, hrRanges, hrRangeSeconds);
    accumulateRangeSeconds(rpmSeries, interval, cadenceRanges, cadenceRangeSeconds);
    hrTicks += hrSeries.filter(Number.isFinite).length || Math.round((participant?.active_seconds ?? 0) / interval);
    cadenceTicks += rpmSeries.filter(Number.isFinite).length;
    for (const [zone, seconds] of Object.entries(participant?.zone_time_seconds ?? {})) zoneSeconds[zone] = (zoneSeconds[zone] ?? 0) + Number(seconds || 0);
    const rosterIds = Object.keys(session.participants ?? {});
    const memos = (session.summary?.voiceMemos ?? session.events?.voice_memos ?? []).filter((memo) => {
      const attributedTo = memo?.learnerId ?? memo?.userId ?? memo?.attributedTo ?? null;
      if (attributedTo) return String(attributedTo) === String(learnerId);
      // Legacy memos carry no author. They are safely attributable only when
      // the saved Fitness session itself has exactly this one participant.
      return rosterIds.length === 1 && String(rosterIds[0]) === String(learnerId);
    });
    voiceCount += memos.length;
    voiceDuration += memos.reduce((sum, memo) => sum + Number(memo.durationSeconds ?? memo.duration_seconds ?? 0), 0);
    for (const run of session.strength?.runs ?? []) {
      const evidence = strengthEvidence(run, learnerId);
      if (!evidence || (assignedWorkoutIds.size && !assignedWorkoutIds.has(evidence.workoutId))) continue;
      completedSteps += evidence.completedSteps;
      plannedSteps += evidence.plannedSteps;
      if (evidence.workoutId && evidence.completedSteps > 0) completedWorkoutIds.add(evidence.workoutId);
    }
    const sessionMedia = Array.isArray(session.summary?.media) ? session.summary.media : [];
    mediaItems += sessionMedia.length;
    mediaSeconds += sessionMedia.reduce((sum, media) => sum + Number(media.durationMs ?? 0) / 1000, 0);
    if (!hr.length && Number.isFinite(summaryParticipant?.hr_avg)) hr.push(summaryParticipant.hr_avg);
  }
  const plannedMedia = record.segments.filter((segment) => segment.kind === 'plex-video' && segment.required !== false)
    .reduce((sum, segment) => sum + Number(segment.durationSeconds ?? 0), 0);
  let remainingMediaItems = mediaItems;
  const completedSegments = record.segments.reduce((count, segment) => {
    if (segment.kind === 'plex-video') {
      if (remainingMediaItems <= 0) return count;
      remainingMediaItems -= 1;
      return count + 1;
    }
    if (segment.kind === 'saved-workout') {
      return count + (completedWorkoutIds.has(String(segment.workoutId)) ? 1 : 0);
    }
    if (segment.kind === 'sensor-block') return count + (sensorTicks > 0 ? 1 : 0);
    if (segment.kind === 'voice-reflection') return count + (voiceCount > 0 ? 1 : 0);
    return count;
  }, 0);
  return {
    segments: { completed: completedSegments, in_order: sessions.length > 0 },
    media: { elapsed_seconds: mediaSeconds, completion_ratio: plannedMedia > 0 ? Math.min(1, mediaSeconds / plannedMedia) : 0 },
    heart_rate: {
      coverage_ratio: totalTicks > 0 ? Math.min(1, hrTicks / totalTicks) : 0,
      average_bpm: average(hr), max_bpm: maximum(hr),
      seconds_in_range: rangeObservations(hrRanges, hrRangeSeconds),
      seconds_in_zone: zoneSeconds,
    },
    cadence: {
      coverage_ratio: totalTicks > 0 ? Math.min(1, cadenceTicks / totalTicks) : 0,
      average_rpm: average(rpm), max_rpm: maximum(rpm),
      seconds_in_range: rangeObservations(cadenceRanges, cadenceRangeSeconds),
    },
    strength: { completed_steps: completedSteps, planned_steps: plannedSteps },
    voice_memo: { count: voiceCount, duration_seconds: voiceDuration },
  };
}

function mergeClientPlaybackObservations(trusted, client) {
  const ratio = Number(client?.media?.completion_ratio);
  const elapsed = Number(client?.media?.elapsed_seconds);
  const completed = Number(client?.segments?.completed);
  return {
    ...trusted,
    media: {
      elapsed_seconds: Number.isFinite(elapsed) ? Math.max(trusted.media.elapsed_seconds, elapsed) : trusted.media.elapsed_seconds,
      completion_ratio: Number.isFinite(ratio) ? Math.max(trusted.media.completion_ratio, Math.min(1, ratio)) : trusted.media.completion_ratio,
    },
    segments: {
      completed: Number.isFinite(completed) ? Math.max(trusted.segments.completed, completed) : trusted.segments.completed,
      in_order: trusted.segments.in_order && client?.segments?.in_order !== false,
    },
  };
}

function decodedMetric(session, learnerId, metric, compact) {
  const series = session.timeline?.series ?? {};
  const participantSeries = session.timeline?.participants?.[learnerId] ?? {};
  const value = series[`user:${learnerId}:${metric}`]
    ?? series[`${learnerId}:${compact}`]
    ?? participantSeries[metric]
    ?? participantSeries[compact]
    ?? [];
  return Array.isArray(value) ? value : [];
}
function requestedRanges(policy, metric) {
  const found = new Map();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.metric === metric && Array.isArray(node.range) && node.range.length === 2) {
      found.set(node.range.join(':'), node.range.map(Number));
    }
    for (const child of node.all ?? node.any ?? node.atLeast?.of ?? []) visit(child);
  };
  visit(policy);
  return [...found.values()];
}
function accumulateRangeSeconds(series, interval, ranges, totals) {
  for (const value of series) {
    if (!Number.isFinite(value)) continue;
    for (const [min, max] of ranges) {
      if (value >= min && value <= max) totals.set(`${min}:${max}`, totals.get(`${min}:${max}`) + interval);
    }
  }
}
function rangeObservations(ranges, totals) {
  return ranges.map(([min, max]) => ({ min, max, seconds: totals.get(`${min}:${max}`) ?? 0 }));
}
const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const maximum = (values) => values.length ? Math.max(...values) : null;
function normalizedSchoolMeasures(observations) {
  return {
    engagements: 1,
    completions: observations.segments.completed,
    durationMs: Math.round(observations.media.elapsed_seconds * 1000),
  };
}

export default FitnessSchoolCourseService;
