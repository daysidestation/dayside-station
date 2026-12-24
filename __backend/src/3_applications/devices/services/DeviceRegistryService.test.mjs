import { describe, it, expect } from 'vitest';
import { DeviceRegistryService, searchFilter, logEvent } from './DeviceRegistryService.mjs';

const clockAt = (ms) => ({ now: () => ms });
// Reads in these tests settle at once; the deadline itself is the scheduler's.
const scheduler = { withDeadline: (work) => Promise.resolve(work) };

describe('DeviceRegistryService', () => {
  it('reports each member, and a broken read as unknown without hiding the rest', async () => {
    const service = new DeviceRegistryService({ scheduler,
      clock: clockAt(Date.parse('2026-12-08T20:00:00Z')),
      sources: [
        { id: 'server', name: 'Server', kind: 'server', read: () => ({ state: 'online', detail: 'Up 3 h' }) },
        { id: 'hub', name: 'Hub', kind: 'hub', read: () => { throw new Error('boom'); } },
        { id: 'ha', name: 'Reader', kind: 'reader', read: async () => ({ state: 'online' }), opens: 'speakers' },
      ],
    });
    const { members } = await service.status();
    expect(members[0]).toMatchObject({ id: 'server', state: 'online', detail: 'Up 3 h', keepalive: true });
    expect(members[1]).toMatchObject({ id: 'hub', state: 'unknown', detail: 'Could not read: boom' });
    expect(members[2]).toMatchObject({ id: 'ha', state: 'online', opens: 'speakers' });
  });

  it('drills into a member: its info and its newest log events, narrowed by a search', async () => {
    const asked = [];
    const service = new DeviceRegistryService({ scheduler,
      clock: clockAt(0),
      queryLogs: async (q) => { asked.push(q); return [{ _time: '2026-12-08T20:00:00Z', level: 'warn', _msg: 'relay.gone', 'data.id': 'omr' }]; },
      sources: [{ id: 'omr', name: 'OMR', kind: 'relay', read: () => ({ state: 'online' }),
        info: () => [{ label: 'Board', value: 'ESP32' }], logs: '"omr-relay"' }],
    });
    const d = await service.detail('omr', { search: 'gone "x', hours: 6 });
    expect(d.info).toEqual([{ label: 'Board', value: 'ESP32' }]);
    expect(asked[0]).toBe('_time:6h AND ("omr-relay") AND "gone" AND "x" | sort by (_time desc) | limit 40');
    expect(d.logs.events[0]).toMatchObject({ level: 'warn', event: 'relay.gone', text: 'id=omr' });
    expect(await service.detail('nobody')).toBeNull();
  });

  it('reports a member that does not answer in time as unknown', async () => {
    const late = { withDeadline: (_work, { errorFactory }) => Promise.reject(errorFactory()) };
    const service = new DeviceRegistryService({ scheduler: late, sources: [{ id: 'a', name: 'A', kind: 'x', read: () => new Promise(() => {}) }] });
    expect((await service.status()).members[0]).toMatchObject({ state: 'unknown', detail: 'Could not read: no answer in time' });
    expect(() => new DeviceRegistryService({ sources: [] })).toThrow('requires scheduler');
  });

  it('says why there are no logs rather than showing none', async () => {
    const service = new DeviceRegistryService({ scheduler, sources: [{ id: 'a', name: 'A', kind: 'x', read: () => ({ state: 'online' }), logs: 'x' }] });
    expect((await service.detail('a')).logs).toMatchObject({ available: false, reason: 'The log store is not set up' });
  });

  it('a search can only narrow: quotes and backslashes are dropped', () => {
    expect(searchFilter('error  "wifi\\')).toBe('"error" AND "wifi"');
    expect(searchFilter('')).toBe('');
    expect(logEvent({ _msg: 'x', 'data.a': '1', 'data.b': 'null' }).text).toBe('a=1');
  });
});

describe('every device', () => {
  const NOW = Date.parse('2026-01-02T00:00:00Z');
  const make = (options) => new DeviceRegistryService({ scheduler, clock: clockAt(NOW), ...options });
  const by = async (service) => Object.fromEntries((await service.devices()).devices.map((d) => [d.id, d]));

  it('joins what the household says with what each source heard, one record per device', async () => {
    const found = await by(make({
      readDevices: () => ({ 'den-tv': { name: 'Den', type: 'linux-pc', location: 'den' }, camera: { name: 'Camera', type: 'ip-camera' } }),
      readBuilds: () => ({ 'den-tv': { id: 'bbb', builtAt: '2026-01-01T12:00:00Z' } }),
      sources: [
        { id: 'den-tv:screen', device: 'den-tv', name: 'x', listed: false, read: () => ({ state: 'quiet', lastSeenAt: NOW - 1000 }) },
        { id: 'sensors', device: 'den-tv', name: 'Sensors', kind: 'bridge', ours: true,
          read: () => ({ state: 'online', lastSeenAt: NOW, build: { id: 'aaa', builtAt: '2026-01-01T00:00:00Z' }, vitals: { cpuPercent: 9 } }) },
        { id: 'mat', name: 'Mat', kind: 'relay', ours: true, read: () => ({ state: 'online', lastSeenAt: NOW }) },
      ],
    }));
    expect(Object.keys(found)).toEqual(['den-tv', 'camera', 'mat']);
    expect(found['den-tv']).toMatchObject({ name: 'Den', place: 'den', connection: { state: 'connected' },
      software: { state: 'behind', build: { id: 'aaa' }, newest: { id: 'bbb' } }, vitals: { cpuPercent: 9 }, sources: ['den-tv:screen', 'sensors'] });
    expect(found.camera).toMatchObject({ connection: { state: 'unknown' }, software: { state: 'none', build: null } });
    expect(found.mat).toMatchObject({ name: 'Mat', software: { state: 'unknown' } });
  });

  it('keeps screens and speakers out of the list the phone shows', async () => {
    const service = make({ sources: [{ id: 'a', name: 'A', kind: 'speaker', listed: false, read: () => ({ state: 'online' }) }] });
    expect((await service.status()).members).toEqual([]);
    expect((await service.devices()).devices).toHaveLength(1);
  });

  it('remembers across a restart when a device was heard and what it ran', async () => {
    let kept = null;
    const store = { load: () => kept, save: (heard) => { kept = structuredClone(heard); } };
    const source = { id: 'mat', name: 'Mat', kind: 'relay', ours: true };
    await make({ store, sources: [{ ...source, read: () => ({ state: 'online', lastSeenAt: NOW, build: { id: '1.2' } }) }] }).refresh();
    const later = make({ store, clock: clockAt(NOW + 60_000), sources: [{ ...source, read: () => ({ state: 'unknown' }) }] });
    expect((await by(later)).mat).toMatchObject({ connection: { state: 'not-heard', lastSeenAt: '2026-01-02T00:00:00.000Z' },
      software: { state: 'unlisted', build: { id: '1.2' }, saidAt: '2026-01-02T00:00:00.000Z' } });
    expect((await later.status()).members[0]).toMatchObject({ state: 'quiet' });
  });

  it('writes a new build at once and a new time only now and then', async () => {
    let now = NOW, id = '1', saves = 0;
    const service = make({ clock: { now: () => now }, store: { load: () => null, save: () => { saves += 1; } },
      sources: [{ id: 'a', name: 'A', kind: 'x', read: () => ({ state: 'online', lastSeenAt: now, build: { id } }) }] });
    await service.refresh();
    now += 1000; await service.refresh();
    expect(saves).toBe(1);
    id = '2'; now += 1000; await service.refresh();
    expect(saves).toBe(2);
    now += 11 * 60_000; await service.refresh();
    expect(saves).toBe(3);
  });

  it('still answers when the household files or the store cannot be used', async () => {
    const broken = () => { throw new Error('unreadable'); };
    const found = await by(make({ readDevices: broken, readBuilds: broken, store: { load: broken, save: broken },
      sources: [{ id: 'a', name: 'A', kind: 'x', ours: true, read: () => ({ state: 'online', lastSeenAt: NOW, build: { id: '1' } }) }] }));
    expect(found.a.software.state).toBe('unlisted');
  });

  it('says what is playing and keeps the quarter hours it was in use', async () => {
    let now = NOW, playing = true, kept = null;
    const options = { clock: { now: () => now }, store: { load: () => kept, save: (heard) => { kept = structuredClone(heard); } },
      sources: [{ id: 'tv', name: 'TV', kind: 'shield-tv',
        read: () => ({ state: 'online', lastSeenAt: now, ...(playing ? { now: { state: 'playing', title: 'A film' } } : {}) }) }] };
    expect((await by(make(options))).tv).toMatchObject({ now: { title: 'A film' }, usedAt: ['2026-01-02T00:00:00.000Z'] });
    playing = false; now += 3_600_000;
    expect((await by(make(options))).tv).toMatchObject({ now: null, usedAt: ['2026-01-02T00:00:00.000Z'] });
    now += 86_400_000;
    expect((await by(make(options))).tv.usedAt).toEqual([]);
  });
});
