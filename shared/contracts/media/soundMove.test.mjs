import { describe, expect, it } from 'vitest';
import { movedSession, moveIdentity, moveRefusal } from './soundMove.mjs';
import { createIdleSessionSnapshot, validateSessionSnapshot } from './shapes.mjs';

const song = (n) => ({ queueItemId: `q${n}`, contentId: `plex:${n}`, title: `Song ${n}`, format: 'audio', priority: 'queue' });
const scene = (sound) => {
  const idle = createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'hall-tv' });
  return { ...idle, state: 'playing', position: 12, currentItem: { contentId: 'plex:1', format: 'audio', title: 'Song 1' },
    config: { ...idle.config, shuffle: true, repeat: 'all' }, meta: { ...idle.meta, background: true, ...(sound ? { sound } : {}) } };
};

describe('moving a scene’s music', () => {
  const sound = { ownerInstanceId: 'music:1', playbackRevision: 3, upcoming: [song(1), song(2)] };
  it('has an identity of its own, and becomes an ordinary queue at the same song and spot', () => {
    expect(moveIdentity(scene(sound))).toEqual({ sourceOwnerId: 'music:1', sourceRevision: 3 });
    const moved = movedSession(scene(sound));
    expect(validateSessionSnapshot(moved)).toEqual(expect.objectContaining({ valid: true }));
    expect(moved).toMatchObject({ position: 12, currentItem: { queueItemId: 'q1' }, queue: { currentIndex: 0, items: [{ contentId: 'plex:1' }, { contentId: 'plex:2' }] }, config: { shuffle: false, repeat: 'all' } });
    expect(moved.meta).not.toHaveProperty('background');
    expect(moved.meta).not.toHaveProperty('sound');
  });
  it('cannot move without one, and a Player keeps its own identity and queue', () => {
    expect(moveIdentity(scene())).toBeNull();
    const player = { ...scene(), meta: { ownerId: 'x', playbackOwner: { ownerInstanceId: 'p', playbackRevision: 1 } } };
    expect(moveIdentity(player)).toEqual({ sourceOwnerId: 'p', sourceRevision: 1 });
    expect(movedSession(player)).toBe(player);
  });
  it('a title whose part is not known yet cannot move, or the whole series would; the titles after it can wait', () => {
    const owner = { ownerId: 'x', playbackOwner: { ownerInstanceId: 'p', playbackRevision: 1 } };
    const row = (n, more) => ({ queueItemId: `q${n}`, contentId: `plex:${n}`, ...more });
    const on = (currentIndex) => ({ ...scene(), meta: owner, queue: { items: [row(1), row(2, { unopened: true })], currentIndex, upNextCount: 0 } });
    expect([moveIdentity(on(1)), moveRefusal(on(1))]).toEqual([null, 'still-opening']);
    expect([moveIdentity(on(0)), moveRefusal(on(0))]).toEqual([{ sourceOwnerId: 'p', sourceRevision: 1 }, null]);
    expect(moveRefusal(scene())).toBe('no-owner-identity');
    // A session without a queue says it on its item.
    expect(moveRefusal({ meta: owner, currentItem: { contentId: 'plex:2', unopened: true } })).toBe('still-opening');
  });
});
