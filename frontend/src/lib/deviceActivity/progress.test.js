import { describe, expect, it } from 'vitest';
import cases from '../../../../shared/contracts/device-activity/reader-cases.json';
import { progressOf } from '../../../../shared/contracts/device-activity/contexts.mjs';
import { clock, currentAt, progressText } from './progress.js';

const seconds = { unit: 'seconds', direction: 'up', current: 102, total: 250, advancing: true, rate: 1 };

describe('progress', () => {
  it('moves with its own speed until its end, and stands still when paused', () => {
    expect(currentAt(seconds, 1000, 11_000)).toBe(112);
    expect(currentAt({ ...seconds, rate: 2 }, 1000, 11_000)).toBe(122);
    expect(currentAt(seconds, 1000, 999_000)).toBe(250);
    expect(currentAt({ ...seconds, advancing: false }, 1000, 11_000)).toBe(102);
    expect(currentAt({ ...seconds, direction: 'down' }, 0, 500_000)).toBe(0);
    expect(currentAt({ unit: 'none' }, 0, 1)).toBeNull();
  });
  it('never invents a page or a photo between two reports', () => {
    expect(currentAt({ unit: 'items', direction: 'up', current: 3, total: 9, advancing: true, rate: 0.2 }, 0, 60_000)).toBe(3);
  });
  it('uses the same words as the phone', () => {
    const { snapshot, progressWords } = cases.find(c => c.progressWords);
    const said = Object.fromEntries(snapshot.activities.map(entry => [entry.id, progressText(progressOf(entry)) ?? '']));
    expect(said).toEqual(progressWords);
  });
  it('says it in words, whatever is counted', () => {
    const say = (unit, more) => progressText({ unit, direction: 'up', current: 4, total: 52, ...more });
    expect(progressText(seconds)).toBe('1:42 of 4:10');
    expect(progressText({ ...seconds, total: undefined })).toBe('1:42');
    expect(progressText({ ...seconds, direction: 'down' })).toBe('1:42 left');
    expect([say('pages'), say('pages', { to: 5 }), say('pages', { to: 4 })]).toEqual(['Page 4 of 52', 'Pages 4–5 of 52', 'Page 4 of 52']);
    expect([say('items', { noun: 'photo' }), say('items', { noun: 'measure', to: 7 }), say('items')]).toEqual(['Photo 4 of 52', 'Measures 4–7 of 52', '4 of 52']);
    expect([say('tasks'), say('tasks', { current: 1, total: 1 }), say('rounds', { total: undefined }), say('rings')])
      .toEqual(['4 of 52 tasks', '1 of 1 task', 'Round 4', '4 of 52 rings']);
    expect([progressText(null), progressText({ unit: 'none' })]).toEqual([null, null]);
  });
  it('writes hours only when there are some', () => {
    expect([clock(65), clock(3725)]).toEqual(['1:05', '1:02:05']);
  });
});
