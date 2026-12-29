import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { serialNode } from './serialDevice.mjs';

const iso = ms => new Date(ms).toISOString();
const pad = n => String(n).padStart(3, '0');
export const usbNode = d => d && Number.isInteger(d.busNumber) && Number.isInteger(d.deviceAddress)
  ? '/dev/bus/usb/' + pad(d.busNumber) + '/' + pad(d.deviceAddress) : null;

// The driver keeps Rssi on a mutable sensor state even on subsequent frames.
// Only standard extended messages with a device ID and signed dBm qualify.
export function measurement(frame) {
  if (!Buffer.isBuffer(frame) || frame.length < 21 || ![0x4e, 0x4f].includes(frame[2])
      || (frame[12] & 0xc0) !== 0xc0 || frame[17] !== 0x20) return null;
  const value = frame.readInt8(18);
  return value < 0 && value > -128 ? { id: frame.readUInt16LE(13), value } : null;
}

export function radio(node, channel, device) {
  const history = [], last = new Map();
  let current, lastPacketAt, rssiDbm, scanning = false, closed = false;
  channel.prependListener('message', frame => { current = measurement(frame); });
  const stop = () => { closed = true; };
  channel.once('close', stop);
  channel.once('error', stop);
  device.once?.('disconnect', stop);
  return {
    node,
    unplug() { stop(); channel.emit('close'); },
    start(success) { scanning = success === true; },
    packet(profile, id, verdict, now = Date.now()) {
      // No source identifier leaves this process.
      const key = profile + '/' + id;
      const gap = now - last.get(key);
      if (last.size >= 256 && !last.has(key)) last.delete(last.keys().next().value);
      last.set(key, now);
      lastPacketAt = iso(now);
      rssiDbm = current?.id === Number(id) ? current.value : null;
      current = null;
      const at = iso(Math.floor(now / 60000) * 60000);
      if (history.at(-1)?.at !== at) {
        history.push({ at, packets: 0, gaps: 0, maxGapMs: 0, frozen: 0, invalid: 0, accepted: 0 });
        if (history.length > 3) history.shift(); // collector persists completed minutes
      }
      const b = history.at(-1);
      b.packets++;
      if (verdict) b[verdict]++;
      if (gap >= 5000 && gap < 86400000) {
        b.gaps++;
        b.maxGapMs = Math.max(b.maxGapMs, gap);
      }
      b.rssiDbm = rssiDbm;
    },
    snapshot: () => ({ node, scanning: scanning && !closed && channel.isScanner !== false,
      lastPacketAt, rssiDbm, history }),
  };
}

// Handles that could not be closed yet, because a read was still pending.
const closing = new Map();

function tryClose(raw, entry) {
  try {
    if (entry.inEp?.pollActive) entry.inEp.stopPoll();
  } catch { /* the stick is already gone */ }
  try {
    raw.close();
    closing.delete(raw);
  } catch (error) {
    if (++entry.tries < 30) return;
    closing.delete(raw);
    console.warn('ANT handle not closed', error.message);
  }
}

/**
 * Closes only this stick's USB handle. The driver's own close() waits for
 * answers a missing stick cannot give, and renumbers the sticks still in use.
 * Its `end` event never comes if a read finishes just as the stick leaves, so
 * a handle that is still busy is tried again on every pass.
 */
export function closeHandle({ device: raw, inEp }) {
  if (!raw || closing.has(raw)) return;
  const entry = { inEp, tries: 0 };
  closing.set(raw, entry);
  tryClose(raw, entry);
}

/** Opens one place of the driver's list. Returns null, with nothing left open, when it fails. */
export async function openStick(AntDevice, list, index, limit = 8000) {
  const row = list?.[index];
  if (!row?.device || row.inUse || closing.has(row.device)) return null;
  const device = new AntDevice({ startupTimeout: 5000, deviceNo: index });
  let timer, opened = false;
  try {
    const opening = device.open();
    // Taken before the first answer. The driver only marks it once it is open.
    Object.assign(row, { inUse: true, opening: true });
    opened = await Promise.race([opening, new Promise(resolve => { timer = setTimeout(resolve, limit, false); })]) === true;
  } catch (error) {
    console.warn(`⚠️  ANT+ device ${index} did not open: ${error.message}`);
  }
  clearTimeout(timer);
  delete row.opening;
  if (opened) return device;
  row.inUse = false;
  device.write = () => {}; // a late step of the failed start has nowhere to go
  closeHandle(device);
  return null;
}

/** Lets go of a stick that opened but does not scan, so that it can be tried again. */
export function releaseStick(index, radios, devices, list) {
  const device = devices.get(index);
  if (!device) return;
  radios.get(index)?.unplug();
  radios.delete(index);
  devices.delete(index);
  const row = list?.[index];
  if (row) row.inUse = false;
  closeHandle(device);
  console.warn(`⚠️  ANT+ device ${index} opened but did not start scanning, so it was closed`);
}

/** Forgets every stick whose USB node is gone, so a dead radio is never reported as scanning. */
export function dropUnplugged(radios, devices, list, present = existsSync) {
  for (const [raw, entry] of [...closing]) tryClose(raw, entry);
  for (const [index, r] of radios) {
    if (present(r.node)) continue;
    const device = devices.get(index);
    radios.delete(index);
    devices.delete(index);
    r.unplug();
    const row = list?.find(entry => entry.device && entry.device === device?.device);
    // The place stays taken until attachRadio gives it to another stick.
    if (row) Object.assign(row, { device: null, inUse: true });
    if (device) closeHandle(device);
    console.log(`🔌 ANT+ device ${index} was unplugged`);
  }
  // Sticks that left before they were ever in use also give their place back.
  for (const [index, row] of (list ?? []).entries()) {
    const node = usbNode(row.device);
    if (node && !row.opening && !devices.has(index) && !present(node)) Object.assign(row, { device: null, inUse: true });
  }
}

/**
 * The sticks the watcher asks for, or none. Reading takes the file away: the
 * watcher repeats what is still there, so no request is lost or done twice.
 */
export async function takeRequest(file, since, now = Date.now()) {
  try {
    await rename(file, file + '.taken');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const request = JSON.parse(await readFile(file + '.taken', 'utf8'));
  // An earlier process may have been asked, and this one opens its own sticks at the start.
  const fresh = request.time >= since && request.time <= now && now - request.time < 25000;
  return fresh && Array.isArray(request.sticks) ? request.sticks.slice(0, 32) : [];
}

// The watcher writes short-lived instructions to a root-only file. It owns
// the lock and cooldown. The bridge independently checks physical identity.
export function publishRadios(file, radios, attach, prune, { ready = () => true, every = 2000,
  since = Date.now() - process.uptime() * 1000 } = {}) {
  let busy = false;
  const failed = error => console.warn('ANT health update failed', error.code || error.message || 'unavailable');
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      prune?.();
      const body = { at: iso(Date.now()), serialDevice: serialNode(),
        receivers: [...radios.values()].map(r => r.snapshot()) };
      await writeFile(file + '.tmp', JSON.stringify(body), { mode: 0o600 });
      await rename(file + '.tmp', file);
      // Opening takes seconds. The health report goes on meanwhile.
      if (ready()) for (const stick of await takeRequest(join(dirname(file), 'attach.json'), since)) attach(stick).catch(failed);
    } catch (error) {
      failed(error);
    } finally { busy = false; }
  }, every);
  timer.unref();
  return () => clearInterval(timer);
}

export async function attachRadio({ node, usbId }, AntDevice, usb, radios, devices, scan) {
  const refuse = why => console.warn(`⚠️  ANT+ stick at ${node} not opened: ${why}`);
  const candidate = usb.getDeviceList().find(d => usbNode(d) === node);
  if (!candidate) return refuse('it is gone');
  const { idVendor, idProduct } = candidate.deviceDescriptor;
  if (!['0fcf:1008', '0fcf:1009'].includes(usbId) || idVendor !== 0x0fcf || idProduct !== parseInt(usbId.slice(5), 16)) {
    return refuse('it is another device now');
  }
  // incyclist-ant-plus caches the first enumeration. Keep every live index
  // stable. Never release or reuse a peer channel, even after an unplug.
  const list = new AntDevice({}).getDevices();
  if (!Array.isArray(list)) return refuse('the driver lists no sticks');
  let index = list.findIndex(row => row.device === candidate);
  if (index < 0) {
    index = list.findIndex(row => row.device === null);
    if (index < 0 && list.length >= 32) return refuse('the driver list is full');
    if (index < 0) index = list.length;
    list[index] = { device: candidate, inUse: false };
  }
  if (devices.has(index) || list[index].inUse) return refuse('it is already open or opening');
  const device = await openStick(AntDevice, list, index);
  if (!device) return refuse('it did not start');
  devices.set(index, device);
  if (await scan(device, index) === false && devices.get(index) === device) releaseStick(index, radios, devices, list);
}
