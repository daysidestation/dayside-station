import { describe, expect, it } from 'vitest';
import { arrange, closeActivity, follow, handOver, move, nothingOpen, openActivity, readVisitMessage } from './visit.mjs';

const book = { kind: 'book', id: 'komga:1', title: 'A Book' };
const open = openActivity(nothingOpen, book, 'k1');

describe('what a visit shares', () => {
  it('opens material at its start, beside the faces, with the teacher leading', () => {
    expect(open).toEqual({ activity: { ...book, key: 'k1' }, at: { page: 1 }, lead: 'teacher', layout: 'beside' });
    expect(openActivity(arrange(open, 'full'), book, 'k2').layout).toBe('full');
    expect(closeActivity(open)).toEqual(nothingOpen);
  });
  it('is moved only by whoever leads, and only in the material that is open', () => {
    expect(move(open, 'learner', 'k1', { page: 3 })).toBe(open);
    expect(move(open, 'teacher', 'old', { page: 3 })).toBe(open);
    expect(move(open, 'teacher', 'k1', { page: 0 })).toBe(open);
    expect(move(open, 'teacher', 'k1', { page: 3 }).at).toEqual({ page: 3 });
    expect(move(handOver(open, 'learner'), 'learner', 'k1', { page: 4 }).at).toEqual({ page: 4 });
  });
  it('has only faces while nothing is open', () => {
    expect(arrange(nothingOpen, 'full')).toBe(nothingOpen);
    expect(arrange(open, 'sideways')).toBe(open);
  });
  it('never pulls a leading learner back to a page they have left', () => {
    const led = handOver(open, 'learner'), ahead = { ...led, at: { page: 6 } };
    expect(follow(ahead, { ...led, at: { page: 5 } }).at).toEqual({ page: 6 });
    expect(follow(ahead, { ...open, at: { page: 5 } }).at).toEqual({ page: 5 }); // taken back
    expect(follow(open, { ...led, at: { page: 5 } }).at).toEqual({ page: 5 }); // just handed over
    expect(follow(ahead, openActivity(led, book, 'k2')).at).toEqual({ page: 1 });
  });
});

describe('visit messages', () => {
  it('round trip', () => {
    const shared = { type: 'shared', shared: move(open, 'teacher', 'k1', { page: 9 }), camera: true };
    expect(readVisitMessage(JSON.parse(JSON.stringify(shared)))).toEqual(shared);
    expect(readVisitMessage({ type: 'shared', shared: nothingOpen })).toEqual({ type: 'shared', shared: nothingOpen, camera: false });
    expect(readVisitMessage({ type: 'here', answered: true, voice: 40 })).toEqual({ type: 'here', answered: true, camera: false, mic: false, voice: 40 });
    expect(readVisitMessage({ type: 'ask', layout: 'full', at: 1 })).toEqual({ type: 'ask', layout: 'full' });
  });
  it('drop what they do not know', () => {
    for (const raw of [null, {}, { type: 'set', voice: 101 }, { type: 'ask' }, { type: 'shared', shared: { activity: { kind: 'game', id: 'x', title: 'x', key: 'k' } } }])
      expect(readVisitMessage(raw)).toBeNull();
  });
});
