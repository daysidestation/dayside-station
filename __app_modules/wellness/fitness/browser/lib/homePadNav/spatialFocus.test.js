import { describe, it, expect } from 'vitest';
import { nextInDirection, nearestTo, keyDirection } from './spatialFocus.js';

const box = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h });
// Two cards: a small badge on each face, a wide rail at each foot; a chip up top right.
const items = {
  badgeA: box(100, 100, 40, 40),
  badgeB: box(500, 100, 40, 40),
  railA: box(60, 500, 200, 50),
  railB: box(460, 500, 200, 50),
  chip: box(900, 10, 300, 40),
};
const cands = (except) => Object.entries(items).filter(([k]) => k !== except).map(([item, rect]) => ({ item, rect }));
const go = (from, dir) => nextInDirection(items[from], cands(from), dir);

describe('nextInDirection', () => {
  it('down from a badge is its own card\'s rail, not the neighbour\'s', () => {
    expect(go('badgeA', 'down')).toBe('railA');
    expect(go('badgeB', 'down')).toBe('railB');
  });
  it('up from a rail is its badge; right walks across cards', () => {
    expect(go('railA', 'up')).toBe('badgeA');
    expect(go('badgeA', 'right')).toBe('badgeB');
    expect(go('railA', 'right')).toBe('railB');
  });
  it('stops at an edge instead of wrapping', () => {
    expect(go('railA', 'left')).toBeNull();
    expect(go('railA', 'down')).toBeNull();
  });
  it('up from the top badge reaches the headline chip', () => {
    expect(go('badgeB', 'up')).toBe('chip');
  });
  it('reaches a target drawn over another (a poster on a card\'s picture)', () => {
    const image = box(0, 0, 300, 200);
    const poster = box(10, 120, 60, 80);
    const body = box(0, 200, 300, 60);
    const all = [{ item: 'poster', rect: poster }, { item: 'body', rect: body }];
    expect(nextInDirection(image, all, 'down')).toBe('body');
    expect(nextInDirection(image, all, 'left')).toBe('poster');
  });
  it('maps arrow keys and finds the nearest to a point', () => {
    expect(keyDirection('ArrowLeft')).toBe('left');
    expect(keyDirection('Enter')).toBeNull();
    expect(nearestTo({ x: 120, y: 120 }, cands())).toBe('badgeA');
  });
});
