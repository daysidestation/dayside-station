/**
 * What each device is, what it can do, and what is attached to it. Facts in, rows out.
 *
 * | Role | What it is |
 * |---|---|
 * | terminal | Runs our app or shows our pages, and people use it: phone, tablet, TV, kiosk |
 * | hub | Runs our software to drive other gear, with nobody in front of it |
 * | relay | A board that joins household hardware to the station |
 * | panel | A paper display that wakes, draws and sleeps |
 * | peripheral | Runs its maker's own software: speaker, scanner, printer, camera, instrument |
 *
 * __docs/reference/devices/audit.md
 */
const ROLE = {
  phone: 'terminal', 'android-tablet': 'terminal', 'shield-tv': 'terminal', 'linux-pc': 'terminal',
  hub: 'hub', relay: 'relay', 'kitchen-relay': 'relay', 'obd-relay': 'relay', reader: 'relay', display: 'panel',
  server: 'server',
};
export const roleOf = device => ROLE[device.type] ?? 'peripheral';

const BY_TYPE = {
  hub: ['plays media'], speaker: ['plays media'], display: ['screen'], reader: ['reads tags'],
  'barcode-scanner': ['reads barcodes'], 'ip-camera': ['camera'], nvr: ['records cameras'],
  'laser-printer': ['prints'], 'midi-keyboard': ['plays notes'], 'midi-recorder': ['records notes'], 'obd-relay': ['reads the car'],
};

/** Abilities in plain words. `flags` is the station's own answer for the device (GET /api/v1/device). */
export function abilitiesOf(device, flags = {}) {
  const can = [...(BY_TYPE[device.type] ?? [])];
  if (roleOf(device) === 'terminal') can.push('screen', 'plays media');
  if (flags.volume) can.push('volume');
  if (flags.deviceControl) can.push('power');
  if (flags.videoCall) can.push('video calls');
  return can;
}

/** `peripherals: {scale: "Maker Model (link)"}` on a device, or `{scale: {name, link}}`. */
function recorded(id, { peripherals, bluetooth_input: input } = {}) {
  const rows = Object.entries(peripherals ?? {}).map(([kind, value]) => (typeof value === 'string'
    ? { kind, name: value, attachedTo: id } : { kind, name: value?.name ?? kind, link: value?.link ?? null, attachedTo: id }));
  for (const keyboard of input?.keyboards ?? []) rows.push({ kind: 'keyboard', name: keyboard.name ?? keyboard.alias, link: 'Bluetooth', attachedTo: id });
  return rows;
}

/** The gym's sensors, heard by the box with the sensor bridge. */
function gym(host, { devices = {}, equipment = [] } = {}) {
  if (!host) return [];
  const named = new Map(equipment.map(row => [row.id, row.name]));
  return Object.entries({ heart_rate: 'heart rate strap', cadence: 'cadence sensor' }).flatMap(([group, kind]) =>
    Object.entries(devices[group] ?? {}).map(([sensor, id]) => ({ kind, name: named.get(id) ?? id, sensor, link: 'ANT+ or Bluetooth', attachedTo: host })));
}

/**
 * @returns {{ peripherals: object[], notRecorded: string[] }} `notRecorded` names the boards that must have
 *   something attached and say nothing about what.
 */
export function listPeripherals({ devices, config = {}, fitness = null }) {
  const rows = [
    ...Object.entries(config).flatMap(([id, row]) => recorded(id, row)),
    ...gym(devices.find(device => device.sources?.includes('fitness'))?.id, fitness ?? {}),
    ...devices.filter(device => roleOf(device) === 'peripheral').map(device => ({ kind: device.type, id: device.id, name: device.name,
      attachedTo: device.via ?? null, connection: device.connection?.state ?? 'unknown' })),
  ];
  const holds = new Set(rows.map(row => row.attachedTo));
  return { peripherals: rows, notRecorded: devices.filter(device => roleOf(device) === 'relay' && !holds.has(device.id)).map(device => device.id) };
}
