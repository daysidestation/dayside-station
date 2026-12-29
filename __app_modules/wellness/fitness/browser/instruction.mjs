import { lazy } from 'react';
import { readWorkout, suggestion } from '../shared/coaching.mjs';

const Lesson = lazy(() => import('./widgets/FitnessInstruction/CoachControls.jsx'));
const Editor = lazy(() => import('./widgets/FitnessInstruction/WorkoutBuilder.jsx').then(module => ({ default: module.CoachBuilder })));

export function createFitnessProvider({ library } = {}) {
  return {
    Lesson, Editor, library, suggestion, label: 'Fitness workout', progression: 'completion',
    initial: () => null,
    describe(material) {
      const item = readWorkout(material);
      if (!item) return 'Choose a workout';
      return item.id === '@video' ? 'Complete video' : item.id + (item.sets ? ' · ' + item.sets + ' × ' + item.reps : '');
    },
    validate: (config, mode) => Boolean(readWorkout(config?.material)) && ['supervised', 'instructor-led'].includes(mode),
    open: (snapshot, { direct }) => ({ direct, sessionId: snapshot.sessionId, slotId: snapshot.slotId }),
    dispatch: (handle, input) => handle.direct?.('activity', input),
    observe(ctx, handle, stream) {
      return ctx.observe?.(handle.sessionId, handle.slotId, stream) ?? (() => {});
    },
    close(handle) { handle.direct = null; },
  };
}
