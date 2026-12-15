/**
 * The fleet's members for the phone's Devices tab, Other (FleetStatusService):
 * what each is, how its liveness is read, its drill-down and its log events.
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
 */
import os from 'node:os';
import { BuildMetadataSource } from '#adapters/runtime/BuildMetadataSource.mjs';
import { RelayWatchdogFirmwareGateway } from '#adapters/hardware/firmware/EventBusFirmwareRelayGateways.mjs';
import { createLogStoreQuery, logStoreBaseFromSinkUrl } from '#adapters/logging/logStoreQuery.mjs';
import { createBoardHealthPageReader } from '#adapters/hardware/boardHealthPage.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import {
  FleetStatusService, createFirmwareLastSeen, firmwareRead, wakeRead, duration, intervalMs,
} from '#apps/devices/services/FleetStatusService.mjs';

const GB = 1024 ** 3;
const gb = (n) => `${(n / GB).toFixed(1)} GB`;
const title = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function readHousehold(dataService, address) {
  try { return dataService?.household?.read(address) ?? null; } catch { return null; }
}

/** Builds the FleetStatusService with every member. */
export function createFleetStatus({ eventBus, playbackHubContainer, haGateway, dataService, configService, checkoutDirectory, logger }) {
  const sink = configService?.get?.('logging.remoteSink');
  const logBase = sink?.enabled ? logStoreBaseFromSinkUrl(sink.url) : null;
  const queryLogs = logBase ? createLogStoreQuery({ baseUrl: logBase, limit: 200 }) : null;

  const firmwareSources = ['kitchen-relay', 'food-scale-relay', 'barcode-relay', 'omr-relay', 'obd-relay', 'fitness'];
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

  const members = [
    { id: 'server', name: 'Home server', kind: 'server',
      read: (now) => ({ state: 'online', lastSeenAt: now, detail: `Machine up ${duration(os.uptime() * 1000)}` }),
      info: () => {
        const [l1, l5, l15] = os.loadavg();
        return [
          { label: 'Machine up', value: duration(os.uptime() * 1000) },
          { label: 'Load', value: `${l1.toFixed(2)} · ${l5.toFixed(2)} · ${l15.toFixed(2)} (1, 5, 15 min) on ${os.cpus().length} processors` },
          { label: 'Memory', value: `${gb(os.totalmem() - os.freemem())} used of ${gb(os.totalmem())}` },
          { label: 'System', value: `${os.type()} ${os.release()} (${os.arch()})` },
        ];
      } },
    { id: 'app', name: 'Dayside Station app', kind: 'app',
      read: (now) => {
        const { commit } = build.summary();
        return { state: 'online', lastSeenAt: now,
          detail: `Up ${duration(process.uptime() * 1000)}${commit ? ` · ${commit.slice(0, 10)}` : ''}` };
      },
      info: () => {
        const { builtAt, commit } = build.summary();
        return [
          { label: 'Commit', value: commit || 'Not known' },
          { label: 'Built', value: builtAt || 'Not known' },
          { label: 'Started', value: `${new Date(startedAt).toLocaleString('en-US')} (up ${duration(process.uptime() * 1000)})` },
          { label: 'Node', value: process.version },
          { label: 'Memory', value: `${gb(process.memoryUsage().rss)} in use` },
        ];
      },
      // Its warnings and errors; a search looks through everything it logged.
      logs: ({ searching }) => (searching ? '"context.source":backend' : '"context.source":backend AND (level:warn OR level:error)') },
    { id: 'playback-hub', name: 'Playback hub', kind: 'hub', opens: 'speakers',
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
    { id: 'kitchen-relay', name: 'Kitchen relay', kind: 'relay',
      read: firmwareRead({ lastSeen, sources: ['kitchen-relay', 'food-scale-relay', 'barcode-relay'], freshMs: 300_000 }),
      info: firmwareInfo(['kitchen-relay', 'food-scale-relay', 'barcode-relay']),
      logs: '"kitchen-relay" OR "barcode-relay" OR "food-scale"' },
    // Holds its socket with ping and pong and sends frames only when used: the open socket is its liveness.
    { id: 'omr-relay', name: 'Answer-sheet reader', kind: 'relay',
      read: firmwareRead({ lastSeen, sources: ['omr-relay'] }),
      info: firmwareInfo(['omr-relay']),
      logs: '"omr-relay" OR "study-omr" OR "omr"' },
    { id: 'obd-relay', name: 'Car OBD relay', kind: 'relay', keepalive: false,
      read: firmwareRead({ lastSeen, sources: ['obd-relay'], keepalive: false }),
      info: firmwareInfo(['obd-relay']),
      logs: '"obd-relay" OR "obd"' },
    { id: 'fitness', name: 'Garage sensor bridge', kind: 'bridge', keepalive: false,
      read: firmwareRead({ lastSeen, sources: ['fitness'], keepalive: false }),
      info: firmwareInfo(['fitness']),
      logs: '"context.source":satellite' },
  ];

  // Readers whose board reports to Home Assistant (an ESPHome status entity).
  const fleetConfig = readHousehold(dataService, 'hardware/fleet') || {};
  for (const r of Array.isArray(fleetConfig.readers) ? fleetConfig.readers : []) {
    if (!r?.id || !r?.ha_status) continue;
    members.push({ id: r.id, name: r.name || r.id, kind: r.kind || 'reader',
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
    members.push({ id: b.id, name: b.name || b.id, kind: b.kind || 'relay',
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
    members.push({ id: panelId, name: `${title(place)} e-ink panel`, kind: 'display',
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

  logger?.info?.('fleet.members', { count: members.length, logStore: Boolean(queryLogs) });
  return new FleetStatusService({ members, queryLogs, scheduler: new NodeApplicationScheduler() });
}
