import os from 'node:os';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { DeviceActivityService } from '#apps/devices/services/DeviceActivityService.mjs';
import { createDeviceRegistry, heldOn, nowOn, peopleOn } from './deviceRegistry.mjs';

const bus = { onClientMessage() {}, onClientDisconnection() {} };
const household = (files) => ({ household: { write: () => {}, read: (a) => { if (a in files) return files[a]; const e = new Error('nope'); e.code = 'ENOENT'; throw e; } } });

describe('device registry sources', () => {
  it('splits the machine from the app, counts paired speakers, and finds the e-ink panels and HA readers', async () => {
    const recent = new Date(Date.now() - 3_600_000).toISOString();
    const fleet = createDeviceRegistry({
      eventBus: bus,
      playbackHubContainer: { broadcaster: { getLastSnapshot: () => ({ fetchedAt: new Date(), devices: [
        { color: 'green', status_code: 'playing', status: 'Playing' },
        { color: 'yoto', status_code: 'unpaired', status: 'No speaker paired' },
      ] }) } },
      haGateway: { getState: async () => ({ state: 'on', lastChanged: recent }) },
      dataService: household({
        'hardware/fleet': { readers: [{ id: 'livingroom-nfc', name: 'Living-room NFC reader', ha_status: 'binary_sensor.reader_status', trigger_location: 'livingroom' }] },
        'hardware/eink/telemetry': { 'upstairs-eink': { at: recent, batteryPercent: 41 } },
        'screens/upstairs-eink': { refresh: { interval: '6h' }, hardware: { device: 'reterminal-e1004' } },
      }),
    });
    const { members } = await fleet.status();
    const by = Object.fromEntries(members.map((m) => [m.id, m]));
    expect(by.server.detail).toMatch(/^Machine up /);
    expect(by.app.detail).toMatch(/^Up /);
    expect(by['playback-hub']).toMatchObject({ detail: '1 speaker', opens: 'speakers' });
    expect(by['livingroom-nfc']).toMatchObject({ name: 'Living-room NFC reader', state: 'online' });
    expect(by['upstairs-eink']).toMatchObject({ name: 'Upstairs e-ink panel', state: 'online', detail: 'Battery 41% · wakes every 6 h' });
    const hub = await fleet.detail('playback-hub');
    expect(hub.info.map((i) => i.label)).not.toContain('Yoto lane');
  });

  it('gathers screens, Android apps, phones, speakers and the step mat, one record each', async () => {
    const readAndroidStatus = vi.fn(async () => ({ summary: { appVersion: '2026.1.1', batteryLevel: 80, plugged: true, storageFree: 1, storageTotal: 4 } }));
    const fleet = createDeviceRegistry({
      eventBus: bus, readAndroidStatus, isPhonePresent: () => true,
      readScreen: (id) => (id === 'den-tv' ? { online: true, lastSeenAt: '2026-01-01T00:00:00.000Z' } : null),
      readNow: (id) => (id === 'den-tv' ? { state: 'playing', title: 'A film', image: null, progress: null } : null),
      playbackHubContainer: { broadcaster: { getLastSnapshot: () => ({ fetchedAt: new Date(), devices: [
        { color: 'red', status_code: 'absent', status: 'Speaker off or out of range' }, { color: 'blue', status_code: 'playing', status: 'Playing' }] }) } },
      dataService: household({
        'hardware/pressure-mats/config': { pressure_mats: { 'sample-mat': {} } },
        'hardware/device-builds': { targets: { 'wall-tablet': { id: '2026.1.2' } } },
        'hardware/devices': { devices: {
          'den-tv': { name: 'Den', type: 'linux-pc', fleet: true }, phone: { type: 'phone', content_control: { provider: 'phone-inbox' } },
          'wall-tablet': { type: 'android-tablet', content_control: { provider: 'dayside-android' } },
          'speaker-red': { type: 'speaker', fleet: true }, 'speaker-blue': { type: 'speaker', fleet: true },
        } },
      }),
    });
    const by = Object.fromEntries((await fleet.devices()).devices.map((d) => [d.id, d]));
    expect(by['den-tv']).toMatchObject({ connection: { state: 'connected' }, software: { state: 'none' },
      now: { state: 'playing', title: 'A film', image: null, progress: null } });
    expect(by.phone).toMatchObject({ connection: { state: 'connected' }, software: { state: 'unknown' } });
    expect(by['wall-tablet']).toMatchObject({ software: { state: 'behind', build: { version: '2026.1.1' } },
      vitals: { batteryPercent: 80, charging: true, diskPercent: 75 } });
    expect(by['speaker-red']).toMatchObject({ via: 'playback-hub', connection: { state: 'asleep' }, software: { state: 'none' } });
    expect(by['speaker-blue'].connection.state).toBe('connected');
    expect(by['sample-mat'].software.state).toBe('unknown');
    expect(by.app).toBeUndefined();
    expect(by.server.sources).toEqual(['server', 'app']);
    await fleet.devices();
    expect(readAndroidStatus).toHaveBeenCalledTimes(1);
    expect((await fleet.status()).members.map((m) => m.id)).not.toContain('speaker-blue');
  });

  it('says what is on from the shared activity record, and leaves out what is personal', () => {
    const asked = [];
    const service = activities => ({ summary: (id, reader) => { asked.push([id, reader]); return { activities }; } });
    const pages = { kind: 'pages', unit: 'pages', current: 4, total: 52, to: 5 };
    expect(nowOn(service([{ schema: 'reading.session', version: 1, label: 'Reading', payload: { title: 'A magazine' }, progress: [pages] }]), 'den-tv'))
      .toEqual({ state: 'showing', title: 'A magazine', image: null, progress: pages });
    const film = state => service([{ schema: 'media.playback', version: 1, label: 'A film', payload: { state, currentItem: { title: 'A film', thumbnail: '/a.jpg' } } }]);
    expect(nowOn(film('buffering'), 'den-tv')).toEqual({ state: 'playing', title: 'A film', image: '/a.jpg', progress: null });
    expect(nowOn(film('ended'), 'den-tv')).toBeNull();
    expect(nowOn(service([]), 'den-tv')).toBeNull();
    expect(asked[0][1].fullQueue).toBe(true); // which photo of a slideshow is up
    // It names things as every other viewer does.
    const score = { schema: 'piano.practice', version: 1, label: 'Piano practice', payload: { instrument: 'Piano', performing: false, exercise: 'A small tune' } };
    expect(nowOn(service([score]), 'den-tv').title).toBe('Piano · A small tune');
    expect(nowOn(service([{ schema: 'scene.display', label: 'den', payload: { sceneId: 'den' } }]), 'den-tv')).toBeNull();
    const app = appId => service([{ schema: 'app.running', label: appId, payload: { appId } }]);
    expect(nowOn(app('screen'), 'den-tv')).toBeNull();
    expect(nowOn(app('screensaver'), 'den-tv')).toBeNull();
    expect(nowOn(app('piano'), 'den-tv')).toMatchObject({ state: 'showing', title: 'piano' });
    const [id, reader] = asked[0];
    expect([id, reader.canView({}, { privacy: 'household' }), reader.canView({}, { privacy: 'personal' })]).toEqual(['den-tv', true, false]);
  });

  it('holds a screen for an open document, and not for one that was closed or finished, nor for an app that only runs', () => {
    const service = new DeviceActivityService({ acceptsPublisher: () => true });
    const lease = service.open({ deviceId: 'den-tv', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
    let revision = 0;
    const show = activities => { service.replace(lease, ++revision, { mode: 'full', observedAt: Date.now(), activities }); return heldOn(service, 'den-tv'); };
    const magazine = state => ({ id: 'read', schema: 'reading.session', version: 1, label: 'Reading', primary: true, focused: true,
      payload: { workId: 'book', page: 4, title: 'A magazine' },
      contexts: [{ schema: 'lifecycle', version: 1, payload: { state, phase: 'reading', transitionedAt: Date.now() } }] });
    const app = { id: 'app', schema: 'app.running', version: 1, label: 'Piano', primary: true, focused: true, payload: { appId: 'piano' } };
    expect(show([magazine('active')])).toMatchObject({ state: 'showing', title: 'A magazine' });
    expect(show([])).toBeNull();
    expect(show([magazine('ended')])).toBeNull();
    expect(show([app])).toBeNull();
    expect(nowOn(service, 'den-tv')).toMatchObject({ state: 'showing' });
    expect(show([magazine('active')])).not.toBeNull();
    service.close(lease);
    expect(heldOn(service, 'den-tv')).toBeNull();
  });

  describe('a board polled over HTTP', () => {
    afterEach(() => vi.unstubAllGlobals());
    const make = () => createDeviceRegistry({
      eventBus: bus,
      dataService: household({ 'hardware/fleet': { polled: [
        { id: 'office-ir', name: 'Office IR blaster', health: 'http://board.example/health', via: 'Home Assistant' },
        { id: 'bad', name: 'Bad', health: 'file:///etc/passwd' },
      ] } }),
    });

    it('is online while its health page answers, with its uptime and what it sent', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ uptime_ms: 7_200_000, sends: 3, last_code: 'power', codes: ['power', 'hdmi1'] }) })));
      const fleet = make();
      const { members } = await fleet.status();
      expect(members.map((m) => m.id)).not.toContain('bad');
      expect(members.find((m) => m.id === 'office-ir')).toMatchObject({ state: 'online', detail: 'Board up 2 h' });
      const d = await fleet.detail('office-ir');
      expect(d.info).toContainEqual({ label: 'Sent since boot', value: '3 (last: power)' });
      expect(d.logs.available).toBe(false);
    });

    it('is offline when it does not answer, keeping when it last did', async () => {
      const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ uptime_ms: 60_000 }) }));
      vi.stubGlobal('fetch', fetch);
      const fleet = make();
      await fleet.status();
      fetch.mockRejectedValue(new Error('timeout'));
      const row = (await fleet.status()).members.find((m) => m.id === 'office-ir');
      expect(row.state).toBe('offline');
      expect(row.lastSeenAt).not.toBeNull();
    });
  });
});

it('preserves the server drill-down and supplies keyed process readings', async () => {
  const fleet = createDeviceRegistry({ eventBus: bus, dataService: household({}) });
  const uptime = vi.spyOn(os, 'uptime').mockReturnValueOnce(10800);
  const { info, member } = await fleet.detail('server').finally(() => uptime.mockRestore());
  expect(info.slice(0, 4).map(row => row.label)).toEqual(['Machine up', 'Load', 'Memory', 'System']);
  const values = Object.fromEntries(info.map(({key,value}) => [key,value]));
  expect(member.detail).toBe('Machine up 3 h');
  expect(values.machineUp).toBe('3 h');
  expect(values.node).toBe(process.version);
  expect(values.rss).toMatch(/MiB|GiB/);
  expect(values.appUp).toBeTruthy();
});

describe('screen station telemetry', () => {
  afterEach(() => vi.unstubAllGlobals());
  const make = () => createDeviceRegistry({
    eventBus: bus,
    configService: { get: () => ({ enabled: true, url: 'http://logs.example/insert/jsonline' }) },
    dataService: household({ 'hardware/devices': { devices: {
      'den-tv': { fleet: true }, 'bad" OR *': { fleet: true },
    } } }),
  });
  const row = { _time: '2026-12-28T10:00:00.123456Z', _msg: 'station.input', 'context.deviceId': 'den-tv',
    'data.stationId': 'screen', 'data.deviceClass': 'keyboard', 'data.action': 'select',
    'data.phase': 'delivered', 'data.disposition': 'captured', 'data.elapsedMs': '0', 'data.serial': 'private' };
  const health = { ...row, _msg: 'station.health', 'data.width': '800', 'data.height': '600', 'data.dpr': '1.5',
    'data.orientation': 'landscape', 'data.input': 'keyboard,pointer', 'data.inputHealth': 'ready', 'data.online': 'false' };
  const response = rows => ({ ok: true, text: async () => rows.map(r => JSON.stringify(r)).join('\n') });

  it('queries one device and projects only known telemetry even when the store returns unrelated or malformed fields', async () => {
    const fetch = vi.fn(async () => response([row, health, { ...row, 'context.deviceId': 'den-tv-2' },
      { ...row, _msg: 'station.input.private' }, { ...row, _msg: 'other' },
      { ...row, level: 'private', _time: 'private', 'context.device': 'private', 'data.stationId': 'private',
        'data.phase': 'repeats', 'data.count': '7', 'data.action': 'private', 'data.elapsedMs': '123private' },
      { ...health, 'data.kind': 'piano', 'data.input': 'keyboard,private', 'data.orientation': 'private', 'data.dpr': '1e999' }]));
    vi.stubGlobal('fetch', fetch);
    const fleet = make();
    expect((await fleet.detail('bad" OR *:screen')).logs.available).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    const { logs } = await fleet.detail('den-tv:screen', { search: 'station', hours: 1 });
    const query = fetch.mock.calls[0][1].body.get('query');
    expect(query).toContain('_time:1h');
    expect(query).toContain('"context.deviceId":="den-tv"');
    expect(query).toContain('(_msg:="station.input" OR _msg:="station.health")');
    expect(logs.events.map(e => e.station)).toEqual([
      { kind: 'screen', deviceClass: 'keyboard', action: 'select', phase: 'delivered', disposition: 'captured', elapsedMs: 0 },
      { kind: 'screen', width: 800, height: 600, dpr: 1.5, orientation: 'landscape', input: 'keyboard,pointer', inputHealth: 'ready', online: false },
      { deviceClass: 'keyboard', phase: 'repeats', count: 7, disposition: 'captured' },
      { kind: 'piano', width: 800, height: 600, inputHealth: 'ready', online: false },
    ]);
    expect(JSON.stringify(logs)).not.toContain('private');
  });

  it('retains the latest health reading when input fills the page', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response(Array(40).fill(row))).mockResolvedValueOnce(response([health]));
    vi.stubGlobal('fetch', fetch);
    const { logs } = await make().detail('den-tv:screen', { search: 'station', hours: 1 });
    expect(logs.events).toHaveLength(40);
    expect(logs.events.at(-1).event).toBe('station.health');
    expect(fetch.mock.calls[1][1].body.get('query')).toContain('"context.deviceId":="den-tv" AND _msg:="station.health"');
  });

  it('keeps raw log fragments out of station parse errors', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'private data' }));
    const { logs } = await make().detail('den-tv:screen');
    expect(logs.available).toBe(false);
    expect(logs.reason).not.toContain('private');
  });
});

describe('who a screen says is using it', () => {
  it('names each member once, from any of its activities, and leaves guests out', () => {
    const alex = { id: 'learner-1', name: 'Alex', role: 'player' };
    const service = { current: () => ({ activities: [{ audience: { people: [alex] } }, { payload: { audience: { people: [alex, { id: 'guest', guest: true }] } } }, { payload: {} }] }) };
    expect(peopleOn(service, 'den')).toEqual([{ id: 'learner-1', name: 'Alex' }]);
    expect(peopleOn({ current: () => ({ activities: [] }) }, 'den')).toEqual([]);
    expect(peopleOn(null, 'den')).toEqual([]);
  });
});
