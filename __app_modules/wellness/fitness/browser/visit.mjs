import { IconBarbell } from '@tabler/icons-react';
import { lazy } from 'react';
import { readPlan, readWorkout, startWorkout, summary } from '../shared/setList.mjs';

const Stage = lazy(() => import('./visit/SharedSets.jsx').then(module => ({ default: module.SharedSets })));
const Picker = lazy(() => import('./visit/SetListPicker.jsx').then(module => ({ default: module.SetListPicker })));

/** Coaching a set list with a shared count: a visit's activity, in the shape Calling's `portable/providers.mjs` describes. */
export const coachSets = Object.freeze({
  label: 'Coach sets', about: 'A set list with a count both can see', icon: IconBarbell, Picker, Stage,
  words: { name: 'Sets', start: 'Start', give: 'Let them count', take: 'Take back the count', leading: 'You count', close: 'Close set list' },
  readData: readPlan,
  start: ({ data }) => startWorkout({ plan: data }),
  readPlace: (raw, { data }) => readWorkout(raw, { plan: data }),
  summary: (at, { data }) => summary(at, data),
});
