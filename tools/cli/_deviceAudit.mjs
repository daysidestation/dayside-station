/**
 * Is each device ours and trusted, and whose is it? No reads here: facts in, verdicts out.
 *
 * A trusted device holds a key this household's server knows. Knowing the device is one
 * answer; whom it speaks for is another. A phone belongs to one person. A shared tablet, a
 * kiosk and a room's screen belong to the household.
 *
 * __docs/reference/devices/audit.md
 */
import { abilitiesOf, roleOf } from './_deviceInventory.mjs';

/** Programs that hold a service key, by the registry source that hears them. */
const SERVICE_OF_SOURCE = { 'playback-hub': 'playback-hub', fitness: 'garage-sensors' };
const PERSONAL_TYPES = new Set(['phone']);

const sources = device => device.sources ?? [];

function servicesOf(device) {
  const services = sources(device).map(id => SERVICE_OF_SOURCE[id]).filter(Boolean);
  // Every paper panel uses the one panels' key.
  if (device.type === 'display') services.push('eink-panels');
  // A tag reader never calls the station. Home Assistant passes its taps on.
  if (device.type === 'reader') services.push('home-assistant');
  return services;
}

function scopeOf(device, config) {
  const person = config?.owner ?? null;
  if (person) return { kind: 'person', person, ok: true };
  if (PERSONAL_TYPES.has(device.type)) return { kind: 'person', person: null, ok: false, why: 'A personal device with no owner set' };
  return { kind: 'household', ok: true };
}

const BUILD = {
  none: [false, 'Not running one of our builds'],
  unknown: [false, 'Ours, but it does not say which build it runs'],
  unlisted: [true, 'Ours. The newest build is not on record, so it could be old'],
  current: [true, 'The newest build'],
  behind: [false, 'A newer build is out'],
};

function buildOf({ software }) {
  const [ok, why] = BUILD[software?.state] ?? BUILD.unknown;
  return { ok, state: software?.state ?? 'unknown', id: software?.build?.id ?? null, why };
}

/** One key this device should hold: `held` true, false, or null when nothing here can tell. */
function keysOf(device, { screens, keys, heard }) {
  const rows = [];
  if (PERSONAL_TYPES.has(device.type)) {
    const mine = keys?.filter(key => key.deviceId === device.id && key.status === 'active') ?? null;
    rows.push({ key: 'device', held: mine && mine.some(key => key.purpose === 'device') });
  }
  const screen = screens?.find(row => row.id === device.id);
  if (screen) rows.push({ key: 'screen', held: screen.paired });
  for (const service of servicesOf(device)) {
    // The server's own record of an accepted key. No sighting proves nothing, and neither does the
    // panels' key for one panel: they all share it.
    const seen = device.type !== 'display' && heard?.some(row => row.caller === 'service' && row.device === service);
    rows.push({ key: 'service', service, held: seen || null });
  }
  return rows;
}

function trustOf(device, facts) {
  const { heard } = facts;
  const rows = keysOf(device, facts);
  const names = new Set([device.id, 'fleet:' + device.id, ...servicesOf(device)]);
  // Calls that gave this device's name and no proof of it.
  const bare = heard?.filter(row => row.caller === 'device' && names.has(row.device)) ?? [];
  const unproven = bare.reduce((n, row) => n + row.count, 0);
  const said = { keys: rows, unprovenCalls: heard ? unproven : null, lastUnprovenAt: bare.map(row => row.lastAt).sort().at(-1) ?? null };
  if (facts.lost?.includes(device.id)) return { ok: false, ...said, why: 'Marked lost' };
  if (!rows.length) return { ok: false, ...said, why: 'Has no key, and no kind of key is set up for it' };
  const missing = rows.filter(row => row.held === false);
  if (missing.length) return { ok: false, ...said, why: `No ${missing.map(row => row.key).join(' or ')} key the server knows` };
  if (unproven) return { ok: false, ...said, why: 'Made calls without its key' };
  if (rows.some(row => row.held === null)) return { ok: null, ...said, why: 'Nothing here shows whether it holds its key' };
  return { ok: true, ...said, why: 'Holds a key the server knows' };
}

/** A device we answer for: it runs our software, or it is a screen the server could pair. */
const isOurs = (device, screens) => (device.software?.state ?? 'none') !== 'none' || Boolean(screens?.some(row => row.id === device.id));

/**
 * @param {{ devices: object[], config?: object, screens?: {id: string, paired: boolean}[]|null,
 *   keys?: {deviceId: string, purpose: string, status: string}[]|null, flags?: object, lost?: string[],
 *   heard?: {device: string, caller: string, count: number, lastAt: string}[]|null }} facts
 *   null for a fact that could not be read, which is never taken as good news.
 */
export function auditDevices({ devices, config = {}, flags = {}, ...facts }) {
  const ours = devices.filter(device => device.id !== 'server' && isOurs(device, facts.screens));
  const rows = ours.map(device => {
    const [build, trust, scope] = [buildOf(device), trustOf(device, facts), scopeOf(device, config[device.id])];
    return { id: device.id, name: device.name, role: roleOf(device), can: abilitiesOf(device, flags[device.id]), ok: build.ok && trust.ok === true && scope.ok, connection: device.connection?.state ?? 'unknown', build, trust, scope };
  });
  const seen = new Set(rows.map(row => row.id));
  return {
    ok: rows.length > 0 && rows.every(row => row.ok), passed: rows.filter(row => row.ok).length, count: rows.length, devices: rows,
    notJudged: devices.filter(device => !seen.has(device.id) && device.id !== 'server').map(device => device.id),
  };
}

/** `screen-key list`: id, tab, then its areas or "not paired". */
export const parseScreens = text => text.split('\n').filter(line => line.includes('\t')).map(line => {
  const [id, areas] = line.split('\t');
  return { id, paired: areas.trim() !== 'not paired' };
});

/** `device-keys list`: device, key id, purpose and status come first. */
export const parseKeys = text => text.split('\n').map(line => line.trim().split(/\s+/))
  .filter(([, , purpose, status]) => ['device', 'biometric', 'unlock'].includes(purpose) && ['pending', 'active', 'revoked'].includes(status))
  .map(([deviceId, keyId, purpose, status]) => ({ deviceId, keyId, purpose, status }));
