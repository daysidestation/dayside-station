import { presentPublicResources } from '#api/v1/presenters/publicResourceRefs.mjs';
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

export function instructRouter({ readCourses, readToday, readPerson, logger }) {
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
  return router;
}
