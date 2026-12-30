import { describe, it, expect } from 'vitest';
import {
  validateSessionSnapshot,
  validateQueueSnapshot,
  validateQueueItem,
  validatePlayableItem,
  createEmptyQueueSnapshot,
  createIdleSessionSnapshot,
  reportedPosition,
  reportedVolume,
} from './shapes.mjs';

describe('shape validators', () => {
  it('accepts a minimal valid SessionSnapshot', () => {
    const snap = createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'tv-1' });
    expect(validateSessionSnapshot(snap).valid).toBe(true);
  });

  it('keeps legacy snapshots compatible but rejects malformed optional owner metadata', () => {
    const snap = createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'tv-1' });
    expect(validateSessionSnapshot(snap).valid).toBe(true);
    snap.meta.playbackOwner = {
      ownerInstanceId: 'owner-1', playbackRevision: 1.5, queueRevision: 0,
      sessionId: 's1', contentId: null, queueItemId: null,
    };
    expect(validateSessionSnapshot(snap).valid).toBe(false);
  });

  it('rejects a SessionSnapshot with an invalid state', () => {
    const snap = createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'tv-1' });
    snap.state = 'DANCING';
    const r = validateSessionSnapshot(snap);
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes('state'))).toBe(true);
  });

  it('accepts hls_video as a playable session format', () => {
    const snap = createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'tv-1' });
    snap.state = 'paused';
    snap.currentItem = { contentId: 'plex:hls', format: 'hls_video' };
    expect(validateSessionSnapshot(snap).valid).toBe(true);
  });

  it('rejects a SessionSnapshot with an out-of-range volume', () => {
    const snap = createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'tv-1' });
    snap.config.volume = 150;
    expect(validateSessionSnapshot(snap).valid).toBe(false);
  });

  it('carries a volume nobody has read as a number older readers accept, marked not known', () => {
    const snap = createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'tv-1' });
    expect(reportedVolume(snap.config)).toBe(50);
    snap.config.volumeKnown = false;
    expect(validateSessionSnapshot(snap).valid).toBe(true);
    expect(reportedVolume(snap.config)).toBeNull();
    for (const config of [undefined, null, {}, { volume: null }, { volume: '40' }]) expect(reportedVolume(config)).toBeNull();
    expect(reportedVolume({ volume: 0, volumeKnown: true })).toBe(0);
    snap.config.volumeKnown = 'no';
    expect(validateSessionSnapshot(snap).valid).toBe(false);
  });

  it('marks a position that was not read, so nobody resumes from the beginning', () => {
    const snap = { ...createIdleSessionSnapshot({ sessionId: 's1', ownerId: 'tv-1' }), position: 0, positionKnown: false };
    expect(validateSessionSnapshot(snap).valid).toBe(true);
    expect(reportedPosition(snap)).toBeNull();
    expect(reportedPosition({ position: 0 })).toBe(0);
    for (const none of [null, {}, { position: null }]) expect(reportedPosition(none)).toBeNull();
    expect(validateSessionSnapshot({ ...snap, positionKnown: 1 }).valid).toBe(false);
  });

  it('validates an empty queue snapshot', () => {
    expect(validateQueueSnapshot(createEmptyQueueSnapshot()).valid).toBe(true);
  });

  it('rejects a QueueItem without contentId', () => {
    const r = validateQueueItem({ queueItemId: 'q1', title: 't' });
    expect(r.valid).toBe(false);
  });

  it('rejects a PlayableItem without contentId', () => {
    expect(validatePlayableItem({ format: 'video' }).valid).toBe(false);
  });

  it('accepts a valid PlayableItem', () => {
    const p = { contentId: 'plex-main:1', format: 'video', title: 'Test' };
    expect(validatePlayableItem(p).valid).toBe(true);
  });

  // A shared video still being fetched (tech doc §9.2): optional, so older
  // readers ignore it and older publishers stay valid.
  it('accepts a held share\'s fetch state on the item, and rejects a malformed one', () => {
    const p = { contentId: 'share:s000000000001', format: 'video' };
    expect(validatePlayableItem({ ...p, share: { jobId: 's000000000001', state: 'downloading', progress: 0.4 } }).valid).toBe(true);
    expect(validatePlayableItem({ ...p, share: { jobId: 's000000000001', state: 'downloading', progress: 1.5 } }).valid).toBe(false);
    expect(validatePlayableItem({ ...p, share: { state: 'downloading', progress: 0 } }).valid).toBe(false);
    expect(validatePlayableItem({ ...p, share: 'downloading' }).valid).toBe(false);
  });
});
