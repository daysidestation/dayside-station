import { describe, expect, it } from 'vitest';
import { GOAL_SOURCES } from '../../../portable/goalSources.mjs';
import { goalReading, manualStreak, scheduled, trackingSettings, initialTracking } from './goalTracking.js';

const monday = '2026-12-28';
const tracking = { source: 'manual', focus: 'pending', days: [1, 3, 5], checkIns: ['2026-12-23', '2026-12-25'] };
const goal = { name: 'Practice', state: 'committed', tracking };

describe('Goal tracking', () => {
  it('only surfaces a chosen, active goal on a scheduled day', () => {
    expect(scheduled(goal, monday)).toBe(true);
    expect(scheduled(goal, '2026-12-29')).toBe(false);
    expect(scheduled({ ...goal, tracking: initialTracking }, monday)).toBe(false);
    expect(scheduled({ ...goal, tracking: undefined }, monday)).toBe(false);
    for (const state of ['achieved','failed','paused','evolved','invalidated','abandoned']) {
      expect(scheduled({ ...goal, state }, monday)).toBe(false);
    }
  });
  it('counts only consecutive scheduled check-ins and gives today time to finish', () => {
    expect(manualStreak(tracking, monday)).toBe(2);
    expect(manualStreak(tracking, '2026-12-29')).toBe(0);
    expect(manualStreak({ ...tracking, checkIns: [...tracking.checkIns, monday] }, monday)).toBe(3);
  });
  it('retains only settings for the chosen source, never readings or old check-ins', () => {
    expect(trackingSettings({ ...tracking, sourceId: 'x', target: 23 })).toEqual({
      source: 'manual', focus: 'pending', days: [1, 3, 5],
    });
    expect(trackingSettings({ ...tracking, days: [] })).toBeNull();
    expect(trackingSettings({ ...tracking, source: 'entropy' })).toBeNull();
    for (const target of [0, -1, 1441, 0.25, '']) expect(trackingSettings({ ...tracking, source: 'exercise', target })).toBeNull();
  });
  it('checks an exercise target against a dated observation without assuming missing data is zero', () => {
    const read = exercise => goalReading({ tracking: { source: 'exercise', target: 30 } }, { exercise }, monday);
    expect(read({ date: monday, value: 0 })).toMatchObject({ progress: 0, met: false });
    expect(read({ date: monday, value: 60 })).toMatchObject({ progress: 1, met: true });
    expect(read({ date: '2026-12-27', value: 60 })).toMatchObject({ progress: null, met: false });
    expect(read({ error: 'private' })).toMatchObject({ detail: 'Source unavailable', met: false });
  });
  it('uses the existing reminder status and label, including count-based reminders', () => {
    const read = item => goalReading({ tracking: { source: 'entropy', sourceId: 'books' } },
      { entropy: { items: [{ ...item, id: 'books', label: '5 left' }] } }, monday);
    expect(read({ met: true })).toMatchObject({ detail: '5 left', met: true });
    expect(read({ met: false }).met).toBe(false);
    expect(read({ met: null }).met).toBe(false);
  });
  it.each(Object.keys(GOAL_SOURCES))('provides a label and display status for %s', source => {
    const result = goalReading({ tracking: { ...tracking, source, target: 10 } },
      { exercise: { value: null }, entropy: { items: [] }, school: { items: [] } }, monday);
    expect(result.label).toBeTruthy();
    expect(result.detail).toBeTruthy();
    expect(result.met).toBe(false);
  });
});
