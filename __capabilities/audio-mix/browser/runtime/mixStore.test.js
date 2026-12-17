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

  it('an authoritative view replaces a newer cached one', () => {
    const store = getMixStore();
    store.setView(view(41, base()));
    store.setView(view(2, { master: { level: 30, muted: false } }), { authoritative: true });
    expect(store.getView().revision).toBe(2);
    expect(store.getView().channels.master.level).toBe(30);
  });

  it('applyLocal changes the view optimistically and records the origin', () => {
    const store = getMixStore();
    store.setView(view(5, base()));
    const res = store.applyLocal({ channel: 'master', step: 1 }, 'local-key');
    expect(res).toEqual({ ok: true, appliedAs: { channel: 'master', level: 85, muted: false, revision: 6 } });
    expect(store.getView().channels.master.level).toBe(85);
    expect(store.getView().revision).toBe(6);
    expect(store.lastChange()).toMatchObject({ channel: 'master', level: 85, muted: false, origin: 'local-key', revision: 6 });
    expect(store.getPending()).toEqual({ master: { level: 85, muted: false, origin: 'local-key' } });
  });

  it('applyLocal on a locked master refuses', () => {
    const store = getMixStore();
    store.setView(view(5, base(), { locks: ['master'] }));
    expect(store.applyLocal({ channel: 'master', step: 1 }, 'local-key')).toEqual({ ok: false, code: 'MIX_LOCKED' });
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
