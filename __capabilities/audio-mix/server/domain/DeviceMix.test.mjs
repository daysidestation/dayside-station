import { describe, it, expect } from 'vitest';
import { MIX_CHANNELS } from '#shared/contracts/audio-mix/channels.mjs';
import { DeviceMix } from './DeviceMix.mjs';

const T0 = Date.parse('2026-12-17T10:00:00Z');
const T1 = T0 + 1000;
const defaults = Object.fromEntries(MIX_CHANNELS.map((c) => [c, { level: 70, muted: false }]));
const viewOpts = { locks: [], step: 5, rangeDb: 40, phoneVolume: 'master', contentTrims: {} };
const opts = (extra = {}) => ({ origin: 'remote', locks: [], step: 5, now: T1, ...extra });

describe('DeviceMix', () => {
  it('seeds every channel at revision 0, not migrated', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    const r = m.toRecord();
    expect(r.deviceId).toBe('screen-a');
    expect(r.revision).toBe(0);
    expect(r.migrated).toBe(false);
    expect(Object.keys(r.channels)).toEqual([...MIX_CHANNELS]);
    expect(r.channels.music).toEqual({ level: 70, muted: false });
    expect(r.updatedAt).toBe('2026-12-17T10:00:00.000Z');
  });

  it('apply bumps revision and reports previous', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    m.declare({ app: 'app-a', channels: ['music'], now: T0 });
    expect(m.apply({ channel: 'music', step: 1 }, opts()))
      .toMatchObject({
        ok: true,
        appliedAs: { channel: 'music', level: 75, muted: false, revision: 2 },
        change: { deviceId: 'screen-a', channel: 'music', level: 75, muted: false, previous: { level: 70, muted: false }, origin: 'remote', revision: 2 },
      });
    expect(m.toRecord().updatedBy).toEqual({ origin: 'remote' });
    expect(m.toRecord().updatedAt).toBe(new Date(T1).toISOString());
  });

  it('refusal leaves revision unchanged', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    expect(m.apply({ channel: 'music', level: 40 }, opts())).toEqual({ ok: false, code: 'CHANNEL_NOT_DECLARED' });
    expect(m.apply({ channel: 'speaker', level: 40 }, opts())).toEqual({ ok: false, code: 'UNKNOWN_CHANNEL' });
    expect(m.apply({ channel: 'master' }, opts())).toEqual({ ok: false, code: 'INVALID_VALUE' });
    expect(m.toRecord().revision).toBe(0);
  });

  it('an unknown origin is an invalid value', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    expect(m.apply({ channel: 'master', step: 1 }, opts({ origin: 'bogus' }))).toEqual({ ok: false, code: 'INVALID_VALUE' });
  });

  it('view reports only master + declared; undeclared levels kept in the record', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    m.declare({ app: 'app-a', channels: ['music'], now: T0 });
    m.apply({ channel: 'music', level: 40 }, opts());
    m.declare({ app: 'app-b', channels: ['video'], now: T1 });
    const v = m.view(viewOpts);
    expect(Object.keys(v.channels)).toEqual(['master', 'video']);
    expect(v.advertisement).toEqual({ channels: ['master', 'video'], step: 5, locks: [], phoneVolume: 'master' });
    expect(m.toRecord().channels.music.level).toBe(40);
    m.declare({ app: 'app-a', channels: ['music'], now: T1 });
    expect(m.view(viewOpts).channels.music).toEqual({ level: 40, muted: false });
  });

  it('declare reports whether the declaration changed, and a change bumps the revision', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    expect(m.declare({ app: 'app-a', channels: ['video'], now: T0 })).toBe(true);
    const r = m.toRecord();
    expect(r.revision).toBe(1);
    expect(r.updatedBy).toEqual({ origin: 'system' });
    expect(m.declare({ app: 'app-a', channels: ['video'], now: T1 })).toBe(false);
    expect(m.toRecord()).toEqual(r);
    expect(m.declare({ app: 'app-a', channels: ['video', 'music'], now: T1 })).toBe(true);
    expect(m.toRecord().revision).toBe(2);
  });

  it('declare drops master and unknown channels', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    m.declare({ app: 'app-a', channels: ['master', 'speaker', 'video', 'video'], now: T0 });
    expect(m.view(viewOpts).advertisement.channels).toEqual(['master', 'video']);
  });

  it('view carries the spec shape plus migrated and content trims', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    const v = m.view({ ...viewOpts, contentTrims: { 'plex:1': -4 } });
    expect(v).toEqual({
      deviceId: 'screen-a',
      revision: 0,
      curve: { kind: 'db', rangeDb: 40 },
      step: 5,
      channels: { master: { level: 70, muted: false } },
      locks: [],
      updatedAt: '2026-12-17T10:00:00.000Z',
      updatedBy: { origin: 'system' },
      migrated: false,
      contentTrims: { 'plex:1': -4 },
      advertisement: { channels: ['master'], step: 5, locks: [], phoneVolume: 'master' },
    });
  });

  it('a locked channel other than master keeps its level and refuses', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    m.declare({ app: 'app-a', channels: ['music'], now: T0 });
    m.apply({ channel: 'music', level: 40 }, opts());
    const v = m.view({ ...viewOpts, locks: ['music'] });
    expect(v.channels.music).toEqual({ level: 40, muted: false });
    expect(m.apply({ channel: 'music', step: 1 }, opts({ locks: ['music'] }))).toEqual({ ok: false, code: 'MIX_LOCKED' });
  });

  it('locked master reports 100 and refuses', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    const v = m.view({ ...viewOpts, locks: ['master'] });
    expect(v.channels.master).toEqual({ level: 100, muted: false });
    expect(v.locks).toEqual(['master']);
    expect(m.apply({ channel: 'master', step: -1 }, opts({ locks: ['master'] }))).toEqual({ ok: false, code: 'MIX_LOCKED' });
    expect(m.apply({ channel: 'master', muted: true }, opts({ locks: ['master'] }))).toEqual({ ok: false, code: 'MIX_LOCKED' });
  });

  it('importLegacy applies once; second call returns false and changes nothing', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    expect(m.importLegacy({ channels: { master: { level: 42, muted: true }, speaker: { level: 10 }, video: { level: 'x' } }, now: T1 })).toBe(true);
    const r = m.toRecord();
    expect(r.migrated).toBe(true);
    expect(r.revision).toBe(1);
    expect(r.updatedBy).toEqual({ origin: 'migration' });
    expect(r.channels.master).toEqual({ level: 40, muted: true });
    expect(r.channels.video).toEqual({ level: 70, muted: false });
    expect(r.speaker).toBeUndefined();
    expect(m.importLegacy({ channels: { master: { level: 90, muted: false } }, now: T1 + 1 })).toBe(false);
    expect(m.toRecord()).toEqual(r);
  });

  it('importLegacy of nothing still marks the mix migrated', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    expect(m.importLegacy({ now: T1 })).toBe(true);
    expect(m.toRecord().migrated).toBe(true);
  });

  it('fromRecord takes the device id it was loaded for, not the file\'s', () => {
    const m = DeviceMix.fromRecord({ deviceId: 'screen-b', revision: 2, channels: {} }, { defaults, deviceId: 'screen-a' });
    expect(m.deviceId).toBe('screen-a');
    expect(m.toRecord().deviceId).toBe('screen-a');
    expect(m.view(viewOpts).deviceId).toBe('screen-a');
  });

  it('fromRecord fills a channel added to MIX_CHANNELS later from defaults', () => {
    const old = {
      deviceId: 'screen-a', revision: 7, migrated: true,
      channels: { master: { level: 55, muted: false }, video: { level: 30, muted: true } },
      declared: { app: 'app-a', channels: ['video'] },
      updatedAt: '2026-12-01T00:00:00.000Z', updatedBy: { origin: 'remote' },
    };
    const m = DeviceMix.fromRecord(old, { defaults });
    const r = m.toRecord();
    expect(r.deviceId).toBe('screen-a');
    expect(r.revision).toBe(7);
    expect(r.channels.master).toEqual({ level: 55, muted: false });
    expect(r.channels.video).toEqual({ level: 30, muted: true });
    expect(r.channels.voice).toEqual({ level: 70, muted: false });
    expect(m.view(viewOpts).channels).toEqual({ master: { level: 55, muted: false }, video: { level: 30, muted: true } });
  });
});
