/**
 * What a device says about itself, in one shape for every platform (device-report.v1). Only `deviceId` and
 * `build` are required; a small board sends what it has. A field that is not understood is dropped, never guessed
 * at: a number missing here is shown as missing, not as zero.
 *
 * `bootedAt` is the machine and `startedAt` our program on it. `use` says when somebody last touched it and whether it
 * is making sound now, so nobody's screen is restarted under them.
 *
 * A report can also carry `manifest`, the hardware the device can see. It is not in the answer here, because it holds
 * addresses: whoever keeps it reads it with `parseManifest`.
 */
import { basisOf, hardwareKey } from './hardwareKey.mjs';

export const DEVICE_REPORT_PROTOCOL = 'device-report.v1';

const FORMS = Object.freeze(['android', 'linux', 'esp32', 'macos', 'container']);
const HEALTH_STATES = Object.freeze(['ok', 'warn', 'failed']);
// `trying` runs the new build, and goes back unless the page and the station are reached.
const UPDATE_STATES = Object.freeze(['installing', 'trying', 'running', 'refused']);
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
  const hardware = raw.hardware === undefined ? undefined : parseHardware(raw.hardware);
  if (hardware === null) return { ok: false, error: 'hardware' };
  const every = raw.nextReportWithin;
  const state = states => item => {
    const itemId = id(item?.id);
    return itemId && states.includes(item.state) ? compact({ id: itemId, state: item.state, detail: text(item.detail) }) : null;
  };
  return { ok: true, report: compact({
    protocol: DEVICE_REPORT_PROTOCOL, deviceId, build, hardware,
    page: text(raw.page?.build) ? { build: text(raw.page.build) } : undefined,
    bootedAt: time(raw.bootedAt),
    startedAt: time(raw.startedAt),
    use: raw.use && typeof raw.use === 'object' ? compact({ lastInputAt: time(raw.use.lastInputAt), sounding: raw.use.sounding === true }) : undefined,
    nextReportWithin: Number.isFinite(every) && every > 0 ? Math.min(Math.round(every), 7 * DAY_S) : undefined,
    // How its last update went. Its program is replaced in the middle, so this is the answer to the command.
    update: id(raw.update?.release) && UPDATE_STATES.includes(raw.update.state)
      ? compact({ release: raw.update.release, state: raw.update.state, error: text(raw.update.error, 600), at: Number.isSafeInteger(raw.update.at) ? raw.update.at : undefined }) : undefined,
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

// This projection also runs in the terminal. Never forward raw driver records,
// arbitrary nested values, biometric samples or selectors from the build.
export const hardwareId = value => typeof value === 'string' && /^[a-z0-9_.:-]{1,100}$/i.test(value);
export const hardwareRevision = value => hardwareId(value) && /^[-a-z0-9_:]+\.\d{1,15}$/i.test(value);
// The basis comes from the key, so a station that leaves it out, or says something else, changes nothing.
const identity = row => (hardwareKey(row.key)
  ? { key: row.key, ...(row.keyShared === true && { keyShared: true }), keyBasis: basisOf(row.key) } : {});
const count = value => Number.isSafeInteger(value) && value >= 0;
const title = value => typeof value === 'string' && value.length <= 160 && !/[\x00-\x1f]/.test(value) ? value : null;
const signal = value => Number.isFinite(value) && value >= -130 && value < 0 ? value : null;
const uniqueRows = (rows, max) => Array.isArray(rows) && rows.length <= max
  && rows.every(row => hardwareId(row?.id)) && new Set(rows.map(row => row.id)).size === rows.length;

// What a person needs to know about one piece of equipment. `ok` also covers nothing to report.
export const HARDWARE_CONDITIONS = ['ok', 'missing', 'unidentified', 'fault', 'unknown'];

export function parseHardware(raw) {
  if (raw?.schema !== 'hardware.v1' || !hardwareRevision(raw.revision) || !count(raw.ageMs)) return null;
  const { roles, slots, topology = [], history = [], events = [] } = raw;
  if (!uniqueRows(roles, 64) || !uniqueRows(slots, 128) || !uniqueRows(topology, 512)) return null;
  if (!roles.every(r => title(r.kind) && count(r.expected) && count(r.usable) && r.usable <= r.expected
    && ['ready', 'degraded', 'unavailable', 'unknown'].includes(r.state))) return null;
  const roleIds = new Set(roles.map(r => r.id));
  if (!slots.every(s => roleIds.has(s.role) && title(s.presence) && title(s.binding) && title(s.function)
    && Array.isArray(s.actions ?? []) && (s.actions ?? []).every(a => ['check', 'recover'].includes(a)))) return null;
  if (!topology.every(t => title(t.kind) && (t.parent == null || hardwareId(t.parent)))) return null;
  const slotIds = new Set(slots.map(s => s.id));
  const timed = row => slotIds.has(row?.slot) && time(row.at);
  if (!Array.isArray(history) || history.length > 8192 || !history.every(h => timed(h)
    && [h.packets, h.gaps, h.maxGapMs, h.invalid, h.frozen, h.accepted].every(v => v == null || count(v)))
    || !Array.isArray(events) || events.length > 256 || !events.every(timed)) return null;
  return {
    schema: raw.schema, revision: raw.revision, ageMs: raw.ageMs,
    roles: roles.map(({ id, kind, label, expected, usable, state }) => ({ id, kind, label: title(label), expected, usable, state })),
    slots: slots.map(s => ({
      id: s.id, ...identity(s), role: s.role, label: title(s.label), location: title(s.location), model: title(s.model),
      presence: s.presence, binding: s.binding, function: s.function, reason: title(s.reason),
      ...(s.power === 'shared_power' && { power: s.power }),
      ...(time(s.nextRetryAt) && { nextRetryAt: time(s.nextRetryAt) }),
      lastGoodAt: time(s.lastGoodAt) ?? null, lastChangedAt: time(s.lastChangedAt) ?? null,
      actions: [...new Set(s.actions ?? [])], rssiDbm: signal(s.rssiDbm),
      lastPacketAgeMs: count(s.lastPacketAgeMs) ? s.lastPacketAgeMs : null,
      ...(title(s.lastLocation) && { lastLocation: s.lastLocation }),
      ...(hardwareId(s.portId) && { portId: s.portId }), ...(hardwareId(s.lastPortId) && { lastPortId: s.lastPortId }),
      ...(HARDWARE_CONDITIONS.includes(s.condition) && { condition: s.condition }),
    })),
    topology: topology.map(t => ({ id: t.id, ...identity(t), parent: t.parent ?? null, label: title(t.label),
      kind: t.kind, state: title(t.state), location: title(t.location),
      ...(count(t.port) && { port: t.port }), ...(count(t.ports) && { ports: t.ports }),
      ...(title(t.driver) && { driver: t.driver }), ...(hardwareId(t.sameHubAs) && { sameHubAs: t.sameHubAs }),
      ...(t.condition === 'unidentified' && { condition: t.condition }) })),
    history: history.map(h => ({ slot: h.slot, at: time(h.at), packets: h.packets ?? null, gaps: h.gaps ?? null,
      invalid: h.invalid ?? null, frozen: h.frozen ?? null, accepted: h.accepted ?? null,
      maxGapMs: h.maxGapMs ?? null, rssiDbm: signal(h.rssiDbm) })),
    events: events.map(e => ({ slot: e.slot, at: time(e.at), reason: title(e.reason), outcome: title(e.outcome) })),
  };
}
