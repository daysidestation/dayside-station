import { registerScores } from './scores.mjs';
import { presentPublicResources } from '#api/v1/presenters/publicResourceRefs.mjs';
import { crossSiteRefusal } from '#system/http/middleware/crossSiteGuard.mjs';
import express from 'express';
import { streamMediaResourceWithRanges } from '#system/http/streamFile.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';

const schedule = rows => rows?.map(({ day, time, title, participantName, instructorName }) =>
  ({ day, time, title, participantName, instructorName })) ?? null;
const history = rows => rows?.map(({ day, by, text }) => ({ day, by, text })) ?? null;

function projectCourses({ courses }) {
  return { courses: courses.map(({ courseId, title, subject, posterUrl, learners }) => ({
    courseId, title, subject, posterUrl: presentPublicResources(posterUrl),
    learners: learners.map(({ id, name, completed, total }) => ({ id, name, completed, total })),
  })) };
}

function projectToday({ studyDay, roster, appointments }) {
  return {
    studyDay, appointments: schedule(appointments),
    roster: roster.map(({ id, name, completed, total, state, subjects, reviewCount, stuck }) => ({
      id, name, state, subjects, reviewCount, completed, total,
      stuck: stuck.map(({ sessionId, title, posterUrl }) => ({ sessionId, title, posterUrl: posterUrl && presentPublicResources(posterUrl) })),
    })),
  };
}

function projectPerson({ participantId, studyDay, week, instructors, appointments, feedback, interventions }) {
  return {
    participantId, studyDay, instructors: instructors.map(({ id, name }) => ({ id, name })), appointments: schedule(appointments),
    week: week.map(({ day, state }) => ({ day, state })),
    feedback: history(feedback), interventions: history(interventions),
  };
}

function projectConfig({ instructions, tempo, material }) {
  return { instructions, tempo, material: material && { owner: material.owner, id: material.id, revision: material.revision } };
}

function projectTerm({ asOf, today, occurrences }) {
  return {
    asOf, today,
    occurrences: occurrences.map(({ key, runId, position, originalDate, effectiveDate, skipped, absent, collision, planId, rows }) => ({
      key, runId, position, originalDate, effectiveDate, skipped, absent, collision, planId,
      rows: rows.map(({ slotId, selection, reason }) => ({ slotId, selection, reason })),
    })),
  };
}

function projectLesson({ id, title, goals, prerequisites, revision, activities }, author = false) {
  return { id, title, goals, prerequisites, revision, activities: activities.map(activity => {
    const { slotId, section, provider, config, selection, progression, cues, retry } = activity;
    return {
      slotId, section, provider, selection, progression,
      config: projectConfig(config), alternatives: activity.alternatives?.map(projectConfig), fallback: activity.fallback,
      retry: retry && { maxAttempts: retry.maxAttempts, fallback: retry.fallback },
      cues: cues?.map(({ operation, waitFor, args, favorite, display, privateNotes }) => ({
        operation, waitFor, favorite, display, ...(author && { privateNotes }),
        args: args && { text: args.text, source: args.source,
          ...(operation === 'clip' && { resource: { id: args.resource.id, revision: args.resource.revision },
            start: args.start, end: args.end, speed: args.speed, loop: args.loop, mix: args.mix }) },
      })),
    };
  }) };
}

function projectDefinition(value) {
  if (!value.plans) return projectLesson(value, true);
  const { id, title, goals, pacing, revision, plans } = value;
  return { id, title, goals, pacing, revision, plans: plans.map(plan => projectLesson(plan, true)) };
}

function projectLibrary({ programs, materials, clips }) {
  return {
    ...(clips && { clips: clips.map(({ id, revision, title, duration, study, captureDisabled }) =>
      ({ id, revision, title, duration, study, captureDisabled })) }),
    programs: programs.map(({ id, revision, retired, adoptedRevision, draft, versions }) =>
      ({ id, revision, retired, adoptedRevision, draft: projectDefinition(draft), versions: versions.map(projectDefinition) })),
    materials: materials.map(({ owner, id, title, revision }) => ({ owner, id, title, revision })),
  };
}

function projectAssignment({ key, runId, revision, effectiveDate, originalDate, position, planId, title, state, reason, rows, assignmentId, makeup, continuation }) {
  return { key, runId, revision, effectiveDate, originalDate, position, planId, title, state, reason, assignmentId, makeup,
    continuation: continuation && { sessionId: continuation.sessionId, state: continuation.state,
      provider: continuation.provider, handoff: continuation.handoff },
    rows: rows.map(({ slotId, selection, reason, stepKey, successor, config }) => ({
      slotId, selection, reason, stepKey, successor, config: config && projectConfig(config),
    })) };
}

function projectRuns({ learners, runs }) {
  return {
    learners: learners.map(({ id, name }) => ({ id, name: name || id })),
    runs: runs.map(({ runId, revision, participantId, program, term, entries, unallocated }) => {
      const { kind, timezone, rollover, dates, meeting_day } = term.calendar;
      return {
        runId, revision, participantId, title: program.title, ref: { id: program.id, revision: program.revision },
        term: { calendar: { kind, timezone, rollover, dates, meeting_day }, planId: term.planId,
          range: { count: term.range.count, from: term.range.from },
          exceptions: term.exceptions.map(({ key, move, absent, skipped, cells }) => ({
            key, move, absent, skipped, cells: cells?.map(({ planId, slotId, kind, input }) => ({ planId, slotId, kind, input })),
          })) },
        entries: entries.map(projectAssignment),
        unallocated: unallocated.map(({ planId, title }) => ({ planId, title })),
      };
    }),
  };
}

export function instructRouter({ oversight, assigned, scores, readCourses, readToday, readPerson, programs, enrollment, reviews, sessions, calls, logger }) {
  const router = express.Router();
  const read = (operation, project) => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const { participantId, studyDay } = req.query;
      const result = await operation.execute({ identity: req.authIdentity, householdId: req.householdId, checkOnly: req.method === 'HEAD', participantId, studyDay });
      return res.json(project(result));
    } catch (error) {
      if (error.code === 'instruct_denied') return res.status(403).json({ error: 'Access denied' });
      if (error.code === 'not_enrolled') return res.status(404).json({ error: 'Learner unavailable' });
      if (['invalid_study_day', 'invalid_learner'].includes(error.code)) return res.status(400).json({ error: 'Invalid learner or day' });
      logger?.error?.('instruct.read.failed', { code: error.code ?? 'unavailable' });
      return sendInternalError(res, { error: 'School is unavailable' });
    }
  };
  router.get('/today', read(readToday, projectToday));
  router.get('/people', read(readPerson, projectPerson));
  router.get('/courses', read(readCourses, projectCourses));
  const operation = (owner, run, allowed = [], query = []) => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const post = req.method === 'POST';
      if (!req.authIdentity || (post && (crossSiteRefusal(req) || !(req.get('Origin') || req.get('Sec-Fetch-Site') === 'same-origin')))) {
        return res.status(403).json({ error: 'Access denied' });
      }
      if (Object.keys(req.query).some(key => !query.includes(key)) || (post && (!req.is('application/json') || !req.body
          || Array.isArray(req.body) || typeof req.body !== 'object' || Object.keys(req.body).some(key => !allowed.includes(key))))) {
        return res.status(400).json({ error: 'Invalid request' });
      }
      const service = owner.bind({ identity: req.authIdentity, householdId: req.householdId });
      return res.json(await run(service, req.body, req.method === 'HEAD', req));
    } catch (error) {
      if (error.code === 'instruct_denied') return res.status(403).json({ error: 'Access denied' });
      if (['invalid_program', 'invalid_enrollment'].includes(error.code)) return res.status(400).json({ error: error.message });
      if (['retired', 'stale_revision', 'enrollment_conflict', 'call_busy'].includes(error.code)) return res.status(409).json({ error: error.message });
      if (['material_unavailable', 'call_unavailable'].includes(error.code)) return res.status(422).json({ error: error.message });
      logger?.error?.('instruct.operation.failed', { code: error.code ?? 'unavailable' });
      return sendInternalError(res, { error: 'Instruct unavailable' });
    }
  };
  router.get('/relationships', operation(oversight, async (service, _, head, req) => {
    const rows = await service.list(req.query.participantId);
    return { relationships: rows.map(({ id, personId, name, title, canStop, resourceId, discipline, condition, actions, effect,
      startsAt, expiresAt, active, approved, observationApproved, directionApproved, directorPresent, calling,
      unsupportedObservation, effective, sessionId, canAccept, canRevoke, state }) =>
      ({ id, personId, name, title, canStop, resourceId, discipline, condition, actions, effect, startsAt, expiresAt, active,
        approved, observationApproved, directionApproved, directorPresent, calling, unsupportedObservation,
        effective, sessionId, canAccept, canRevoke, state })) };
  }, [], ['participantId']));
  router.post('/relationships/revoke', operation(oversight, async (service, input) => {
    const { grantId, revokedAt } = await service.revoke(input.grantId);
    return { grantId, revokedAt };
  }, ['grantId']));
  router.post('/relationships/consent', operation(oversight, async (service, input) => {
    const { grantId, decision } = await service.consent(input);
    return { grantId, decision };
  }, ['grantId', 'sessionId', 'decision', 'token']));
  router.get('/assessment', operation(assigned, async (service, _, head, req) => {
    const { canGrade } = await service.assessment(req.query);
    return { canGrade };
  }, [], ['participantId', 'runId']));
  router.get('/assigned', operation(assigned, async (service, _, head, req) => {
    const { courses } = await service.list(req.query, head);
    return { courses: courses.map(({ runId, participantId, name, discipline, title, entries, progress, sessionId }) => ({
      runId, participantId, name, discipline, title, sessionId,
      entries: entries?.map(({ title, date }) => ({ title, date })),
      progress: progress && { completed: progress.completed, total: progress.total },
    })) };
  }, [], ['participantId', 'runId']));
  registerScores(router, scores);
  const library = (run, allowed) => operation(programs, run, allowed);
  router.get('/library', operation(programs, async (service, _, head, req) => projectLibrary(await service.library(head, req.query.clip, req.query.provider)), [], ['clip', 'provider']));
  router.get('/library/clip', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    try {
      if (Object.keys(req.query).some(key => !['id', 'revision'].includes(key))) return res.status(400).end();
      const service = programs.bind({ identity: req.authIdentity, householdId: req.householdId });
      const media = await service.clip(req.query, Boolean(req.headers.range));
      if (!media) return res.status(404).end();
      return streamMediaResourceWithRanges(req, res, media);
    } catch (error) {
      if (error.code === 'instruct_denied') return res.status(403).end();
      if (error.code === 'invalid_program') return res.status(400).end();
      if (error.code === 'media_unavailable') return res.status(404).end();
      logger?.error?.('instruct.clip.failed', { code: error.code ?? 'unavailable' });
      return sendInternalError(res, { error: 'Clip unavailable' });
    }
  });
  router.post('/library/preview', library(async (service, input) => {
    const { plans, term } = await service.preview(input);
    return { plans: plans.map(plan => projectLesson(plan)), term: term && projectTerm(term) };
  }, ['draft', 'ref', 'mode', 'term']));
  const receipt = ({ id, revision }) => ({ id, revision });
  router.post('/library/draft', library(async (service, { draft, expectedRevision }) =>
    receipt(await service.saveDraft(draft, expectedRevision)), ['draft', 'expectedRevision']));
  router.post('/library/publish', library(async (service, { draft, expectedRevision }) => {
    const programRef = receipt(await service.publish(draft, expectedRevision));
    return { id: programRef.id, revision: expectedRevision + 1, programRef };
  }, ['draft', 'expectedRevision']));
  router.post('/library/adopt', library(async (service, { ref, expectedRevision }) =>
    receipt(await service.adopt(ref, expectedRevision)), ['ref', 'expectedRevision']));
  router.post('/library/retire', library(async (service, { id, expectedRevision }) =>
    receipt(await service.retire(id, expectedRevision)), ['id', 'expectedRevision']));
  router.get('/enrollments', operation(enrollment, async (service, _, head) => projectRuns(await service.list(head))));
  router.get('/assignments', operation(sessions, async (service, _, head, req) => {
    const { participantId, assignments } = await service.assignments(req.query.participantId, head, req.query.host);
    return { participantId, assignments: assignments.map(projectAssignment) };
  }, [], ['participantId', 'host']));
  const write = (run, allowed = ['runId', 'key', 'expectedRevision']) =>
    operation(enrollment, async (service, input, _, req) => {
      if (allowed.some(name => !Object.hasOwn(input, name)) || (allowed.includes('key')
          && (typeof input.key !== 'string' || input.key.split(':')[0] !== input.runId
            || !Number.isSafeInteger(input.expectedRevision)))) {
        throw Object.assign(new Error('Check enrollment fields'), { code: 'invalid_enrollment' });
      }
      const { runId, revision } = await run(service, input, req.authIdentity.actor);
      return { runId, revision };
    }, allowed);
  router.post('/enrollments/enroll', write((service, input) => service.enroll(input), ['participantId', 'ref', 'term']));
  router.post('/enrollments/release', write((service, input) => service.early(input)));
  router.post('/enrollments/launch', write(async (service, input, actor) => {
    const { runId, launchRevision } = await service.launch(input.key, actor, input.expectedRevision);
    return { runId, revision: launchRevision };
  }));
  router.post('/enrollments/adjust', write((service, input) => service.adjust(input),
    ['runId', 'key', 'expectedRevision', 'slotId', 'input']));
  router.post('/enrollments/edit', write((service, input) => service.edit(input),
    ['runId', 'key', 'expectedRevision', 'edit', 'scope']));
  router.get('/reviews', operation(reviews, async (service, _, head) => {
    const items = await service.list(head);
    const changes = await service.corrections(head);
    const corrections = changes?.map(({ participantId, name, sessionId, unitId, studyDay }) =>
      ({ participantId, name, sessionId, unitId, studyDay }));
    return { corrections, items: items.map(({ runId, revision, participantId, name, key, slotId, stepKey,
      title, activity, effectiveDate, position, makeup, policy, reason, actions }) => ({
      runId, revision, participantId, name, key, slotId, stepKey, title, activity, effectiveDate, position,
      makeup, policy, reason, actions,
    })) };
  }));
  const decisionFields = ['runId', 'key', 'slotId', 'stepKey', 'expectedRevision', 'action'];
  router.post('/reviews/resolve', operation(reviews, async (service, input) => {
    if (!decisionFields.every(field => field === 'expectedRevision' ? Number.isSafeInteger(input[field]) :
      typeof input[field] === 'string') || input.key.split(':')[0] !== input.runId) {
      throw Object.assign(new Error('Check decision fields'), { code: 'invalid_enrollment' });
    }
    const { runId, revision, action, reason } = await service.resolve(input);
    return { runId, revision, action, reason };
  }, decisionFields));
  router.get('/calls', operation(calls, async (service, _, head) => ({
    places: (await service.places(head)).map(({ id, name, location, answer, kind, busy, people }) => ({ id, name, location, answer, kind, busy,
      people: people.map(person => ({ id: person.id, name: person.name })) })),
  })));
  router.post('/calls', operation(calls, async (service, input) => {
    const { callId, attemptId, topic, peerId, credential } = await service.start(input);
    return { callId, attemptId, topic, peerId, credential };
  }, ['deviceId', 'attemptId', 'peerId']));
  router.post('/calls/ring', operation(calls, async (service, input) => {
    const { answered, reason } = await service.ring(input);
    return { answered, ...(reason && { reason }) };
  }, ['callId']));
  router.post('/calls/resume', operation(calls, (service, input) => service.resume(input), ['callId']));
  router.post('/calls/leaving', operation(calls, (service, input) => service.leaving(input), ['callId', 'credential']));
  router.post('/calls/end', operation(calls, async (service, input) => {
    const { ended } = await service.end(input);
    return { ended };
  }, ['callId']));
  router.get('/sessions', operation(sessions, async (service, _, head) => ({
    sessions: (await service.list(head)).map(({ sessionId, title, mode, state, participantId, name, assignmentId, provider, handoff }) =>
      ({ sessionId, title, mode, state, participantId, name, assignmentId, provider, handoff })),
  })));
  router.post('/sessions', operation(sessions, async (service, input) => {
    const { sessionId } = await service.openSession(input);
    return { sessionId };
  }, ['instructions', 'mode', 'assignmentId', 'expectedRevision', 'participant']));
  return router;
}
