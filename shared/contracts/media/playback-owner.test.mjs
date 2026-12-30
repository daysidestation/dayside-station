import { describe, expect, it } from 'vitest';
import {
  preparePlaybackOwnerAdoption,
  samePlaybackOwnerIdentity,
  validatePlaybackOwnerIdentity,
  validatePlaybackOwnerSessionSnapshot,
} from './playback-owner.mjs';

const identity = {
  ownerInstanceId: 'owner-1',
  playbackRevision: 2,
  queueRevision: 3,
  sessionId: 'session-1',
  contentId: 'plex:a',
  queueItemId: 'entry-a',
};

const snapshot = {
  sessionId: 'session-1',
  state: 'paused',
  currentItem: { contentId: 'plex:a', format: 'video' },
  position: 12,
  queue: {
    items: [
      { queueItemId: 'entry-a', contentId: 'plex:a', format: 'video', priority: 'queue' },
      { queueItemId: 'entry-b', contentId: 'plex:b', format: 'video', priority: 'upNext' },
      { queueItemId: 'entry-a-2', contentId: 'plex:a', format: 'video', priority: 'queue' },
    ],
    currentIndex: 0,
    upNextCount: 1,
    executionOrder: ['entry-a', 'entry-b', 'entry-a-2'],
  },
  config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
  meta: { ownerId: 'screen-1', updatedAt: '2026-09-14T00:00:00.000Z', playbackOwner: identity },
};

describe('playback owner contract', () => {
  it('normalizes legacy adoption inputs without losing their queue', () => {
    const legacy = structuredClone(snapshot);
    delete legacy.meta.playbackOwner;
    delete legacy.queue.executionOrder;
    legacy.position = -12;
    legacy.config = {
      shuffle: 'no', repeat: 'invalid', shader: 42, volume: 140, playbackRate: -2,
    };

    const prepared = preparePlaybackOwnerAdoption(legacy);

    expect(prepared.valid).toBe(true);
    expect(prepared.snapshot.queue.items.map((item) => item.queueItemId))
      .toEqual(['entry-a', 'entry-b', 'entry-a-2']);
    expect(prepared.snapshot.queue.executionOrder).toEqual(['entry-a', 'entry-b', 'entry-a-2']);
    expect(prepared.snapshot.position).toBe(0);
    expect(prepared.snapshot.config).toEqual({
      shuffle: false, repeat: 'off', shader: null, volume: 100, playbackRate: 1,
    });
  });

  it.each([
    ['marked not known', { volume: 50, volumeKnown: false }],
    ['left out', {}],
    ['null', { volume: null }],
  ])('a volume %s stays not known when it is taken over', (_name, volume) => {
    const { volume: _read, ...config } = snapshot.config;
    const prepared = preparePlaybackOwnerAdoption({ ...snapshot, config: { ...config, ...volume } });
    expect(prepared.valid).toBe(true);
    expect(prepared.snapshot.config).toMatchObject({ volumeKnown: false });
  });

  it("gives the current entry the current item's relations and picture, which its published row leaves out", () => {
    const source = { kind: 'playlist', id: 'plex:9', title: 'Sunday', ordinal: 1, count: 3 };
    const credits = [{ role: 'maker', label: 'Artist', name: 'Ada Quill' }];
    const art = { url: '/art/1', shape: 'square' };
    const published = structuredClone(snapshot);
    Object.assign(published.currentItem, { relations: { tree: [], credits }, art });
    published.queue.items = published.queue.items.map((item) => ({ ...item, relations: { source }, art: { shape: 'square' } }));

    const { items } = preparePlaybackOwnerAdoption(published).snapshot.queue;
    expect(items[0]).toMatchObject({ relations: { tree: [], credits, source }, art });
    // The same content queued again is its own entry.
    expect(items[2]).toMatchObject({ relations: { source }, art: { shape: 'square' } });
    expect(items[2].relations).not.toHaveProperty('credits');
    expect(published.queue.items[0].relations).toEqual({ source });

    Object.assign(published.currentItem, { relations: 'x', art: 3 });
    const broken = preparePlaybackOwnerAdoption(published);
    expect(broken.valid).toBe(true);
    expect(broken.snapshot.queue.items[0]).toMatchObject({ relations: { source }, art: { shape: 'square' } });
  });

  it('opens a document at the page its row says, and a film has none', () => {
    const document = { queueItemId: 'entry-a', contentId: 'komga:a', format: 'readable_paged', page: 98, range: [88, 110], priority: 'queue' };
    const moved = { ...structuredClone(snapshot), currentItem: { contentId: 'komga:a', format: 'readable_paged' }, position: 0 };
    moved.queue = { items: [document, { ...document, queueItemId: 'entry-b', page: 91 }], currentIndex: 0, upNextCount: 0, executionOrder: ['entry-a', 'entry-b'] };
    delete moved.meta.playbackOwner;

    const prepared = preparePlaybackOwnerAdoption(moved);
    expect(prepared.errors).toEqual([]);
    expect(prepared.snapshot.queue.items.map(({ page, range }) => ({ page, range })))
      .toEqual([{ page: 98, range: [88, 110] }, { page: 91, range: [88, 110] }]);
    expect(preparePlaybackOwnerAdoption(snapshot).snapshot.queue.items[0]).not.toHaveProperty('page');
  });

  it('rejects missing base fields and current playable identity that disagrees with the queue', () => {
    const wrongCurrent = structuredClone(snapshot);
    wrongCurrent.currentItem = { contentId: 'plex:wrong', format: 'video' };
    expect(preparePlaybackOwnerAdoption(wrongCurrent)).toMatchObject({ valid: false, snapshot: null });

    const missingCurrent = structuredClone(snapshot);
    missingCurrent.currentItem = null;
    expect(preparePlaybackOwnerAdoption(missingCurrent)).toMatchObject({ valid: false, snapshot: null });

    const missingSession = structuredClone(snapshot);
    delete missingSession.meta.playbackOwner;
    delete missingSession.sessionId;
    expect(preparePlaybackOwnerAdoption(missingSession)).toMatchObject({ valid: false, snapshot: null });
  });

  it.each([
    ['malformed owner identity', (value) => { value.meta.playbackOwner.playbackRevision = -1; }],
    ['unknown execution entry', (value) => { value.queue.executionOrder = ['entry-a', 'missing']; }],
    ['duplicate queue identity', (value) => { value.queue.items[2].queueItemId = 'entry-a'; }],
    ['out-of-range current entry', (value) => { value.queue.currentIndex = 99; }],
  ])('rejects %s before adoption', (_label, mutate) => {
    const malformed = structuredClone(snapshot);
    mutate(malformed);
    expect(preparePlaybackOwnerAdoption(malformed).valid).toBe(false);
  });

  it('compares every guarded-stop identity field', () => {
    expect(samePlaybackOwnerIdentity(identity, { ...identity })).toBe(true);
    for (const [field, replacement] of [
      ['ownerInstanceId', 'other-owner'],
      ['playbackRevision', 8],
      ['queueRevision', 12],
      ['sessionId', 'other-session'],
      ['contentId', 'plex:b'],
      ['queueItemId', 'entry-b'],
    ]) {
      expect(samePlaybackOwnerIdentity(identity, { ...identity, [field]: replacement })).toBe(false);
    }
  });

  it('accepts a finite owner identity and a lossless execution order with duplicate content entries', () => {
    expect(validatePlaybackOwnerIdentity(identity)).toEqual({ valid: true, errors: [] });
    expect(validatePlaybackOwnerSessionSnapshot(snapshot)).toEqual({ valid: true, errors: [] });
  });

  it('rejects malformed revisions and execution order that does not begin at the current entry', () => {
    expect(validatePlaybackOwnerIdentity({ ...identity, queueRevision: Number.NaN }).valid).toBe(false);
    expect(validatePlaybackOwnerSessionSnapshot({
      ...snapshot,
      queue: { ...snapshot.queue, executionOrder: ['entry-b', 'entry-a-2'] },
    }).valid).toBe(false);
  });

  it('accepts legacy snapshots that omit additive owner and execution-order fields', () => {
    const legacy = structuredClone(snapshot);
    delete legacy.meta.playbackOwner;
    delete legacy.queue.executionOrder;
    expect(validatePlaybackOwnerSessionSnapshot(legacy)).toEqual({ valid: true, errors: [] });
  });

  it.each([
    ['duplicate queue IDs', (value) => { value.queue.items[2].queueItemId = 'entry-a'; }],
    ['out-of-range current index', (value) => { value.queue.currentIndex = 99; }],
    ['missing order for a current entry', (value) => { value.queue.executionOrder = []; }],
    ['owner session mismatch', (value) => { value.meta.playbackOwner.sessionId = 'another-session'; }],
    ['owner session mismatch without a current entry', (value) => {
      value.queue.currentIndex = -1;
      value.queue.executionOrder = [];
      value.meta.playbackOwner.sessionId = 'another-session';
      value.meta.playbackOwner.contentId = null;
      value.meta.playbackOwner.queueItemId = null;
    }],
    ['active owner identity without a current entry', (value) => {
      value.queue.currentIndex = -1;
      value.queue.executionOrder = [];
    }],
    ['owner entry mismatch', (value) => { value.meta.playbackOwner.queueItemId = 'entry-b'; value.meta.playbackOwner.contentId = 'plex:b'; }],
  ])('rejects %s', (_label, mutate) => {
    const malformed = structuredClone(snapshot);
    mutate(malformed);
    expect(validatePlaybackOwnerSessionSnapshot(malformed).valid).toBe(false);
  });

  it('allows repeated visits but not repeated entry IDs', () => {
    const repeatedVisit = structuredClone(snapshot);
    repeatedVisit.queue.executionOrder = ['entry-a', 'entry-b', 'entry-a-2', 'entry-a'];
    expect(validatePlaybackOwnerSessionSnapshot(repeatedVisit).valid).toBe(true);
  });
});
