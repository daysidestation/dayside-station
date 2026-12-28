// @vitest-environment dayside-dom
import { expect, it } from 'vitest';
import { makeTile } from '../../../../../shared/contracts/studyDashboard.mjs';
import { tileModel } from './tileModel.js';

const tile = makeTile('audio');
const source = { kind: 'media', paced: false };
const first = { uid: '1', lastPlayed: '2027-01-01', complete: true };
const second = { uid: '2', lastPlayed: '2027-01-02', complete: true };
const next = { uid: '3' };
const data = { items: [first, second, next], next, total: 8, completed: 2 };

it('distinguishes finite progress from continuous recent history', () => {
  expect(tileModel(tile, source, data).progressText).toBe('2 of 8 lessons');
  const stream = tileModel({ ...tile, pacing: 'continuous' }, source, data);
  expect(stream.progressText).not.toMatch(/of|%/);
  expect(stream.groups.find(g => g.id === 'recent').rows).toEqual([second, first]);
});

it('counts distinct chapters but retains each calendar occurrence', () => {
  const chapter = { uid: '1', verseId: 42, waitUntil: '2027-01-01', skipAfter: '2027-01-07' };
  const model = tileModel(tile, { kind: 'scripture', paced: true }, {
    today: '2027-01-02', items: [chapter, { ...chapter, uid: '2' }], queue: ['1'],
  });
  expect(model.total).toBe(1);
  expect(model.groups.find(g => g.id === 'current').count).toBe(2);
});
