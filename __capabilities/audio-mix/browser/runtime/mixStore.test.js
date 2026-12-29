import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getMixStore, getChannelGain, __resetMixStoreForTests } from './mixStore.js';
import { gainFromLevel } from '../../../../shared/contracts/audio-mix/levels.mjs';

const view = (revision, channels, extra = {}) => ({
  deviceId: 'screen-a',
  revision,
  curve: { kind: 'db', rangeDb: 40 },
  step: 5,
  channels,
  locks: [],
  ...extra,
});

const base = () => ({
  master: { level: 80, muted: false },
  video: { level: 50, muted: false },
  music: { level: 60, muted: false },
});

describe('mixStore', () => {
  beforeEach(() => __resetMixStoreForTests());

  it('is a singleton', () => {
    expect(getMixStore()).toBe(getMixStore());
  });

  it('ignores a view with a lower revision (Review Focus 3)', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    store.setView(view(4, { ...base(), master: { level: 10, muted: false } }));
    expect(store.getView().revision).toBe(5);
    expect(store.getView().channels.master.level).toBe(80);
  });

  it('accepts an equal revision (a declaration frame carries the same revision)', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    store.setView(view(5, { master: { level: 80, muted: false } }));
    expect(store.getView().channels.video).toBeUndefined();
  });

  it('a cached view is not a revision baseline: the server view replaces it whatever its revision', () => {
    const store = getMixStore();
    store.mount({ identity: 'screen-a', view: view(41, base()), fromCache: true });
    expect(store.getServerRevision()).toBe(null);
    store.setView(view(2, { ...base(), master: { level: 30, muted: false } }));
    expect(store.getView().revision).toBe(2);
    expect(store.getView().channels.master.level).toBe(30);
    store.setView(view(1, base()));
    expect(store.getView().revision).toBe(2);
  });

  it('applyLocal overlays a pending value without moving the server revision', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    const res = store.applyLocal({ channel: 'master', step: 1 }, 'local-key');
    expect(res).toMatchObject({ ok: true, appliedAs: { channel: 'master', level: 85, muted: false, revision: 5 } });
    expect(store.getView().channels.master.level).toBe(85);
    expect(store.getView().revision).toBe(5);
    expect(store.getServerRevision()).toBe(5);
    expect(store.lastChange()).toMatchObject({ channel: 'master', level: 85, muted: false, origin: 'local-key' });
    expect(store.getPending()).toEqual({ master: expect.objectContaining({ level: 85, muted: false, origin: 'local-key' }) });
  });

  it('a same-revision frame does not clobber a pending local level', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    store.applyLocal({ channel: 'music', level: 40 }, 'local-touch');
    store.setView(view(5, { ...base(), video: { level: 55, muted: false } }));
    expect(store.getView().channels.music.level).toBe(40);
    expect(store.getView().channels.video.level).toBe(55);
  });

  it('a newer server frame for another channel lands while a local value is pending', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    store.applyLocal({ channel: 'master', level: 40 }, 'local-key');
    store.setView(view(6, { ...base(), music: { level: 25, muted: false } }), { change: { channel: 'music', origin: 'remote', revision: 6 } });
    expect(store.getView().channels).toMatchObject({ master: { level: 40 }, music: { level: 25 } });
    expect(store.getView().revision).toBe(6);
  });

  it('confirm merges an acked channel; an older frame cannot roll that channel back', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    const res = store.applyLocal({ channel: 'music', level: 40 }, 'remote');
    store.confirm({ channel: 'music', level: 40, muted: false, revision: 7 });
    store.clearPending('music', res.entry);
    expect(store.getView().channels.music.level).toBe(40);
    expect(store.getServerRevision()).toBe(5); // frames 6 and 7 must still be taken
    store.setView(view(6, { ...base(), video: { level: 10, muted: false } })); // a phone change made before ours, music still old
    expect(store.getView().channels.music.level).toBe(40);
    expect(store.getView().channels.video.level).toBe(10);
    store.setView(view(8, { ...base(), music: { level: 45, muted: false } }));
    expect(store.getView().channels.music.level).toBe(45);
  });

  it('a declared channel the frame does not report keeps its level (no unity gap before the surface is declared)', () => {
    const store = getMixStore();
    store.setDeclaration({ channels: ['video', 'music', 'games'], defaultChannel: 'games', assets: {}, safety: {} });
    store.mount({ identity: 'screen-a', view: view(0, { ...base(), games: { level: 70, muted: false } }), fromCache: true });
    store.setView(view(3, base()));
    expect(store.getView().channels.games.level).toBe(70);
    store.setView(view(4, { master: { level: 80, muted: false } }));
    expect(store.getView().channels.effects).toBeUndefined();
  });

  it('commitLocal makes a local-only change the base view', () => {
    const store = getMixStore();
    store.mount({ identity: 'local:app-a', view: view(0, base()), fromCache: true });
    const res = store.applyLocal({ channel: 'music', level: 40 }, 'local-touch');
    store.commitLocal('music', res.entry);
    expect(store.getPending()).toEqual({});
    expect(store.getView().channels.music.level).toBe(40);
    expect(store.getView().revision).toBe(1);
  });

  it('mount resets pending values and the last change for a new identity', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    store.applyLocal({ channel: 'music', level: 40 }, 'remote');
    store.mount({ identity: 'screen-b', view: view(0, base()), fromCache: true });
    expect(store.getIdentity()).toBe('screen-b');
    expect(store.getPending()).toEqual({});
    expect(store.lastChange()).toBe(null);
    expect(store.getView().channels.music.level).toBe(60);
  });

  it('keeps a server-locked Master at unity above the station ceiling until unlocked', () => {
    const store = getMixStore();
    store.setMasterPolicy({ ceiling: 0.58 });
    store.setView(view(5, { ...base(), master: { level: 100, muted: false } }, { locks: ['master'] }));
    expect(store.getView().channels.master).toEqual({ level: 100, muted: false });
    store.setView(view(6, base()));
    expect(store.getView().channels.master.level).toBe(55);
  });

  it('applyLocal on a locked master refuses', () => {
    const store = getMixStore();
    store.setView(view(5, base(), { locks: ['master'] }));
    expect(store.applyLocal({ channel: 'master', step: 1 }, 'local-key')).toEqual({ ok: false, code: 'MIX_LOCKED' });
    expect(store.getPending()).toEqual({});
    expect(store.getView().revision).toBe(5);
  });

  it('applyLocal refuses a channel neither reported nor declared', () => {
    const store = getMixStore();
    store.setView(view(1, base()));
    expect(store.applyLocal({ channel: 'games', step: 1 }, 'remote').code).toBe('CHANNEL_NOT_DECLARED');
    store.setDeclaration({ channels: ['games'], defaultChannel: 'games', assets: {}, safety: {} });
    expect(store.applyLocal({ channel: 'games', level: 40 }, 'remote').ok).toBe(true);
  });

  it('a server frame with the change records lastChange; a channel-less frame does not', () => {
    const store = getMixStore();
    store.setView(view(1, base()));
    store.setView(view(2, { ...base(), music: { level: 65, muted: false } }), {
      change: { channel: 'music', origin: 'remote', revision: 2 },
    });
    expect(store.lastChange()).toMatchObject({ channel: 'music', level: 65, origin: 'remote', revision: 2 });
    store.setView(view(3, base()), { change: { channel: null, origin: 'system', revision: 3 } });
    expect(store.lastChange().revision).toBe(2);
  });

  it('getChannelGain is master × channel; master muted is 0', () => {
    const store = getMixStore();
    store.setView(view(1, base()));
    expect(getChannelGain('video')).toBeCloseTo(gainFromLevel(80) * gainFromLevel(50), 9);
    expect(getChannelGain('master')).toBeCloseTo(gainFromLevel(80), 9);
    store.applyLocal({ channel: 'master', muted: true }, 'local-touch');
    expect(getChannelGain('video')).toBe(0);
  });

  it('with no view every channel is unity', () => {
    expect(getChannelGain('video')).toBe(1);
  });

  it('notifies subscribers on view, declaration and fade changes', () => {
    const store = getMixStore();
    const fn = vi.fn();
    const off = store.subscribe(fn);
    store.setView(view(1, base()));
    store.setDeclaration({ channels: [], defaultChannel: 'effects', assets: {}, safety: {} });
    store.setFade(0.5);
    expect(store.getFade()).toBe(0.5);
    expect(fn).toHaveBeenCalledTimes(3);
    off();
    store.setFade(1);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('clearPending drops only an entry that has not been superseded', () => {
    const store = getMixStore();
    store.setView(view(1, base()));
    store.applyLocal({ channel: 'music', level: 40 }, 'remote');
    const first = store.getPending().music;
    store.applyLocal({ channel: 'music', level: 45 }, 'remote');
    store.clearPending('music', first);
    expect(store.getPending().music.level).toBe(45);
    store.clearPending('music', store.getPending().music);
    expect(store.getPending()).toEqual({});
  });
});
