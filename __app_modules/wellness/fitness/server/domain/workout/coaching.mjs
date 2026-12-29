import { makeWorkout } from './workout.mjs';
import { makeStrengthRun } from './strengthLog.mjs';
import { Session } from '../entities/Session.mjs';

export function singleTarget(plan) {
  const [group] = plan.groups;
  const exercise = group?.exercises[0];
  return plan.groups.length === 1 && group.rounds === 1 && group.exercises.length === 1
    && exercise.reps > 0 ? exercise : null;
}

export function prescribe(plan, { sets, reps, restSeconds }) {
  const target = singleTarget(plan);
  if (Boolean(target) !== Boolean(sets)) return null;
  return target ? makeWorkout({ ...plan, groups: [{ exercises: [{ ...target, sets, reps, restSeconds }] }] }) : plan;
}

export function accepts(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const keys = Object.keys(input);
  const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
  switch (input.type) {
    case 'log': return keys.length === 3 && integer(input.index, 0, 399)
      && (input.reps === null || integer(input.reps, 1, 500));
    case 'playlist': return keys.length === 2 && typeof input.id === 'string' && /^[a-zA-Z0-9_-]{0,64}$/.test(input.id);
    case 'duck': return keys.length === 2 && typeof input.enabled === 'boolean';
    case 'pause': case 'resume': case 'skip': return keys.length === 1;
    default: return false;
  }
}

export function position(ref, plan, now) {
  const { steps, playlist } = plan;
  const state = ref ? JSON.parse(ref) : { start: now, index: 0, reps: [], playlist, duck: false };
  if (!Number.isSafeInteger(state.start) || !Number.isSafeInteger(state.index)
    || state.index < 0 || state.index > steps.length || !Array.isArray(state.reps)
    || steps.slice(0, state.index).filter(step => step.kind === 'work').length !== state.reps.length) {
    throw new Error('Invalid workout position');
  }
  if (state.until !== undefined && now >= state.until) {
    delete state.until;
    state.index++;
  }
  return state;
}

export function advance(position, plan, { action, input }, now) {
  const state = { ...position };
  const { steps, playlists } = plan;
  const step = steps[state.index];
  if (action === 'hold' && state.until !== undefined) {
    state.held = state.until - now;
    delete state.until;
  }
  if (action === 'resume' && state.held !== undefined) {
    state.until = now + state.held;
    delete state.held;
  }
  if (action !== 'activity') return state;
  if (!step || !accepts(input)) return null;
  switch (input.type) {
    case 'playlist':
      if (input.id && !playlists.some(p => p.id === input.id)) return null;
      state.playlist = input.id;
      break;
    case 'duck':
      state.duck = input.enabled;
      break;
    case 'pause':
      if (state.until === undefined) return null;
      state.paused = state.until - now;
      delete state.until;
      break;
    case 'resume':
      if (state.paused === undefined) return null;
      state.until = now + state.paused;
      delete state.paused;
      break;
    case 'skip':
      if (step.kind !== 'rest' || state.paused !== undefined) return null;
      delete state.until;
      state.index++;
      break;
    case 'log':
      if (step.kind !== 'work' || input.index !== state.index || (step.reps == null) !== (input.reps == null)) return null;
      state.reps = [...state.reps, input.reps];
      state.index++;
      if (steps[state.index]?.kind === 'rest') state.until = now + steps[state.index].seconds * 1000;
      break;
  }
  return state;
}

export function finishedSession({ state, plan, sessionId, now, completedAt, participantId, context, timezone, resource }) {
  const session = new Session({ sessionId, timezone, startTime: state.start, endTime: now,
    durationMs: Math.max(0, now - state.start), participants: { [participantId]: { id: participantId } },
    metadata: { coaching: context } });
  if (context.kind === 'video') {
    session.addEvent('media', { data: {
      contentId: resource.id, revision: resource.revision, title: resource.id.split('/').at(-1),
      participantId, confirmedBy: context.actorId, confirmedAt: completedAt,
    } }, now);
    return session;
  }
  const steps = plan.steps.slice(0, state.index).filter(step => step.kind === 'work');
  const run = makeStrengthRun({ workout: plan.workout, completedSteps: steps, participants: [participantId], completedAt });
  if (!run) return null;
  session.addStrengthRun({ ...run, workSets: steps.map(({ groupIndex, slug, setNumber }, index) =>
    ({ groupIndex, slug, setNumber, reps: state.reps[index] })) });
  return session;
}
