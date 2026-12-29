import { describe, it, expect, vi } from 'vitest';
import { createScreenItemActions } from './screenItemActions.js';
import { createLocalSessionController } from "../../../../../__app_modules/media/media-library/browser/session/LocalSessionController.js";
import { buildDispatchUrl } from "../../../../../__app_modules/media/media-library/browser/cast/dispatchUrl.js";
import { decodeItemAction } from "@shared-contracts/media/item-action.mjs";

describe('screen item actions', () => {
  it('a play sent from the Media app keeps its context on the screen queue, through the wire (media tech doc, "The item channel")', async () => {
    const playContext = { surface: 'media', initiation: 'sent', entry: { point: 'home', section: 'carry-on', position: 0 },
      launchedFrom: { kind: 'album', id: 'plex:900', name: 'An Album' } };
    const sent = { kind: 'playNow', clearRest: true, operationId: 'ctx-op', tappedAt: Date.now(),
      item: { contentId: 'plex:900', title: 'An Album', itemType: 'container', playContext },
      collectionItems: [{ contentId: 'plex:1', format: 'audio', playContext }, { contentId: 'plex:2', format: 'audio', playContext }] };
    // The sender's URL, as the backend reads it and hands it to the screen.
    const url = buildDispatchUrl({ deviceId: 'office-tv', play: 'plex:900', dispatchId: 'd-1', itemAction: sent });
    const received = decodeItemAction(new URLSearchParams(url.split('?')[1]).get('itemAction'));
    const c = createLocalSessionController({ clientId: 'screen' });
    // The snapshot handed to the screen's Player (the local controller here
    // stands in for its capture; its own adopt would mark a move `resumed`).
    const adopted = [];
    const actions = createScreenItemActions({ source: {
      capture: c.portability.capture,
      applyQueue: queue => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: (snapshot, options) => { adopted.push(structuredClone(snapshot)); return c.portability.adopt(snapshot, options); },
    }, targetId: 'screen' });
    expect(await actions.execute(received)).toMatchObject({ ok: true });
    const snap = adopted.at(-1);
    // The item the screen's Player plays carries what it was sent…
    expect(snap.currentItem.playContext).toEqual(playContext);
    // …and the one its queue reaches next says the queue reached it.
    expect(snap.queue.items.map(item => item.playContext.initiation)).toEqual(['sent', 'queue']);
    expect(snap.queue.items[1].playContext.launchedFrom).toEqual(playContext.launchedFrom);
  });
  it('a game that names no format is a game on the screen queue, never a video', async () => {
    const adopted = [];
    const c = createLocalSessionController({ clientId: 'screen' });
    const actions = createScreenItemActions({ targetId: 'screen', source: {
      capture: c.portability.capture,
      applyQueue: () => ({ ok: true }),
      adopt: (snapshot) => { adopted.push(structuredClone(snapshot)); return { ok: true }; },
    } });
    await actions.execute({ kind: 'playNow', clearRest: true, operationId: 'game-op', tappedAt: Date.now(),
      item: { contentId: 'retroarch:gb/sample-usa', title: 'Sample', type: 'game' } });
    expect(adopted.at(-1).currentItem.format).toBe('game');
    expect(adopted.at(-1).queue.items.map(item => item.format)).toEqual(['game']);
  });
  it('a game stored as a video becomes a game when the screen queue is changed', async () => {
    const stored = { contentId: 'retroarch:gb/sample-usa', queueItemId: 'q1', title: 'Sample', format: 'video' };
    const c = createLocalSessionController({ clientId: 'screen' });
    c.store.replace({ ...c.getSnapshot(), state: 'playing', currentItem: { ...stored },
      queue: { items: [{ ...stored }, { ...stored, queueItemId: 'q2', contentId: 'plex:2' }], currentIndex: 0, upNextCount: 0 } });
    const adopted = [];
    const actions = createScreenItemActions({ targetId: 'screen', source: {
      capture: c.portability.capture,
      applyQueue: queue => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: (snapshot) => { adopted.push(structuredClone(snapshot)); c.store.replace(snapshot); return { ok: true }; },
    } });
    await actions.execute({ kind: 'add', operationId: 'add-op', tappedAt: Date.now(), item: { contentId: 'plex:3', format: 'video' } });
    expect(c.getSnapshot().queue.items.map(item => item.format)).toEqual(['game', 'video', 'video']);
    // Undo of a Play now puts the held game back.
    await actions.execute({ kind: 'playNow', clearRest: true, operationId: 'play-op', tappedAt: Date.now(), item: { contentId: 'plex:4', format: 'video' } });
    await actions.undo('play-op');
    expect(adopted.at(-1).currentItem).toMatchObject({ contentId: 'retroarch:gb/sample-usa', format: 'game' });
  });
  it('a course sent to the screen as a shuffle plays in its order', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const c = createLocalSessionController({ clientId: 'screen' });
      const actions = createScreenItemActions({ source: {
        capture: c.portability.capture,
        applyQueue: queue => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
        adopt: c.portability.adopt,
      }, targetId: 'screen' });
      const collectionItems = [1, 2, 3].map(n => ({ contentId: `plex:${n}`, format: 'video', terms: { kind: 'course', unit: 'lesson', inOrder: true } }));
      expect(await actions.execute({ kind: 'shuffle', clearRest: true, operationId: 'course', tappedAt: Date.now(),
        item: { contentId: 'plex:9', itemType: 'container' }, collectionItems })).toMatchObject({ ok: true });
      expect(c.getSnapshot().queue.items.map(item => item.contentId)).toEqual(['plex:1', 'plex:2', 'plex:3']);
      expect(c.getSnapshot().config.shuffle).toBe(false);
    } finally { random.mockRestore(); }
  });
  it('serializes rapid queue mutations across the actual asynchronous owner commit', async () => {
    const c = createLocalSessionController({ clientId: 'screen' });
    c.queue.playNow({ contentId: 'old', format: 'video' });
    const commits = [];
    const actions = createScreenItemActions({ source: {
      capture: c.portability.capture,
      applyQueue: queue => { commits.push(() => c.store.replace({ ...c.getSnapshot(), queue })); return { ok: true }; },
      adopt: c.portability.adopt,
    }, targetId: 'screen' });
    const command = id => ({ kind: 'playNext', item: { contentId: id }, operationId: id, tappedAt: Date.now() });
    const first = actions.execute(command('first'));
    const second = actions.execute(command('second'));
    const concurrentCommits = commits.length;
    commits[0]();
    await first;
    await vi.waitFor(() => expect(commits).toHaveLength(2));
    commits[1]();
    await second;
    expect(concurrentCommits).toBe(1);
    expect(c.getSnapshot().queue.items.map(item => item.contentId)).toEqual(['old', 'first', 'second']);
  });
  it('replaces an existing playback owner through validated adoption and preserves its tail', async () => {
    const c = createLocalSessionController({ clientId: 'screen' });
    c.queue.playNow({ contentId: 'old', format: 'video' });
    c.queue.add({ contentId: 'tail', format: 'video' });
    const actions = createScreenItemActions({ source: {
      capture: c.portability.capture,
      applyQueue: queue => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: c.portability.adopt,
    }, targetId: 'screen' });
    const result = await actions.execute({ kind: 'playNow', item: { contentId: 'new', format: 'video' }, clearRest: false, operationId: 'replace', tappedAt: Date.now() });
    expect(result).toMatchObject({ ok: true });
    expect(c.getSnapshot().queue.items.map(x => x.contentId)).toEqual(['new', 'tail']);
  });
  it('starts a playNow at the item\'s chosen seconds when resume:false replaces a playing item (2026-11-28 office-tv)', async () => {
    // The Media app sends { seconds, resume:false } = "start here, not at the
    // server's resume". The adopted snapshot's position becomes the Player's
    // renderer-operation targetSeconds, which alone owns the start seek.
    const c = createLocalSessionController({ clientId: 'screen' });
    c.queue.playNow({ contentId: 'plex:673813', format: 'video' });
    const adopted = [];
    const actions = createScreenItemActions({ source: {
      capture: c.portability.capture,
      applyQueue: queue => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: (snapshot, options) => { adopted.push(structuredClone(snapshot)); return c.portability.adopt(snapshot, options); },
    }, targetId: 'screen' });
    const result = await actions.execute({ kind: 'playNow', clearRest: false, operationId: 'resume-at-668', tappedAt: Date.now(),
      item: { contentId: 'plex:778763', type: 'movie', duration: 10473, seconds: 668, resume: false } });
    expect(result).toMatchObject({ ok: true });
    expect(adopted).toHaveLength(1);
    expect(adopted[0].currentItem).toMatchObject({ contentId: 'plex:778763', seconds: 668, resume: false });
    expect(adopted[0].position).toBe(668);
  });
  it('starts a playNow without chosen seconds at the beginning', async () => {
    const c = createLocalSessionController({ clientId: 'screen' });
    c.queue.playNow({ contentId: 'old', format: 'video' });
    const adopted = [];
    const actions = createScreenItemActions({ source: {
      capture: c.portability.capture,
      applyQueue: queue => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: (snapshot, options) => { adopted.push(structuredClone(snapshot)); return c.portability.adopt(snapshot, options); },
    }, targetId: 'screen' });
    await actions.execute({ kind: 'playNow', item: { contentId: 'new', format: 'video' }, operationId: 'from-zero', tappedAt: Date.now() });
    expect(adopted[0].position).toBe(0);
  });
  // Music launched `shader=dark` then a cartoon sent with Play now (2026-12-17): the
  // captured blackout went into the adopted snapshot and the cartoon played black.
  it('a Play now / Shuffle never carries the replaced content\'s shader; a queue edit keeps it', async () => {
    const c = createLocalSessionController({ clientId: 'screen' });
    c.queue.playNow({ contentId: 'music', format: 'audio' });
    c.store.replace({ ...c.getSnapshot(), config: { ...c.getSnapshot().config, shader: 'blackout' } });
    const adopted = [];
    const actions = createScreenItemActions({ source: {
      capture: c.portability.capture,
      applyQueue: queue => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: (snapshot, options) => { adopted.push(structuredClone(snapshot)); return { ok: true }; },
    }, targetId: 'screen' });
    await actions.execute({ kind: 'playNow', item: { contentId: 'cartoon', format: 'video' }, operationId: 'pn', tappedAt: Date.now() });
    await actions.execute({ kind: 'shuffle', item: { contentId: 'show' }, collectionItems: [{ contentId: 'e1' }, { contentId: 'e2' }], operationId: 'sh', tappedAt: Date.now() });
    expect(adopted.map((s) => s.config.shader)).toEqual([null, null]);
    expect(c.getSnapshot().config.shader).toBe('blackout');
  });
  it('executes FIFO next and undo against the actual source without replacing current playback', async () => {
    const c = createLocalSessionController({ clientId: 'screen' });
    c.queue.playNow({ contentId: 'old', format: 'video' });
    let playbackReplaced = false;
    const source = {
      capture: c.portability.capture,
      applyQueue: (queue) => { c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: (snapshot) => { playbackReplaced = true; return c.portability.adopt(snapshot); },
    };
    const actions = createScreenItemActions({ source, targetId: 'screen' });
    for (const id of ['a', 'b']) {
      expect((await actions.execute({ kind: 'playNext', item: { contentId: id }, operationId: id, tappedAt: Date.now() })).ok).toBe(true);
    }
    expect(c.getSnapshot().queue.items.map(x => x.contentId)).toEqual(['old', 'a', 'b']);
    expect(playbackReplaced).toBe(false);
    expect((await actions.undo('b')).ok).toBe(true);
    expect(c.getSnapshot().queue.items.map(x => x.contentId)).toEqual(['old', 'a']);
    expect(playbackReplaced).toBe(false);
  });
  it('fails explicitly when the receiver has no owner', async () => {
    const actions = createScreenItemActions({ source: null, targetId: 'screen' });
    expect(await actions.execute({ kind: 'add', operationId: 'op' })).toMatchObject({ ok: false, code: 'ITEM_ACTION_UNSUPPORTED', reason: expect.any(String) });
  });
  it('guards idle held-queue undo with the action owner even without playback identity', async () => {
    const c = createLocalSessionController({ clientId: 'screen' });
    let queueRevision = 0;
    const source = {
      capture: () => ({ snapshot: c.getSnapshot(), identity: null }),
      getActionOwner: () => ({ ownerInstanceId: 'mounted', queueRevision }),
      applyQueue: queue => { queueRevision++; c.store.replace({ ...c.getSnapshot(), queue }); return { ok: true }; },
      adopt: snapshot => { queueRevision++; c.store.replace(snapshot); return { ok: true }; },
    };
    const actions = createScreenItemActions({ source, targetId: 'screen' });
    await actions.execute({ kind: 'add', item: { contentId: 'held' }, operationId: 'held', tappedAt: Date.now() });
    queueRevision++; // A newer owner action must invalidate the old Undo.
    expect(await actions.undo('held')).toMatchObject({ ok: false, code: 'UNDO_SUPERSEDED' });
  });

  it('uses snapshot adoption only for Undo of Clear that unlinked the paused current visit', async () => {
    const c = createLocalSessionController({ clientId: 'screen' });
    c.queue.playNow({ contentId: 'old', format: 'video' });
    c.queue.add({ contentId: 'tail', format: 'video' });
    const node = { currentTime: 37, paused: true };
    c.setPlayerHandle({ getMediaElement: () => node, getMountedContentId: () => 'old' });
    c.onPlayerStateChange('paused', 'old');
    const originalVisit = c.getSnapshot().queue.items[0].queueItemId;
    let queueRevision = 0;
    const adopt = vi.fn(snapshot => {
      queueRevision += 1;
      c.store.replace(snapshot);
      return { ok: true };
    });
    const actions = createScreenItemActions({ source: {
      capture: c.portability.capture,
      getActionOwner: () => ({ ownerInstanceId: 'screen', queueRevision, stopRevision: 0 }),
      applyQueue: queue => {
        queueRevision += 1;
        c.store.replace({ ...c.getSnapshot(), queue });
        return { ok: true };
      },
      adopt,
    }, targetId: 'screen' });

    expect((await actions.execute({ kind: 'clear', operationId: 'clear-current', tappedAt: Date.now() })).ok).toBe(true);
    expect(adopt).not.toHaveBeenCalled();
    node.currentTime = 0;
    c.onPlayerPositionTick(0, 'old');
    expect((await actions.undo('clear-current')).ok).toBe(true);
    const [adopted, options] = adopt.mock.calls[0];
    expect(adopted).toMatchObject({ state: 'paused', position: 37, queue: { currentIndex: 0 } });
    expect(adopted.queue.items[0].queueItemId).toBe(originalVisit);
    expect(options).toMatchObject({ autoplay: false });
  });

  // A stopped Player stays mounted and keeps its queue, its queue index still
  // on the stopped item (Stop retains the queue). Queue edits from a remote
  // must never start playback there.
  describe('on a stopped playback owner', () => {
    const stoppedSource = (count = 4) => {
      let queueRevision = 2;
      let snapshot = {
        sessionId: 's', state: 'ready', currentItem: null, position: 0,
        queue: { items: Array.from({ length: count }, (_, i) => ({ contentId: `plex:${i + 1}`, queueItemId: `q${i + 1}`, format: 'video' })), currentIndex: 0, upNextCount: 0 },
        config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
        meta: { ownerId: 'tv' },
      };
      const identity = () => ({ ownerInstanceId: 'stopped', playbackRevision: 1, queueRevision, stopRevision: 1 });
      return {
        source: {
          getActionOwner: identity,
          capture: () => ({ snapshot: structuredClone(snapshot), identity: identity() }),
          applyQueue: vi.fn((queue) => { queueRevision += 1; snapshot = { ...snapshot, queue: structuredClone(queue) }; return { ok: true }; }),
          adopt: vi.fn(() => ({ ok: true })),
        },
        snapshot: () => snapshot,
        revision: () => queueRevision,
      };
    };

    it('removing the stopped item shrinks the queue and bumps its revision without starting playback', async () => {
      const owner = stoppedSource();
      const actions = createScreenItemActions({ source: owner.source, targetId: 'tv' });
      expect(await actions.execute({ kind: 'remove', queueItemId: 'q1', operationId: 'rm-current', tappedAt: Date.now() })).toMatchObject({ ok: true });
      expect(owner.source.adopt).not.toHaveBeenCalled();
      expect(owner.snapshot().queue.items.map((it) => it.queueItemId)).toEqual(['q2', 'q3', 'q4']);
      // Not pointed at the next item: that would make it the visit to play.
      expect(owner.snapshot().queue.currentIndex).toBe(-1);
      expect(owner.revision()).toBe(3);
    });

    it('undoing a clear puts the queue back without starting playback', async () => {
      const owner = stoppedSource();
      const actions = createScreenItemActions({ source: owner.source, targetId: 'tv' });
      expect(await actions.execute({ kind: 'clear', operationId: 'clr', tappedAt: Date.now() })).toMatchObject({ ok: true });
      expect(owner.snapshot().queue.items).toHaveLength(0);
      expect(await actions.undo('clr')).toMatchObject({ ok: true, status: 'undone' });
      expect(owner.source.adopt).not.toHaveBeenCalled();
      expect(owner.snapshot().queue.items.map((it) => it.queueItemId)).toEqual(['q1', 'q2', 'q3', 'q4']);
    });

    it('a Play now still starts playback there', async () => {
      const owner = stoppedSource();
      const actions = createScreenItemActions({ source: owner.source, targetId: 'tv' });
      await actions.execute({ kind: 'playNow', item: { contentId: 'plex:99', format: 'video' }, operationId: 'pn', tappedAt: Date.now() });
      expect(owner.source.adopt).toHaveBeenCalledTimes(1);
      expect(owner.source.adopt.mock.calls[0][1]).toMatchObject({ autoplay: true });
    });
  });
});
