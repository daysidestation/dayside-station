import { IconHourglass } from '@tabler/icons-react';
import { lazy } from 'react';

const View = lazy(() => import('./SharedTimer.jsx').then(module => ({ default: module.SharedTimer })));
const Picker = lazy(() => import('./TimerPicker.jsx').then(module => ({ default: module.TimerPicker })));
const MOST = 3 * 60 * 60;
const whole = (value, from, to) => Number.isInteger(value) && value >= from && value <= to;

/** Seconds still to go. A running timer keeps the moment it ends, so a page that was reloaded is right at once. */
export const secondsLeft = (at, now) => (at.endsAt ? Math.max(0, Math.ceil((at.endsAt - now) / 1000)) : at.left);
export const run = (at, now) => ({ endsAt: now + at.left * 1000, left: at.left });
export const pause = (at, now) => ({ endsAt: null, left: secondsLeft(at, now) });

/** A countdown both ends see, for a turn, a rest or practice. */
export const countDown = Object.freeze({
  label: 'Count down', about: 'A timer for turns, rests or practice', icon: IconHourglass, Picker, View, compact: true,
  words: { name: 'Timer', start: 'Open', give: 'Let them run it', take: 'Take back the timer', leading: 'You run the timer', close: 'Close timer' },
  readData: raw => (whole(raw?.seconds, 1, MOST) ? { seconds: raw.seconds } : null),
  start: ({ data }) => ({ endsAt: null, left: data.seconds }),
  readPlace: (raw, { data }) => (whole(raw?.left, 0, data.seconds) && (raw.endsAt === null || whole(raw.endsAt, 1, Number.MAX_SAFE_INTEGER))
    ? { endsAt: raw.endsAt, left: raw.left } : null),
});
