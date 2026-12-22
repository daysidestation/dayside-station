// @vitest-environment node
import { test, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { createPianoBridgeSupervisor, getPianoBridgeSupervisor, _resetForTests } from "./bridge-supervisor.mjs";

afterEach(() => _resetForTests());

const logger = () => {
  const logs = [];
  const f = (level) => (event, data) => logs.push({ level, event, data });
  return { logs, debug: f('debug'), info: f('info'), warn: f('warn'), error: f('error') };
};
const TOKEN = 'k'.repeat(40);
const androidControl = { provider: 'dayside-android', host: 'tablet.invalid', port: 8780, auth_ref: 'dayside-android' };
const configService = (piano, contentControl = androidControl) => ({
  getHouseholdAppConfig: () => piano,
  getHouseholdTimezone: () => 'America/Los_Angeles',
  getDeviceConfig: (id) => (id === 'yellow-room-tablet' ? { content_control: contentControl } : null),
  getHouseholdAuth: (ref) => (ref === 'dayside-android' ? { 'yellow-room-tablet': { token: TOKEN } } : null),
});
const scheduler = { every: () => () => {} };

test('disabled config starts nothing', () => {
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor({
    configService: configService({ bridge_supervisor: { enabled: false } }),
    logger: logger(), scheduler,
  });
  assert.equal(pianoBridgeSupervisor, null);
});

test('enabled but without a device id is an ERROR, not a quiet skip', () => {
  const log = logger();
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor({
    configService: configService({ bridge_supervisor: { enabled: true } }),
    logger: log, scheduler,
  });
  assert.equal(pianoBridgeSupervisor, null);
  assert.equal(log.logs.find((l) => l.event === 'piano-bridge.supervisor.not-started')?.level, 'error');
});

test('inherits device and power entity from sibling blocks; relaunch goes through the lifeline', async () => {
  let restarts = 0;
  const notifies = [];
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor({
    configService: configService({
      midi_wake: { device_id: 'yellow-room-tablet' },
      screen_power_sync: { piano_power_entity: 'binary_sensor.piano_power' },
      bridge_supervisor: { enabled: true, notify_service: 'mobile_app_phone', alert_after_ms: 0 },
    }),
    restartFactory: () => ({ restart: async () => { restarts += 1; return { ok: true }; } }),
    haGateway: {
      getState: async () => ({ state: 'on' }),
      callService: async (...a) => { notifies.push(a); },
    },
    sendPush: async ({ haNotifyService, ...push }) => { notifies.push(['notify', haNotifyService, push]); },
    probeFactory: () => ({ readHealth: async () => ({ reachable: false, error: 'down' }) }),
    logger: logger(), scheduler,
  });
  assert.ok(pianoBridgeSupervisor);
  await pianoBridgeSupervisor.tick();
  await pianoBridgeSupervisor.tick();
  assert.equal(restarts, 1);
  assert.equal(notifies[0][0], 'notify');
  assert.equal(notifies[0][1], 'mobile_app_phone');
});

// ── speaker recovery wiring ──

function deps(pianoConfig, extra = {}) {
  const logs = [];
  const log = (level) => (event, data) => logs.push({ level, event, data });
  return {
    logs,
    args: {
      configService: configService(pianoConfig),
      haGateway: { getState: async () => ({ state: 'on' }), callService: async () => {} },
      logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
      probeFactory: () => ({ readHealth: async () => ({ reachable: true, speaker: true }) }),
      scheduler: { every: () => () => {} },
      eventBus: { broadcast: () => {} },
      ...extra,
    },
  };
}
const base = {
  bridge_supervisor: { enabled: true, device_id: 'yellow-room-tablet' },
};

test('speaker recovery wires the plug entity and the bus when enabled', () => {
  const d = deps({ ...base, speaker_recovery: { enabled: true, plug_entity: 'switch.yellow_room_piano_plug' } });
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor(d.args);
  assert.ok(pianoBridgeSupervisor);
  const created = d.logs.find((l) => l.event === 'piano-bridge.supervisor.created');
  assert.equal(created.data.speakerRecovery, true);
  assert.equal(created.data.plugEntity, 'switch.yellow_room_piano_plug');
});

test('speaker recovery off when the block is absent', () => {
  const d = deps(base);
  createPianoBridgeSupervisor(d.args);
  const created = d.logs.find((l) => l.event === 'piano-bridge.supervisor.created');
  assert.equal(created.data.speakerRecovery, false);
});

test('enabled without a plug entity still runs the Bluetooth rungs and says so', () => {
  const d = deps({ ...base, speaker_recovery: { enabled: true } });
  createPianoBridgeSupervisor(d.args);
  const created = d.logs.find((l) => l.event === 'piano-bridge.supervisor.created');
  assert.equal(created.data.speakerRecovery, true);
  assert.equal(created.data.plugEntity, null);
  assert.ok(d.logs.some((l) => l.event === 'piano.speaker.no-plug' && l.level === 'warn'));
});

test('speaker recovery gets a screen hold when the device and override services are present', () => {
  const d = deps({ ...base, speaker_recovery: { enabled: true, plug_entity: 'switch.yellow_room_piano_plug' } }, {
    deviceService: { get: () => ({ getStatus: async () => ({ screenOn: true }) }) },
    getScreenOverrideService: () => ({ get: () => null, set: () => ({}) }),
  });
  createPianoBridgeSupervisor(d.args);
  const created = d.logs.find((l) => l.event === 'piano-bridge.supervisor.created');
  assert.equal(created.data.screenHold, true);
});

test('without them the ladder still runs, and says the screen is unprotected', () => {
  const d = deps({ ...base, speaker_recovery: { enabled: true, plug_entity: 'switch.yellow_room_piano_plug' } });
  createPianoBridgeSupervisor(d.args);
  assert.equal(d.logs.find((l) => l.event === 'piano-bridge.supervisor.created').data.screenHold, false);
  assert.ok(d.logs.some((l) => l.event === 'piano.speaker.no-screen-hold' && l.level === 'warn'));
});

test('speaker recovery gets a readiness check, and a weekly summary when the log store is configured', () => {
  const d = deps({ ...base, speaker_recovery: { enabled: true, plug_entity: 'switch.yellow_room_piano_plug' } });
  d.args.configService.get = (key) => (key === 'logging.remoteSink'
    ? { enabled: true, url: 'http://victoria-logs:9428/insert/jsonline?_time_field=ts' } : undefined);
  createPianoBridgeSupervisor(d.args);
  const created = d.logs.find((l) => l.event === 'piano-bridge.supervisor.created').data;
  assert.equal(created.readiness, true);
  assert.equal(created.weeklySummary, true);
});

test('no log store configured: readiness still runs, weekly summary is off', () => {
  const d = deps({ ...base, speaker_recovery: { enabled: true, plug_entity: 'switch.yellow_room_piano_plug' } });
  createPianoBridgeSupervisor(d.args);
  const created = d.logs.find((l) => l.event === 'piano-bridge.supervisor.created').data;
  assert.equal(created.readiness, true);
  assert.equal(created.weeklySummary, false);
});

test('a disabled remote sink means no weekly summary (nothing ships, so every week would read quiet)', () => {
  const d = deps({ ...base, speaker_recovery: { enabled: true, plug_entity: 'switch.yellow_room_piano_plug' } });
  d.args.configService.get = (key) => (key === 'logging.remoteSink' ? { enabled: false, url: 'http://victoria-logs:9428/insert/jsonline' } : undefined);
  createPianoBridgeSupervisor(d.args);
  assert.equal(d.logs.find((l) => l.event === 'piano-bridge.supervisor.created').data.weeklySummary, false);
});

test('the log module name is exported, so app.mjs and the log-store queries cannot drift apart', async () => {
  const mod = await import('./bridge-supervisor.mjs');
  assert.equal(mod.PIANO_BRIDGE_SUPERVISOR_LOG_MODULE, 'piano-bridge-supervisor');
});

// ── the DaysideStation Android control API ──

function androidDeps({ contentControl, auth = { 'yellow-room-tablet': { token: TOKEN } }, piano = {} } = {}) {
  const made = { probe: null, speaker: null, restart: null, restarts: 0 };
  const logs = [];
  const log = (level) => (event, data) => logs.push({ level, event, data });
  const args = {
    configService: {
      getHouseholdAppConfig: () => ({
        bridge_supervisor: { enabled: true, device_id: 'yellow-room-tablet' },
        speaker_recovery: { enabled: true },
        ...piano,
      }),
      getHouseholdTimezone: () => 'America/Los_Angeles',
      getDeviceConfig: (id) => (id === 'yellow-room-tablet' ? { content_control: contentControl } : null),
      getHouseholdAuth: (ref) => (ref === 'dayside-android' ? auth : null),
    },
    haGateway: { getState: async () => ({ state: 'on' }), callService: async () => {} },
    logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
    probeFactory: (o) => { made.probe = o; return { readHealth: async () => ({ reachable: false, error: 'down' }) }; },
    speakerActionsFactory: (o) => { made.speaker = o; return { a2dpReconnect: async () => ({ ok: true }), bluetoothCycle: async () => ({ ok: true }), probeEndpoints: async () => ({ present: true }) }; },
    restartFactory: (o) => { made.restart = o; return { restart: async () => { made.restarts += 1; return { ok: true }; } }; },
    scheduler: { every: () => () => {} },
  };
  return { args, made, logs };
}
test('probe, speaker actions and relaunch go to the control API and lifeline with the token header', async () => {
  const d = androidDeps({ contentControl: androidControl });
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor(d.args);
  assert.ok(pianoBridgeSupervisor);
  assert.deepEqual(d.made.probe, { bridgeUrl: 'http://tablet.invalid:8780', headers: { 'X-Dayside-Token': TOKEN } });
  assert.deepEqual(d.made.speaker, { bridgeUrl: 'http://tablet.invalid:8780', headers: { 'X-Dayside-Token': TOKEN } });
  assert.deepEqual(d.made.restart, { lifelineBase: 'http://tablet.invalid:8781', headers: { 'X-Dayside-Token': TOKEN } });
  await pianoBridgeSupervisor.tick();
  await pianoBridgeSupervisor.tick();
  assert.equal(d.made.restarts, 1, 'an unreachable bridge is restarted through the lifeline');
  const created = d.logs.find((l) => l.event === 'piano-bridge.supervisor.created').data;
  assert.equal(created.provider, 'dayside-android');
  assert.equal(created.bridgeUrl, 'http://tablet.invalid:8780');
  assert.ok(!JSON.stringify(d.logs).includes(TOKEN), 'the token is never logged');
});

test('a lifeline_port in content_control is used', () => {
  const d = androidDeps({ contentControl: { ...androidControl, lifeline_port: 9001 } });
  createPianoBridgeSupervisor(d.args);
  assert.equal(d.made.restart.lifelineBase, 'http://tablet.invalid:9001');
});

test('a tablet whose content control is not the Android app: an error, and nothing starts', () => {
  const d = androidDeps({ contentControl: { provider: 'adb', host: 'tablet.invalid', port: 5555 } });
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor(d.args);
  assert.equal(pianoBridgeSupervisor, null);
  assert.equal(d.logs.find((l) => l.event === 'piano-bridge.supervisor.provider-mismatch')?.level, 'error');
  assert.equal(d.logs.find((l) => l.event === 'piano-bridge.supervisor.not-started')?.level, 'error');
});

test('an existing supervisor can use credentials provisioned after startup', async () => {
  let auth;
  const d = androidDeps({ contentControl: androidControl, auth: {} });
  d.args.configService.getHouseholdAuth = () => auth;
  d.args.configService.refreshHouseholdAuth = async () => {
    await Promise.resolve();
    auth = { 'yellow-room-tablet': { controlToken: 'control', recoveryToken: 'recovery' } };
  };
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor(d.args);
  assert.ok(pianoBridgeSupervisor);
  assert.throws(() => ({ ...d.made.probe.headers }), { unauthorized: true });
  await Promise.resolve();
  assert.equal(d.made.probe.headers['X-Dayside-Token'], 'control');
  assert.equal(d.made.restart.headers['X-Dayside-Token'], 'recovery');
});

test('each reachable tick lets the wake-hold sync reconcile', async () => {
  const d = androidDeps({ contentControl: androidControl });
  let reconciles = 0;
  d.args.probeFactory = () => ({ readHealth: async () => ({ reachable: true, ble: 'CONNECTED', outVerified: true, speaker: true }) });
  d.args.wakeHoldSync = { reconcile: async () => { reconciles += 1; return { checked: false }; } };
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor(d.args);
  await pianoBridgeSupervisor.tick();
  await pianoBridgeSupervisor.tick();
  assert.equal(reconciles, 2);
});

// ── link recovery wiring ──

test('link_recovery: the adapter comes from devices.yml and the plug defaults to speaker_recovery', () => {
  const log = logger();
  const seen = {};
  const cs = configService({
    midi_wake: { device_id: 'yellow-room-tablet' },
    bridge_supervisor: { enabled: true },
    speaker_recovery: { enabled: true, plug_entity: 'switch.piano_plug' },
    link_recovery: { enabled: true },
  });
  const getDeviceConfig = cs.getDeviceConfig;
  cs.getDeviceConfig = (id) => (id === 'midi-recorder' ? { manufacturer: 'Jamcorder', host: '10.0.0.9' } : getDeviceConfig(id));
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor({
    configService: cs,
    haGateway: { getState: async () => ({ state: 'on' }), callService: async () => ({ ok: true }) },
    adapterControlFactory: (device) => { seen.device = device; return { describe: () => ({ kind: 'jamcorder', canReset: true }), reset: async () => ({ ok: true }) }; },
    linkActionsFactory: (opts) => { seen.actions = opts; return {}; },
    logger: log, scheduler,
  });
  assert.ok(pianoBridgeSupervisor);
  assert.equal(seen.device.host, '10.0.0.9');
  assert.equal(seen.actions.headers['X-Dayside-Token'], TOKEN);
  const configured = log.logs.find((l) => l.event === 'piano.link.recovery-configured');
  assert.equal(configured.data.plugEntity, 'switch.piano_plug');
  assert.deepEqual(configured.data.adapter, { kind: 'jamcorder', canReset: true });
  assert.equal(log.logs.find((l) => l.event === 'piano-bridge.supervisor.created').data.linkRecovery, true);
});

test('link_recovery: off by default', () => {
  const log = logger();
  createPianoBridgeSupervisor({
    configService: configService({ midi_wake: { device_id: 'yellow-room-tablet' }, bridge_supervisor: { enabled: true } }),
    logger: log, scheduler,
  });
  assert.equal(log.logs.find((l) => l.event === 'piano-bridge.supervisor.created').data.linkRecovery, false);
});

test('the lease client talks to the control API with the token, and the running supervisor is reachable for the API', () => {
  const seen = {};
  const { pianoBridgeSupervisor } = createPianoBridgeSupervisor({
    configService: configService({
      midi_wake: { device_id: 'yellow-room-tablet' },
      bridge_supervisor: { enabled: true },
      speaker_recovery: { enabled: true },
    }),
    leaseFactory: (opts) => { seen.opts = opts; return { take: async () => ({ ok: true }), release: async () => ({ ok: true }), read: async () => ({ supported: true, lease: null }) }; },
    logger: logger(), scheduler,
  });
  assert.equal(seen.opts.headers['X-Dayside-Token'], TOKEN);
  assert.match(seen.opts.bridgeUrl, /^http:\/\/tablet\.invalid:8780$/);
  assert.equal(getPianoBridgeSupervisor(), pianoBridgeSupervisor);
});

test('no ladder, no lease client', () => {
  let made = false;
  createPianoBridgeSupervisor({
    configService: configService({ midi_wake: { device_id: 'yellow-room-tablet' }, bridge_supervisor: { enabled: true } }),
    leaseFactory: () => { made = true; return {}; },
    logger: logger(), scheduler,
  });
  assert.equal(made, false);
});

for (const interval of [undefined, 21000]) {
  test('speaker observations carry the supervisor cadence '+(interval ?? 'default'),()=>{
    const d=androidDeps({contentControl:androidControl,piano:{
      bridge_supervisor:{enabled:true,device_id:'yellow-room-tablet',interval_ms:interval},
    }});
    const readings=[];
    createPianoBridgeSupervisor({...d.args,observeSpeaker:(...args)=>readings.push(args)});
    d.made.probe.observeSpeaker(false);
    assert.deepEqual(readings,[['yellow-room-tablet',false,interval ?? 30000]]);
  });
}
