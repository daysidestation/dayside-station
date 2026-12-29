import { presentPublicResources } from '#api/v1/presenters/publicResourceRefs.mjs';
import { crossSiteRefusal } from '#system/http/middleware/crossSiteGuard.mjs';
import express from 'express';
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

function projectLesson({ id, title, goals, prerequisites, revision, activities }) {
  return { id, title, goals, prerequisites, revision, activities: activities.map(activity => {
    const { slotId, section, provider, config, selection, progression, cues, retry } = activity;
    return {
      slotId, section, provider, selection, progression,
      config: projectConfig(config), alternatives: activity.alternatives?.map(projectConfig), fallback: activity.fallback,
      retry: retry && { maxAttempts: retry.maxAttempts, fallback: retry.fallback },
      cues: cues?.map(({ operation, waitFor, args, favorite }) => ({
        operation, waitFor, favorite, args: args && { text: args.text, source: args.source },
      })),
    };
  }) };
}

function projectDefinition(value) {
  if (!value.plans) return projectLesson(value);
  const { id, title, goals, pacing, revision, plans } = value;
  return { id, title, goals, pacing, revision, plans: plans.map(projectLesson) };
}

function projectLibrary({ programs, materials }) {
  return {
    programs: programs.map(({ id, revision, retired, adoptedRevision, draft, versions }) =>
      ({ id, revision, retired, adoptedRevision, draft: projectDefinition(draft), versions: versions.map(projectDefinition) })),
    materials: materials.map(({ owner, id, title, revision }) => ({ owner, id, title, revision })),
  };
}

export function instructRouter({ readCourses, readToday, readPerson, programs, logger }) {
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
  const library = (run, allowed = []) => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const post = req.method === 'POST';
      if (!req.authIdentity || (post && (crossSiteRefusal(req) || !(req.get('Origin') || req.get('Sec-Fetch-Site') === 'same-origin')))) {
        return res.status(403).json({ error: 'Access denied' });
      }
      if (Object.keys(req.query).length || (post && (!req.is('application/json') || !req.body
          || Array.isArray(req.body) || typeof req.body !== 'object' || Object.keys(req.body).some(key => !allowed.includes(key))))) {
        return res.status(400).json({ error: 'Invalid library request' });
      }
      const service = programs.bind({ identity: req.authIdentity, householdId: req.householdId });
      return res.json(await run(service, req.body, req.method === 'HEAD'));
    } catch (error) {
      if (error.code === 'instruct_denied') return res.status(403).json({ error: 'Access denied' });
      if (error.code === 'invalid_program') return res.status(400).json({ error: error.message });
      if (['retired', 'stale_revision'].includes(error.code)) return res.status(409).json({ error: error.message });
      if (error.code === 'material_unavailable') return res.status(422).json({ error: error.message });
      logger?.error?.('instruct.library.failed', { code: error.code ?? 'unavailable' });
      return sendInternalError(res, { error: 'Library unavailable' });
    }
  };
  router.get('/library', library(async (service, _, head) => projectLibrary(await service.library(head))));
  router.post('/library/preview', library(async (service, input) => {
    const { plans, term } = await service.preview(input);
    return { plans: plans.map(projectLesson), term: term && projectTerm(term) };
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
  return router;
}
