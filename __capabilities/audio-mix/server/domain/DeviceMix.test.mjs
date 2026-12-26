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
      importVersion: 0,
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
    expect(m.importLegacy({ channels: { master: { level: 42, muted: true }, speaker: { level: 10 }, video: { level: 'x' } }, now: T1 })).toEqual({ written: ['master'], kept: [] });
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

  it('a later import version replaces a channel only while it still holds what an earlier import (or a listed value) left', () => {
    // A version-1 import (no `imported` block: written before versions existed).
    const v1 = DeviceMix.fromRecord({
      deviceId: 'screen-a', revision: 3, migrated: true,
      channels: { video: { level: 10, muted: false }, music: { level: 55, muted: false }, games: { level: 35, muted: false } },
      updatedAt: '2026-12-17T07:42:27.699Z', updatedBy: { origin: 'remote' },
    }, { defaults });
    expect(v1.importVersion).toBe(1);
    const res = v1.importLegacy({
      version: 2,
      channels: { video: { level: 90 }, music: { level: 90 }, games: { level: 60 } },
      replaces: { video: [{ level: 10 }, { level: 70 }], music: [{ level: 50 }] },
      now: T1,
    });
    expect(res).toEqual({ written: ['video'], kept: ['music', 'games'] });
    const r = v1.toRecord();
    expect(r.channels.video).toEqual({ level: 90, muted: false });
    expect(r.channels.music).toEqual({ level: 55, muted: false }); // a person moved it: kept
    expect(r.channels.games).toEqual({ level: 35, muted: false }); // no earlier value to match: kept
    expect(r.revision).toBe(4);
    expect(r.updatedBy).toEqual({ origin: 'migration' });
    expect(r.imported).toEqual({ version: 2, channels: { video: { level: 90, muted: false } } });
    expect(v1.importVersion).toBe(2);
    // The same version again: nothing.
    expect(v1.importLegacy({ version: 2, channels: { video: { level: 50 } }, replaces: { video: [{ level: 90 }] }, now: T1 + 1 })).toBe(false);
    expect(v1.toRecord()).toEqual(r);
  });

  it('a stopgap value is replaceable too (the listed 70), but a later hand change is kept', () => {
    const at70 = DeviceMix.fromRecord({ deviceId: 'screen-a', revision: 3, migrated: true, channels: { video: { level: 70, muted: false } } }, { defaults });
    expect(at70.importLegacy({ version: 2, channels: { video: { level: 90 } }, replaces: { video: [{ level: 10 }, { level: 70 }] }, now: T1 }))
      .toEqual({ written: ['video'], kept: [] });
    expect(at70.toRecord().channels.video.level).toBe(90);
    const moved = DeviceMix.fromRecord({ deviceId: 'screen-a', revision: 4, migrated: true, channels: { video: { level: 75, muted: false } } }, { defaults });
    expect(moved.importLegacy({ version: 2, channels: { video: { level: 90 } }, replaces: { video: [{ level: 10 }, { level: 70 }] }, now: T1 }))
      .toEqual({ written: [], kept: ['video'] });
    expect(moved.toRecord().channels.video.level).toBe(75);
    expect(moved.importVersion).toBe(2);
  });

  it('a version-2 import remembers what it wrote, so version 3 can replace it with no list', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    m.importLegacy({ version: 2, channels: { video: { level: 90 } }, now: T1 });
    expect(m.importLegacy({ version: 3, channels: { video: { level: 85 } }, now: T1 + 1 })).toEqual({ written: ['video'], kept: [] });
    expect(m.toRecord().channels.video.level).toBe(85);
    const back = DeviceMix.fromRecord(m.toRecord(), { defaults });
    expect(back.importVersion).toBe(3);
    expect(back.toRecord().imported).toEqual({ version: 3, channels: { video: { level: 85, muted: false } } });
  });

  it('importLegacy of nothing still marks the mix migrated', () => {
    const m = DeviceMix.seed({ deviceId: 'screen-a', defaults, now: T0 });
    expect(m.importLegacy({ now: T1 })).toEqual({ written: [], kept: [] });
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

  it('the view carries the curve kind it is given, db when none', () => {
    const mix = DeviceMix.seed({ deviceId: 'screen-a', defaults: {}, now: '2026-01-01T00:00:00Z' });
    expect(mix.view({ step: 5, rangeDb: 40 }).curve).toEqual({ kind: 'db', rangeDb: 40 });
    expect(mix.view({ step: 5, rangeDb: 40, curveKind: 'linear' }).curve).toEqual({ kind: 'linear', rangeDb: 40 });
  });
});
