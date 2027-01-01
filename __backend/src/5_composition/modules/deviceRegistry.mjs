/**
 * The device registry's sources (DeviceRegistryService): what each is, how it is
 * heard, which device it speaks for, its drill-down and its log events.
 *
 *   Home server       the machine (host uptime, load, memory): the kernel's own
 *                     clock, so a container restart does not reset it
 *   Dayside Station app      the software on it: process uptime, the baked build
 *   Playback hub      up while its status poll succeeds; counts paired speakers
 *                     (a lane with none is left out); its page opens Speakers
 *   Kitchen relay, answer-sheet reader, car OBD relay, garage sensor bridge
 *                     firmware frames on the event bus, or an open socket
 *   Readers that report through Home Assistant
 *                     household `hardware/fleet.yml` `readers:` (an entity id is
 *                     household data, never code)
 *   Boards with an HTTP health page (the office IR blaster), polled
 *                     household `hardware/fleet.yml` `polled:` (an address is
 *                     household data, never code)
 *   E-ink panels      every panel in `hardware/eink/telemetry`, with its wake
 *                     interval from `screens/<id>.yml` refresh.interval
 *   Step mat          its frames, under its id in `hardware/pressure-mats/config.yml`
 *
 * and, for the admin Devices page only (the phone lists screens and speakers itself):
 *   Screens           the page's own device-state heartbeats
 *   Android devices   the app's status, asked for at most once a minute
 *   Linux terminals   their own reports (DeviceReportService)
 *   Phones            their inbox, present while the app is asking it for commands
 *   Speakers          their lane on the playback hub
 */
import os from 'node:os';
import { bytes, optional, serverMetrics } from '#system/runtime/serverMetrics.mjs';
import { processUptime } from '#system/runtime/processMetrics.mjs';
import { BuildMetadataSource } from '#adapters/runtime/BuildMetadataSource.mjs';
import { RelayWatchdogFirmwareGateway } from '#adapters/hardware/firmware/EventBusFirmwareRelayGateways.mjs';
import { createLogStoreQuery, logStoreBaseFromSinkUrl } from '#adapters/logging/logStoreQuery.mjs';
import { createBoardHealthPageReader } from '#adapters/hardware/boardHealthPage.mjs';
import { activityTitle } from '../../../../shared/contracts/device-activity/title.mjs';
import { pictureOf } from '../../../../shared/contracts/device-activity/registry.mjs';
import { controlsOf } from '../../../../shared/contracts/device-activity/contexts.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { stationLogs } from '#apps/devices/services/stationLogs.mjs';
import { DeviceRegistryService } from '#apps/devices/services/DeviceRegistryService.mjs';
import { createFirmwareLastSeen, firmwareRead, wakeRead, duration, intervalMs } from '#apps/devices/services/deviceReaders.mjs';
import { YamlDeviceHeardStore } from '#adapters/persistence/yaml/YamlDeviceHeardStore.mjs';

const GB = 1024 ** 3;
const gb = (n) => `${(n / GB).toFixed(1)} GB`;
const title = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function readHousehold(dataService, address) {
  try { return dataService?.household?.read(address) ?? null; } catch { return null; }
}

const ANDROID_ASK_MS = 60_000;
/** A lane's own word for its speaker; an absent one is switched off or out of range, which is not a fault. */
const LANE_STATE = { playing: 'online', idle: 'online', absent: 'quiet' };

/** An Android app's status as a reading, asked for at most once a minute whether or not it answers. */
function androidRead(deviceId, readAndroidStatus) {
  let asked = 0;
  let answer = null;
  return (now) => {
    if (answer && now - asked < ANDROID_ASK_MS) return answer;
    asked = now;
    answer = (async () => {
      let summary;
      try { ({ summary } = await readAndroidStatus(deviceId)); } catch { return { state: 'offline', detail: 'The app did not answer' }; }
      const used = (free, total) => (free >= 0 && total > 0 ? Math.round((1 - free / total) * 100) : undefined);
      return { state: 'online', lastSeenAt: now,
        ...(summary.appVersion ? { build: { form: 'android', target: deviceId, id: summary.appVersion, version: summary.appVersion } } : {}),
        vitals: { batteryPercent: summary.batteryLevel, charging: summary.plugged,
          memoryPercent: used(summary.ramFree, summary.ramTotal), diskPercent: used(summary.storageFree, summary.storageTotal) } };
    })();
    return answer;
  };
}

/** A terminal's last report as a reading. */
function reportRead(deviceId, readReport, readDisplays) {
  return () => {
    const heard = readReport(deviceId);
    if (!heard) return { state: 'unknown' };
    const { build, bootedAt, startedAt, vitals, health = [], attached = [], update } = heard.report;
    const wrong = health.filter(({ state }) => state !== 'ok').map(({ id, detail }) => (detail ? `${id}: ${detail}` : id));
    return { state: heard.online ? 'online' : 'offline', lastSeenAt: heard.at, build, bootedAt, startedAt, vitals, health, attached, update,
      ...(readDisplays(deviceId).length && { displays: readDisplays(deviceId) }),
      detail: heard.online ? wrong.join(' · ') : 'Stopped reporting' };
  };
}

/** The operator's list shows what a household screen shows; what is personal stays out of it. */
const OPERATOR = { fullQueue: true, canView: (_entry, definition) => definition.privacy === 'household', canViewItem: () => true };

/**
 * What is on a device, from the same record every other viewer reads (device-snapshot.md), or null when nothing is.
 * `showing` is anything that is not playback: a document, a game, a picture.
 */
export function nowOn(activityService, deviceId) {
  const [entry] = activityService?.summary(deviceId, OPERATOR).activities ?? [];
  // A screen's own page, a menu or the screensaver is what it shows when nothing is on.
  if (!entry || ['scene.display', 'navigation.browse'].includes(entry.schema)
    || (entry.schema === 'app.running' && ['screen', 'screensaver'].includes(entry.payload.appId))) return null;
  const { payload, progress } = entry;
  const playback = entry.schema === 'media.playback';
  if (playback && !['playing', 'paused', 'buffering'].includes(payload.state)) return null;
  return { state: !playback ? 'showing' : payload.state === 'paused' ? 'paused' : 'playing',
    title: activityTitle(entry) || null, image: pictureOf(entry), progress: progress?.[0] ?? null };
}

/**
 * The household members a screen's own report names, for a server-side reader that has already checked who asks: the
 * HTTP readers of a snapshot are given no people. Guests are left out.
 */
export function peopleOn(activityService, deviceId) {
  const people = (activityService?.current(deviceId).activities ?? [])
    .flatMap(entry => (entry.audience ?? entry.payload?.audience)?.people ?? []).filter(person => person.id && !person.guest);
  return [...new Map(people.map(({ id, name }) => [id, { id, name: name ?? null }])).values()];
}

/**
 * What a person would lose if the screen went away now: `nowOn`, without an app that is merely open (a kiosk always
 * has one) and without what has ended.
 */
export function heldOn(activityService, deviceId) {
  const [entry] = activityService?.summary(deviceId, OPERATOR).activities ?? [];
  const lifecycle = entry?.contexts?.find(({ schema }) => schema === 'lifecycle')?.payload.state;
  return entry?.schema === 'app.running' || ['ended', 'failed'].includes(lifecycle) ? null : nowOn(activityService, deviceId);
}

/** What the app that is on offers to have done to it (its `controls`): only its name and those. Null for nothing on. */
export function controlsOn(activityService, deviceId) {
  const { activities = [] } = activityService?.page(deviceId, { ...OPERATOR, canControl: () => true }, 'detail') ?? {};
  const entry = activities.find(({ primary }) => primary);
  return entry ? { activityId: entry.id, on: entry.label ?? null, controls: controlsOf(entry) } : null;
}

/**
 * Builds the registry with every source. `readAndroidStatus(deviceId)`, `readScreen(deviceId)` (the last
 * device-state heartbeat, or null), `readNow(deviceId)` (`nowOn`), `isPhonePresent(deviceId)` and `readLock(deviceId)` (the lock watch),
 * `readReport(deviceId)` (a terminal's last report) and `readCommands(deviceId)` are asked when the registry is read, so they may be set up later than this.
 */
export function createDeviceRegistry({ eventBus, playbackHubContainer, haGateway, dataService, configService, checkoutDirectory, logger,
  readAndroidStatus = null, readScreen = () => null, readNow = () => null, isPhonePresent = null, readLock, readReport = null, readDisplays = () => [], readScreens = () => [], readCommands }) {
  const sink = configService?.get?.('logging.remoteSink');
  const logBase = sink?.enabled ? logStoreBaseFromSinkUrl(sink.url) : null;
  const queryLogs = logBase ? createLogStoreQuery({ baseUrl: logBase, limit: 200 }) : null;

  const firmwareSources = ['kitchen-relay', 'food-scale-relay', 'barcode-relay', 'omr-relay', 'obd-relay', 'fitness', 'pressure-mat-relay'];
  // Only which client is which source, and when it goes: not the whole bus.
  const clientLinks = eventBus ? {
    onClientMessage: (listener) => eventBus.onClientMessage?.(listener),
    onClientDisconnection: (listener) => eventBus.onClientDisconnection?.(listener),
  } : null;
  const lastSeen = createFirmwareLastSeen({ gateway: new RelayWatchdogFirmwareGateway({ eventBus }), clientLinks, sources: firmwareSources });
  const build = new BuildMetadataSource({ checkoutDirectory });
  const startedAt = Date.now();

  const firmwareInfo = (sources) => () => {
    const rows = [];
    for (const s of sources) {
      const e = lastSeen.get(s);
      const open = lastSeen.connected(s);
      if (!e && !open) continue;
      rows.push({ label: s, value: [open ? 'Socket open' : 'No socket',
        e ? `last frame ${new Date(e.lastSeenAt).toLocaleString('en-US')}` : '',
        Number.isFinite(e?.uptimeS) ? `board up ${duration(e.uptimeS * 1000)}` : '',
        Number.isFinite(e?.bootCount) ? `boot ${e.bootCount}` : ''].filter(Boolean).join(' · ') });
    }
    return rows.length ? rows : [{ label: 'Heard from', value: 'Nothing since the server started' }];
  };

  const sources = [
    { id: 'server', name: 'Home server', kind: 'server',
      read: (now) => {
        const uptime = optional(() => os.uptime() * 1000);
        return { state: 'online', lastSeenAt: now, bootedAt: uptime == null ? null : now - uptime,
          detail: 'Machine up ' + (uptime == null ? 'Unavailable' : duration(uptime)) };
      },
      info: async (now, reading) => {
        const cpus = optional(() => os.cpus());
        const load = optional(() => os.loadavg().map(n => n.toFixed(2)).join(' · '));
        const total = optional(() => os.totalmem());
        const free = optional(() => os.freemem());
        const { commit } = build.summary({ bakedOnly: true });
        const metrics = await serverMetrics();
        const row = (key, label, value) => ({ key, label, value: value || 'Unavailable' });
        const labels = {
          runtime: 'Runtime', mode: 'Environment', disk: 'Visible root filesystem', ipv4: 'Visible IPv4',
          traffic: 'Visible network totals', gpu: 'GPU', gpuBusy: 'GPU usage',
          current: 'Container RAM', limit: 'Container RAM limit', quota: 'Container CPU quota',
        };
        return [
          row('machineUp', 'Machine up', reading.bootedAt && duration(now - Date.parse(reading.bootedAt))),
          row('load', 'Load', load && load + ' (1, 5, 15 min)' + (cpus?.length ? ' on ' + cpus.length + ' processors' : '')),
          row('memory', 'Memory', total > 0 && free >= 0 && free <= total && `${gb(total - free)} used of ${gb(total)}`),
          row('system', 'System', optional(() => `${os.type()} ${os.release()} (${os.arch()})`)),
          row('cpu', 'CPU', cpus?.length && `${cpus[0].model} · ${cpus.length} processors`),
          row('appUp', 'App uptime', duration(processUptime() * 1000)),
          row('rss', 'App memory (RSS)', optional(() => bytes(process.memoryUsage().rss))),
          row('node', 'Node', process.version),
          row('build', 'Build', commit?.slice(0, 10)),
          ...Object.entries(metrics).map(([key, value]) => row(key, labels[key], value)),
        ];
      } },
    { id: 'app', name: 'Dayside Station app', kind: 'app', device: 'server', ours: true,
      read: (now) => {
        const { commit, builtAt } = build.summary();
        return { state: 'online', lastSeenAt: now, bootedAt: startedAt,
          ...(commit ? { build: { form: 'container', target: 'server', id: commit.slice(0, 10), commit, builtAt } } : {}),
          detail: `Up ${duration(processUptime() * 1000)}${commit ? ` · ${commit.slice(0, 10)}` : ''}` };
      },
      info: () => {
        const { builtAt, commit } = build.summary();
        return [
          { label: 'Commit', value: commit || 'Not known' },
          { label: 'Built', value: builtAt || 'Not known' },
          { label: 'Started', value: `${new Date(startedAt).toLocaleString('en-US')} (up ${duration(processUptime() * 1000)})` },
          { label: 'Node', value: process.version },
          { label: 'Memory', value: `${gb(process.memoryUsage().rss)} in use` },
        ];
      },
      // Its warnings and errors; a search looks through everything it logged.
      logs: ({ searching }) => (searching ? '"context.source":backend' : '"context.source":backend AND (level:warn OR level:error)') },
    { id: 'playback-hub', name: 'Playback hub', kind: 'hub', opens: 'speakers', ours: true,
      read: (now) => {
        if (!playbackHubContainer) return { state: 'unknown', detail: 'Not set up' };
        const last = playbackHubContainer.broadcaster.getLastSnapshot();
        if (!last) return { state: 'unknown' };
        const at = new Date(last.fetchedAt).getTime();
        const slots = Array.isArray(last.devices) ? last.devices : [];
        const paired = slots.filter((s) => s.status_code !== 'unpaired').length;
        return { state: now - at <= 30_000 ? 'online' : 'offline', lastSeenAt: at,
          detail: `${paired} speaker${paired === 1 ? '' : 's'}` };
      },
      info: () => {
        // A lane with no speaker paired is not part of the household's setup: left out.
        const slots = (playbackHubContainer?.broadcaster.getLastSnapshot()?.devices || [])
          .filter((s) => s.status_code !== 'unpaired');
        return slots.map((s) => ({ label: `${title(s.color)} lane`,
          value: [s.status, s.status_detail].filter(Boolean).join(': ') || s.status_code || 'Not known' }));
      },
      logs: '"context.source":"playback-hub"' },
    // Heartbeats at 0.5 Hz while the scale is on, and a 60 s hello once flashed: 5 min is down.
    { id: 'kitchen-relay', name: 'Kitchen relay', kind: 'relay', ours: true,
      read: firmwareRead({ lastSeen, sources: ['kitchen-relay', 'food-scale-relay', 'barcode-relay'], freshMs: 300_000 }),
      info: firmwareInfo(['kitchen-relay', 'food-scale-relay', 'barcode-relay']),
      logs: '"kitchen-relay" OR "barcode-relay" OR "food-scale"' },
    // Holds its socket with ping and pong and sends frames only when used: the open socket is its liveness.
    { id: 'omr-relay', name: 'Answer-sheet reader', kind: 'relay', ours: true,
      read: firmwareRead({ lastSeen, sources: ['omr-relay'] }),
      info: firmwareInfo(['omr-relay']),
      logs: '"omr-relay" OR "study-omr" OR "omr"' },
    { id: 'obd-relay', name: 'Car OBD relay', kind: 'relay', keepalive: false, ours: true, sleeps: true,
      read: firmwareRead({ lastSeen, sources: ['obd-relay'], keepalive: false }),
      info: firmwareInfo(['obd-relay']),
      logs: '"obd-relay" OR "obd"' },
    // The bridge is one service of the garage terminal, not a device of its own.
    { id: 'fitness', name: 'Garage sensor bridge', kind: 'bridge', keepalive: false, device: 'garage-tv', ours: true,
      read: firmwareRead({ lastSeen, sources: ['fitness'], keepalive: false }),
      info: firmwareInfo(['fitness']),
      logs: '"context.source":satellite' },
  ];

  // Readers whose board reports to Home Assistant (an ESPHome status entity).
  const fleetConfig = readHousehold(dataService, 'hardware/fleet') || {};
  for (const r of Array.isArray(fleetConfig.readers) ? fleetConfig.readers : []) {
    if (!r?.id || !r?.ha_status) continue;
    sources.push({ id: r.id, name: r.name || r.id, kind: r.kind || 'reader', ours: true,
      read: async () => {
        if (!haGateway?.getState) return { state: 'unknown', detail: 'Home Assistant is not set up' };
        const s = await haGateway.getState(r.ha_status);
        if (!s) return { state: 'unknown', detail: 'Home Assistant did not answer' };
        const on = s.state === 'on';
        return { state: on ? 'online' : 'offline', lastSeenAt: Date.parse(s.lastChanged) || null,
          detail: on ? 'Connected to Home Assistant' : `Home Assistant says ${s.state}` };
      },
      info: async () => {
        const s = haGateway?.getState ? await haGateway.getState(r.ha_status) : null;
        return [
          { label: 'Status', value: s ? `${s.state} since ${new Date(s.lastChanged).toLocaleString('en-US')}` : 'Not known' },
          { label: 'Reports through', value: 'Home Assistant' },
          ...(r.trigger_location ? [{ label: 'Trigger location', value: r.trigger_location }] : []),
        ];
      },
      logs: r.trigger_location ? `"data.location":"${String(r.trigger_location).replace(/"/g, '')}"` : null });
  }

  // Boards that never connect to the server but answer a health page: asked when the pane is read.
  const readBoardHealthPage = createBoardHealthPageReader({ timeoutMs: 2500 });
  for (const b of Array.isArray(fleetConfig.polled) ? fleetConfig.polled : []) {
    if (!b?.id || !/^https?:\/\//.test(b?.health || '')) continue;
    let last = null; // { at, body }: the last answer, kept for "last heard"
    const ask = async () => {
      const body = await readBoardHealthPage(b.health);
      last = { at: Date.now(), body };
      return body;
    };
    sources.push({ id: b.id, name: b.name || b.id, kind: b.kind || 'relay', ours: true,
      read: async (now) => {
        try {
          const body = await ask();
          const up = Number.isFinite(body.uptime_ms) ? `Board up ${duration(body.uptime_ms)}` : '';
          return { state: 'online', lastSeenAt: now, detail: up };
        } catch {
          return last ? { state: 'offline', lastSeenAt: last.at, detail: '' } : { state: 'offline', detail: 'Did not answer' };
        }
      },
      info: async () => {
        let body = null;
        try { body = await ask(); } catch { body = null; }
        if (!body) return [{ label: 'Health page', value: last ? `No answer; last answered ${new Date(last.at).toLocaleString('en-US')}` : 'No answer' }];
        const rows = [];
        if (Number.isFinite(body.uptime_ms)) rows.push({ label: 'Board up', value: duration(body.uptime_ms) });
        if (Number.isFinite(body.sends)) rows.push({ label: 'Sent since boot', value: `${body.sends}${body.last_code ? ` (last: ${body.last_code})` : ''}` });
        if (Array.isArray(body.codes)) rows.push({ label: 'Codes', value: body.codes.join(', ') });
        if (b.via) rows.push({ label: 'Called by', value: b.via });
        rows.push({ label: 'Liveness', value: 'Asked over HTTP each time this list is read; the board does not report in' });
        return rows;
      },
      logs: null });
  }

  // E-ink panels: each check-in leaves telemetry; it wakes on its refresh interval.
  const telemetry = () => readHousehold(dataService, 'hardware/eink/telemetry') || {};
  for (const panelId of Object.keys(telemetry())) {
    const screen = readHousehold(dataService, `screens/${panelId}`) || {};
    const every = intervalMs(screen?.refresh?.interval);
    const place = panelId.replace(/-?eink$/, '');
    sources.push({ id: panelId, name: `${title(place)} e-ink panel`, kind: 'display', ours: true, sleeps: true,
      read: (now) => {
        const t = telemetry()[panelId] || {};
        const battery = Number.isFinite(t.batteryPercent) ? `Battery ${t.batteryPercent}%` : '';
        const cadence = every ? `wakes every ${duration(every)}` : '';
        return wakeRead({ lastAt: t.at, intervalMs: every, now, detail: [battery, cadence].filter(Boolean).join(' · ') });
      },
      info: () => {
        const t = telemetry()[panelId] || {};
        return [
          { label: 'Panel', value: screen?.hardware?.device || 'Not known' },
          { label: 'Last check-in', value: t.at ? new Date(t.at).toLocaleString('en-US') : 'Never' },
          { label: 'Wakes', value: every ? `every ${duration(every)}` : 'Not set' },
          { label: 'Battery', value: Number.isFinite(t.batteryPercent) ? `${t.batteryPercent}% (${t.bat} mV)${t.low ? ', low' : ''}` : 'Not reported' },
          { label: 'Wi-Fi signal', value: Number.isFinite(t.rssi) ? `${t.rssi} dBm` : 'Not reported' },
          { label: 'Last wake', value: t.wake || 'Not reported' },
        ];
      },
      logs: `"${panelId}"` });
  }

  // The step mat: every mat sends under one source name, so only a household's single mat can be told apart.
  const mats = Object.entries(readHousehold(dataService, 'hardware/pressure-mats/config')?.pressure_mats ?? {});
  if (mats.length === 1) {
    const [[matId, mat]] = mats;
    sources.push({ id: matId, name: mat?.name || 'Step mat', kind: 'relay', ours: true, listed: false,
      read: firmwareRead({ lastSeen, sources: ['pressure-mat-relay'], freshMs: 300_000 }),
      info: firmwareInfo(['pressure-mat-relay']), logs: '"pressure-mat-relay"' });
  }

  // Screens and speakers: the household's own list says which there are.
  const readDevices = () => readHousehold(dataService, 'hardware/devices')?.devices ?? {};
  for (const [id, device] of Object.entries(readDevices())) {
    if (device?.type === 'speaker') {
      const color = id.replace(/^speaker-/, '');
      sources.push({ id, name: device.name || id, kind: 'speaker', listed: false, via: 'playback-hub', sleeps: true, keepalive: false,
        read: () => {
          const last = playbackHubContainer?.broadcaster.getLastSnapshot();
          const lane = (last?.devices || []).find((l) => l.color === color);
          const state = LANE_STATE[lane?.status_code];
          if (!state) return { state: 'unknown' };
          return { state, lastSeenAt: state === 'online' ? last.fetchedAt : null, detail: lane.status || '', now: readNow(id) };
        } });
      continue;
    }
    if (device?.content_control?.provider === 'phone-inbox' && isPhonePresent) {
      sources.push({ id: `${id}:app`, device: id, name: device.name || id, kind: device.type, listed: false, ours: true, sleeps: true,
        read: (now) => (isPhonePresent(id) ? { state: 'online', lastSeenAt: now } : { state: 'unknown' }) });
    }
    if (device?.content_control?.provider === 'dayside-android' && readAndroidStatus) {
      sources.push({ id: `${id}:app`, device: id, name: device.name || id, kind: device.type, listed: false, ours: true,
        read: androidRead(id, readAndroidStatus) });
    }
    // Any other screen may be a terminal, and is ours once it has said so.
    if (readReport && !['phone-inbox', 'dayside-android'].includes(device?.content_control?.provider)
        && (device?.screen_path || device?.content_control || device?.fleet)) {
      sources.push({ id: `${id}:terminal`, device: id, name: device.name || id, kind: device.type, listed: false,
        get ours() { return readReport(id) !== null; }, read: reportRead(id, readReport, readDisplays) });
    }
    if (device?.screen_path || device?.content_control || device?.fleet) {
      sources.push({ id: `${id}:screen`, device: id, name: device.name || id, kind: device.type, listed: false, keepalive: false,
        ...stationLogs(id),
        read: () => {
          const last = readScreen(id);
          return last ? { state: last.online ? 'online' : 'quiet', lastSeenAt: last.lastSeenAt, now: last.online ? readNow(id) : null } : { state: 'unknown' };
        } });
    }
  }

  // A further screen of a device has a terminal of its own, which speaks for that device.
  for (const [page, { pageOf, label }] of Object.entries(configService?.getScreenPages?.() ?? {})) {
    const its = { device: pageOf.device, name: label, listed: false };
    if (readReport) sources.push({ id: `${page}:terminal`, ...its, get ours() { return readReport(page) !== null; }, read: reportRead(page, readReport, () => []) });
  }

  logger?.info?.('devices.registry.sources', { count: sources.length, logStore: Boolean(queryLogs) });
  return new DeviceRegistryService({ sources, queryLogs, logger, scheduler: new NodeApplicationScheduler(), readDevices, readLock, readCommands, readScreens,
    readBuilds: () => readHousehold(dataService, 'hardware/device-builds')?.targets,
    store: new YamlDeviceHeardStore({ dataService }) });
}
