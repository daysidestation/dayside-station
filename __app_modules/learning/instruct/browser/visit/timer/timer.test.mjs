import { expect, it } from 'vitest';
import { countDown, pause, run, secondsLeft } from './timer.mjs';

const activity = { data: countDown.readData({ seconds: 60 }) };
it('runs to a moment, so a page that was reloaded shows the right time', () => {
  const going = run(countDown.start(activity), 1_000);
  expect(secondsLeft(going, 11_000)).toBe(50);
  expect(secondsLeft(going, 90_000)).toBe(0);
  expect(pause(going, 11_000)).toEqual({ endsAt: null, left: 50 });
  expect(countDown.readPlace(going, activity)).toEqual(going);
});
it('refuses what is not a timer', () => {
  for (const raw of [null, {}, { seconds: 0 }, { seconds: 1.5 }]) expect(countDown.readData(raw)).toBeNull();
  for (const raw of [null, { left: 61, endsAt: null }, { left: 5 }]) expect(countDown.readPlace(raw, activity)).toBeNull();
});
