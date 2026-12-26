/**
 * What a device says about itself, in one shape for every platform (device-report.v1). Only `deviceId` and
 * `build` are required; a small board sends what it has. A field that is not understood is dropped, never guessed
 * at: a number missing here is shown as missing, not as zero.
 *
 * `bootedAt` is the machine and `startedAt` our program on it. `use` says when somebody last touched it and whether it
 * is making sound now, so nobody's screen is restarted under them.
 */
export const DEVICE_REPORT_PROTOCOL = 'device-report.v1';

const FORMS = Object.freeze(['android', 'linux', 'esp32', 'macos', 'container']);
const HEALTH_STATES = Object.freeze(['ok', 'warn', 'failed']);
const ATTACHED_STATES = Object.freeze(['ok', 'absent', 'failed']);
const VITAL_NUMBERS = Object.freeze({
  cpuPercent: [0, 100], memoryPercent: [0, 100], diskPercent: [0, 100], temperatureC: [-50, 150],
  batteryPercent: [0, 100], signalDbm: [-130, 0], stationMs: [0, 600_000], freeMemoryBytes: [0, 2 ** 53],
});
const ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
const DAY_S = 86_400;

const text = (value, max = 120) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
const id = value => (typeof value === 'string' && ID.test(value) ? value : undefined);
const time = value => {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined;
};
const compact = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
const listed = (value, read) => (Array.isArray(value) ? value.slice(0, 64).map(read).filter(Boolean) : undefined);

/** The build a device runs. `id` is what tells two builds apart; the rest is for people. Null without one. */
export function parseBuild(raw) {
  const buildId = text(raw?.id);
  if (!buildId) return null;
  return compact({
    form: FORMS.includes(raw.form) ? raw.form : undefined, target: id(raw.target), id: buildId,
    version: text(raw.version), commit: text(raw.commit, 40), builtAt: time(raw.builtAt),
  });
}

/** Only the vitals that are real readings within their range. */
export function parseVitals(raw) {
  const vitals = {};
  for (const [name, [low, high]] of Object.entries(VITAL_NUMBERS)) {
    const value = raw?.[name];
    if (typeof value === 'number' && value >= low && value <= high) vitals[name] = value;
  }
  for (const name of ['charging', 'throttled']) if (typeof raw?.[name] === 'boolean') vitals[name] = raw[name];
  const link = text(raw?.link, 20);
  if (link) vitals.link = link;
  return vitals;
}

/** @returns {{ ok: true, report: object } | { ok: false, error: string }} */
export function parseDeviceReport(raw) {
  if (raw?.protocol !== DEVICE_REPORT_PROTOCOL) return { ok: false, error: 'unknown_protocol' };
  const deviceId = id(raw.deviceId);
  if (!deviceId) return { ok: false, error: 'device_id' };
  const build = parseBuild(raw.build);
  if (!build) return { ok: false, error: 'build' };
  const every = raw.nextReportWithin;
  const state = states => item => {
    const itemId = id(item?.id);
    return itemId && states.includes(item.state) ? compact({ id: itemId, state: item.state, detail: text(item.detail) }) : null;
  };
  return { ok: true, report: compact({
    protocol: DEVICE_REPORT_PROTOCOL, deviceId, build,
    page: text(raw.page?.build) ? { build: text(raw.page.build) } : undefined,
    bootedAt: time(raw.bootedAt),
    startedAt: time(raw.startedAt),
    use: raw.use && typeof raw.use === 'object' ? compact({ lastInputAt: time(raw.use.lastInputAt), sounding: raw.use.sounding === true }) : undefined,
    nextReportWithin: Number.isFinite(every) && every > 0 ? Math.min(Math.round(every), 7 * DAY_S) : undefined,
    vitals: parseVitals(raw.vitals),
    health: listed(raw.health, state(HEALTH_STATES)),
    attached: listed(raw.attached, state(ATTACHED_STATES)),
    endpoints: listed(raw.endpoints, item => (id(item?.id)
      ? { id: item.id, screen: item.screen === true, player: item.player === true } : null)),
    commands: listed(raw.commands, id),
    // A display this machine feeds. Whether it is connected is left out, not guessed, when it is not known.
    displays: listed(raw.displays, item => (id(item?.id)
      ? compact({ id: item.id, connected: typeof item.connected === 'boolean' ? item.connected : undefined }) : null)),
  }) };
}
