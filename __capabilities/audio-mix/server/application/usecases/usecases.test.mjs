import { describe, it, expect, vi } from 'vitest';
import { effectiveMixSettings } from '../../domain/MixPolicy.mjs';
import { DeviceMixAccess } from '../DeviceMixAccess.mjs';
import { GetDeviceMix } from './GetDeviceMix.mjs';
import { ApplyMixCommand } from './ApplyMixCommand.mjs';
import { SeedDeviceMix } from './SeedDeviceMix.mjs';
import { DeclareSurface } from './DeclareSurface.mjs';
import { SetContentTrim } from './SetContentTrim.mjs';

function fakes({ known = ['screen-a', 'speaker-a'], unconfigured = ['speaker-a'], device = {} } = {}) {
  const records = new Map();
  let trims = {};
  const repository = {
    load: vi.fn(async (id) => (records.has(id) ? structuredClone(records.get(id)) : null)),
    save: vi.fn(async (r) => {
      await new Promise((res) => setTimeout(res, 1)); // a real write yields
      records.set(r.deviceId, structuredClone(r));
    }),
    loadContentTrims: vi.fn(async () => ({ ...trims })),
    mergeContentTrims: vi.fn(async (entries, { replaces = null } = {}) => {
      let added = 0; let replaced = 0; let removed = 0;
      const earlier = (k) => (replaces?.[k] ?? []).includes(trims[k]);
      for (const [k, v] of Object.entries(entries ?? {})) {
        if (!(k in trims)) { trims[k] = v; added += 1; } else if (earlier(k)) { if (trims[k] !== v) replaced += 1; trims[k] = v; }
      }
      for (const k of Object.keys(replaces ?? {})) if (!(k in (entries ?? {})) && k in trims && earlier(k)) { delete trims[k]; removed += 1; }
      return replaces ? { added, replaced, removed } : { added };
    }),
    setContentTrim: vi.fn(async (selector, db) => {
      const previous = selector in trims ? trims[selector] : null;
      trims[selector] = Math.min(12, Math.max(-60, db));
      return { ok: true, previous, db: trims[selector] };
    }),
  };
  const settings = {
    forDevice: (id) => ({ known: known.includes(id), configured: !unconfigured.includes(id), settings: effectiveMixSettings({ household: { defaults: { music: 70, master: 70 } }, device }) }),
  };
  const publisher = { changed: vi.fn(), refused: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  let t = Date.parse('2026-12-17T10:00:00Z');
  const now = () => (t += 1000);
  const advance = (ms) => { t += ms; };
  const access = new DeviceMixAccess({ repository, settings, now });
  const deps = { access, publisher, logger, now };
  return {
    records, repository, publisher, logger, advance,
    get: new GetDeviceMix(deps),
    apply: new ApplyMixCommand(deps),
    seed: new SeedDeviceMix(deps),
    declare: new DeclareSurface(deps),
    setTrim: new SetContentTrim(deps),
  };
}

describe('GetDeviceMix', () => {
  it('an unknown device id is DEVICE_NOT_FOUND and nothing is written', async () => {
    const f = fakes();
    for (const id of ['screen-z', '../x', 'browser:abcd1234']) {
      expect(await f.get.execute({ deviceId: id })).toEqual({ ok: false, code: 'DEVICE_NOT_FOUND' });
    }
    expect(f.repository.save).not.toHaveBeenCalled();
    expect(f.repository.load).not.toHaveBeenCalled();
  });

  it('a device with no mix block and no declared surface has no mix: NO_MIX, nothing written', async () => {
    const f = fakes();
    expect(await f.get.execute({ deviceId: 'speaker-a' })).toEqual({ ok: false, code: 'NO_MIX' });
    expect(await f.apply.execute({ deviceId: 'speaker-a', value: { channel: 'master', step: 1 } })).toEqual({ ok: false, code: 'NO_MIX' });
    expect(await f.seed.execute({ deviceId: 'speaker-a', channels: { master: 40 } })).toEqual({ ok: false, code: 'NO_MIX' });
    expect(f.repository.save).not.toHaveBeenCalled();
    expect(f.publisher.changed).not.toHaveBeenCalled();
    expect(f.publisher.refused).not.toHaveBeenCalled();
  });

  it('a stored record with no declared surface does not give an unconfigured device a mix', async () => {
    const f = fakes();
    f.records.set('speaker-a', { deviceId: 'speaker-a', revision: 0, channels: {}, declared: null });
    expect(await f.get.execute({ deviceId: 'speaker-a' })).toEqual({ ok: false, code: 'NO_MIX' });
  });

  it('declaring a surface gives an unconfigured device its mix', async () => {
    const f = fakes();
    const declared = await f.declare.execute({ deviceId: 'speaker-a', app: 'screen', channels: ['video'] });
    expect(declared.ok).toBe(true);
    expect(f.repository.save).toHaveBeenCalledTimes(1);
    const r = await f.get.execute({ deviceId: 'speaker-a' });
    expect(r.ok).toBe(true);
    expect(r.view.advertisement.channels).toEqual(['master', 'video']);
  });

  it('the first read seeds and saves the mix', async () => {
    const f = fakes();
    const r = await f.get.execute({ deviceId: 'screen-a' });
    expect(r.ok).toBe(true);
    expect(r.view).toMatchObject({ deviceId: 'screen-a', revision: 0, migrated: false, channels: { master: { level: 70, muted: false } } });
    expect(f.repository.save).toHaveBeenCalledTimes(1);
    await f.get.execute({ deviceId: 'screen-a' });
    expect(f.repository.save).toHaveBeenCalledTimes(1);
  });

  it('the view carries the content trims', async () => {
    const f = fakes();
    await f.repository.mergeContentTrims({ 'plex:1': -4 });
    expect((await f.get.execute({ deviceId: 'screen-a' })).view.contentTrims).toEqual({ 'plex:1': -4 });
  });
});

describe('ApplyMixCommand', () => {
  it('two concurrent steps on one device both apply', async () => {
    const f = fakes();
    await f.declare.execute({ deviceId: 'screen-a', app: 'app-a', channels: ['music'] });
    const [a, b] = await Promise.all([
      f.apply.execute({ deviceId: 'screen-a', value: { channel: 'music', step: 1 }, origin: 'remote' }),
      f.apply.execute({ deviceId: 'screen-a', value: { channel: 'music', step: 1 }, origin: 'remote' }),
    ]);
    // revision 1 is the declaration
    expect(a.appliedAs).toEqual({ channel: 'music', level: 75, muted: false, revision: 2 });
    expect(b.appliedAs).toEqual({ channel: 'music', level: 80, muted: false, revision: 3 });
    expect(f.records.get('screen-a').channels.music.level).toBe(80);
  });

  it('a change publishes the view and the change', async () => {
    const f = fakes();
    const r = await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', level: 40 }, origin: 'local-key' });
    expect(r).toEqual({ ok: true, appliedAs: { channel: 'master', level: 40, muted: false, revision: 1 } });
    expect(f.publisher.changed).toHaveBeenCalledTimes(1);
    const event = f.publisher.changed.mock.calls[0][0];
    expect(event.deviceId).toBe('screen-a');
    expect(event.view.channels.master).toEqual({ level: 40, muted: false });
    expect(event.change).toMatchObject({ channel: 'master', level: 40, previous: { level: 70, muted: false }, origin: 'local-key', revision: 1 });
    expect(f.publisher.refused).not.toHaveBeenCalled();
  });

  it('a refusal publishes refused and not changed, and saves nothing new', async () => {
    const f = fakes({ device: { mix: { locks: ['master'] } } });
    await f.get.execute({ deviceId: 'screen-a' });
    const saves = f.repository.save.mock.calls.length;
    expect(await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'remote' }))
      .toEqual({ ok: false, code: 'MIX_LOCKED' });
    expect(await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'music', step: 1 }, origin: 'remote' }))
      .toEqual({ ok: false, code: 'CHANNEL_NOT_DECLARED' });
    expect(f.publisher.changed).not.toHaveBeenCalled();
    expect(f.publisher.refused).toHaveBeenCalledWith({ deviceId: 'screen-a', channel: 'master', code: 'MIX_LOCKED', origin: 'remote' });
    expect(f.repository.save.mock.calls.length).toBe(saves);
  });

  it('an unknown device is DEVICE_NOT_FOUND and writes nothing', async () => {
    const f = fakes();
    expect(await f.apply.execute({ deviceId: 'screen-z', value: { channel: 'master', step: 1 }, origin: 'remote' }))
      .toEqual({ ok: false, code: 'DEVICE_NOT_FOUND' });
    expect(f.repository.save).not.toHaveBeenCalled();
  });

  it('a bad value or origin is INVALID_VALUE', async () => {
    const f = fakes();
    expect((await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master' }, origin: 'remote' })).code).toBe('INVALID_VALUE');
    expect((await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'bogus' })).code).toBe('INVALID_VALUE');
  });

  it('a stale absolute set still applies and is logged', async () => {
    const f = fakes();
    await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'remote' });
    await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'remote' });
    const r = await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', level: 30 }, origin: 'remote', revision: 1 });
    expect(r.appliedAs).toEqual({ channel: 'master', level: 30, muted: false, revision: 3 });
    expect(f.logger.info).toHaveBeenCalledWith('audio-mix.stale-set', expect.objectContaining({ deviceId: 'screen-a', channel: 'master', revision: 1, current: 2 }));
  });

  it('a step with an old revision is not stale (steps are relative)', async () => {
    const f = fakes();
    await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'remote' });
    await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'remote', revision: 0 });
    expect(f.logger.info).not.toHaveBeenCalledWith('audio-mix.stale-set', expect.anything());
  });
});

describe('ApplyMixCommand — a repeated commandId applies once', () => {
  const step = (f, commandId, deviceId = 'screen-a') => f.apply.execute({ deviceId, value: { channel: 'master', step: 1 }, origin: 'remote', commandId });

  it('a retry with the same commandId answers the first result and changes nothing', async () => {
    const f = fakes();
    const first = await step(f, 'c1');
    const again = await step(f, 'c1');
    expect(again).toEqual(first);
    expect(f.records.get('screen-a').channels.master.level).toBe(75);
    expect(f.records.get('screen-a').revision).toBe(1);
    expect(f.publisher.changed).toHaveBeenCalledTimes(1);
    expect(f.logger.info).toHaveBeenCalledWith('audio-mix.duplicate-command', expect.objectContaining({ deviceId: 'screen-a', commandId: 'c1' }));
  });

  it('concurrent duplicates also apply once', async () => {
    const f = fakes();
    const [a, b] = await Promise.all([step(f, 'c1'), step(f, 'c1')]);
    expect(a).toEqual(b);
    expect(f.records.get('screen-a').channels.master.level).toBe(75);
  });

  it('a different commandId, or none, applies again', async () => {
    const f = fakes();
    await step(f, 'c1');
    await step(f, 'c2');
    await step(f, undefined);
    await step(f, undefined);
    expect(f.records.get('screen-a').channels.master.level).toBe(90);
  });

  it('the memory lasts about a minute', async () => {
    const f = fakes();
    await step(f, 'c1');
    f.advance(61_000);
    await step(f, 'c1');
    expect(f.records.get('screen-a').channels.master.level).toBe(80);
  });

  it('a refusal is remembered as the answer too', async () => {
    const f = fakes({ device: { mix: { locks: ['master'] } } });
    expect(await step(f, 'c1')).toEqual({ ok: false, code: 'MIX_LOCKED' });
    expect(await step(f, 'c1')).toEqual({ ok: false, code: 'MIX_LOCKED' });
    expect(f.publisher.refused).toHaveBeenCalledTimes(1);
  });
});

describe('SeedDeviceMix', () => {
  it('imports once: seeded true, then false', async () => {
    const f = fakes();
    const first = await f.seed.execute({ deviceId: 'screen-a', channels: { master: { level: 45, muted: false } }, contentTrims: { 'plex:show:9': -4 } });
    expect(first.ok).toBe(true);
    expect(first.seeded).toBe(true);
    expect(first.view).toMatchObject({ migrated: true, revision: 1, channels: { master: { level: 45, muted: false } }, contentTrims: { 'plex:show:9': -4 } });
    const second = await f.seed.execute({ deviceId: 'screen-a', channels: { master: { level: 90, muted: false } }, contentTrims: { 'plex:show:9': -9, 'plex:1': -1 } });
    expect(second.seeded).toBe(false);
    expect(second.view.channels.master.level).toBe(45);
    expect(second.view.contentTrims).toEqual({ 'plex:show:9': -4 });
    expect(f.publisher.changed).toHaveBeenCalledTimes(1);
    expect(f.publisher.changed.mock.calls[0][0].change).toMatchObject({ origin: 'migration', revision: 1 });
  });

  it('a corrected import (version 2) repairs what version 1 wrote and keeps what people changed since', async () => {
    const f = fakes();
    // Version 1: Video 10, two bad trims; then a person set Video 70 (the stopgap) and one trim was edited.
    await f.seed.execute({ deviceId: 'screen-a', channels: { video: { level: 10 } }, contentTrims: { 'plex:1': 12, 'plex:2': 12, 'plex:show:9': -60 } });
    await f.declare.execute({ deviceId: 'screen-a', app: 'app-a', channels: ['video', 'music'] });
    await f.apply.execute({ deviceId: 'screen-a', value: { channel: 'video', level: 70 }, origin: 'remote', commandId: 'c-70' });
    await f.repository.mergeContentTrims({ 'plex:2': 4 }, { replaces: { 'plex:2': [12] } }); // a hand edit
    f.publisher.changed.mockClear();
    const v2 = {
      version: 2,
      channels: { video: { level: 90 } },
      contentTrims: { 'plex:1': -3.1, 'plex:2': -1, 'plex:3': 0.5 },
      replaces: { channels: { video: [{ level: 10 }, { level: 70 }] }, contentTrims: { 'plex:1': [12], 'plex:2': [12], 'plex:show:9': [-60] } },
    };
    const r = await f.seed.execute({ deviceId: 'screen-a', ...v2 });
    expect(r).toMatchObject({ ok: true, seeded: true });
    expect(r.view.channels.video).toEqual({ level: 90, muted: false });
    expect(r.view.importVersion).toBe(2);
    expect(r.view.contentTrims).toEqual({ 'plex:1': -3.1, 'plex:2': 4, 'plex:3': 0.5 });
    expect(f.logger.info).toHaveBeenCalledWith('audio-mix.imported', expect.objectContaining({
      deviceId: 'screen-a', version: 2, previousVersion: 1, channelsWritten: ['video'], channelsKept: [], contentTrimsAdded: 1, contentTrimsReplaced: 1, contentTrimsRemoved: 1,
    }));
    expect(f.publisher.changed).toHaveBeenCalledTimes(1);
    // Once is enough.
    expect((await f.seed.execute({ deviceId: 'screen-a', ...v2, channels: { video: { level: 50 } } })).seeded).toBe(false);
    // An old screen (no version) never re-imports over it.
    expect((await f.seed.execute({ deviceId: 'screen-a', channels: { video: { level: 50 } } })).seeded).toBe(false);
  });

  it('an unknown device is DEVICE_NOT_FOUND', async () => {
    const f = fakes();
    expect(await f.seed.execute({ deviceId: 'screen-z', channels: {} })).toEqual({ ok: false, code: 'DEVICE_NOT_FOUND' });
    expect(f.repository.mergeContentTrims).not.toHaveBeenCalled();
  });
});

describe('DeclareSurface', () => {
  it('declares channels, drops invalid ones with a warning', async () => {
    const f = fakes();
    const r = await f.declare.execute({ deviceId: 'screen-a', app: 'app-a', channels: ['video', 'speaker', 'master'] });
    expect(r.ok).toBe(true);
    expect(r.view.advertisement.channels).toEqual(['master', 'video']);
    expect(Object.keys(r.view.channels)).toEqual(['master', 'video']);
    expect(f.logger.warn).toHaveBeenCalledWith('audio-mix.declare.dropped', expect.objectContaining({ deviceId: 'screen-a', dropped: ['speaker'] }));
  });

  it('publishes and saves only when the declaration changes', async () => {
    const f = fakes();
    await f.declare.execute({ deviceId: 'screen-a', app: 'app-a', channels: ['video'] });
    const saves = f.repository.save.mock.calls.length;
    expect(f.publisher.changed).toHaveBeenCalledTimes(1);
    await f.declare.execute({ deviceId: 'screen-a', app: 'app-a', channels: ['video'] });
    expect(f.repository.save.mock.calls.length).toBe(saves);
    expect(f.publisher.changed).toHaveBeenCalledTimes(1);
    await f.declare.execute({ deviceId: 'screen-a', app: 'app-b', channels: ['music'] });
    expect(f.publisher.changed).toHaveBeenCalledTimes(2);
  });

  it('an unknown device is DEVICE_NOT_FOUND', async () => {
    const f = fakes();
    expect(await f.declare.execute({ deviceId: 'screen-z', app: 'a', channels: [] })).toEqual({ ok: false, code: 'DEVICE_NOT_FOUND' });
  });
});

describe('SetContentTrim', () => {
  it('sets one content trim, answers the view with it, and publishes a content-trim change', async () => {
    const f = fakes();
    await f.repository.mergeContentTrims({ 'plex:show:9': -19.1 });
    const r = await f.setTrim.execute({ deviceId: 'screen-a', selector: 'plex:show:9', db: 2.5, origin: 'local-touch' });
    expect(r).toMatchObject({ ok: true, selector: 'plex:show:9', db: 2.5, previous: -19.1 });
    expect(r.view.contentTrims['plex:show:9']).toBe(2.5);
    expect(f.publisher.changed).toHaveBeenCalledWith(expect.objectContaining({
      deviceId: 'screen-a',
      change: expect.objectContaining({ kind: 'content-trim', channel: null, selector: 'plex:show:9', db: 2.5, previous: -19.1, origin: 'local-touch' }),
    }));
  });

  it('refuses a bad value, an unknown device, and a device with no mix, writing nothing', async () => {
    const f = fakes();
    for (const bad of [{ selector: '', db: 0 }, { selector: 'x', db: Number.NaN }, { selector: 'x', db: 0, origin: 'nobody' }, { selector: 'x'.repeat(201), db: 0 }]) {
      expect(await f.setTrim.execute({ deviceId: 'screen-a', ...bad })).toEqual({ ok: false, code: 'INVALID_VALUE' });
    }
    expect(await f.setTrim.execute({ deviceId: 'screen-z', selector: 'x', db: 0 })).toEqual({ ok: false, code: 'DEVICE_NOT_FOUND' });
    expect(await f.setTrim.execute({ deviceId: 'speaker-a', selector: 'x', db: 0 })).toEqual({ ok: false, code: 'NO_MIX' });
    expect(f.repository.setContentTrim).not.toHaveBeenCalled();
    expect(f.publisher.changed).not.toHaveBeenCalled();
  });
});
