import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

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

// Closes only this stick's USB handle. The driver's own close() waits for
// answers a missing stick cannot give, and renumbers the sticks still in use.
function closeHandle({ device: raw, inEp }) {
  const close = () => {
    try { raw.close(); } catch (error) { console.warn('ANT handle not closed', error.message); }
  };
  if (!raw) return;
  if (!inEp?.pollPending) return close();
  inEp.once('end', close);
  if (inEp.pollActive) inEp.stopPoll();
}

/** Forgets every stick whose USB node is gone, so a dead radio is never reported as scanning. */
export function dropUnplugged(radios, devices, list, present = existsSync) {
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
}

// The watcher writes one short-lived instruction to a root-only file. It owns
// the lock and cooldown. The bridge independently checks physical identity.
export function publishRadios(file, radios, attach, prune) {
  let busy = false, previous;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      prune?.();
      const body = { at: iso(Date.now()), serialDevice: process.env.SERIAL_DEVICE || '/dev/ttyUSB0',
        receivers: [...radios.values()].map(r => r.snapshot()) };
      await writeFile(file + '.tmp', JSON.stringify(body), { mode: 0o600 });
      await rename(file + '.tmp', file);
      const request = JSON.parse(await readFile(join(dirname(file), 'attach.json'), 'utf8'));
      const age = Date.now() - request.time;
      if (request.time !== previous && age >= 0 && age < 10000) {
        previous = request.time;
        await attach(request);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('ANT health update failed', error.code || 'unavailable');
    } finally { busy = false; }
  }, 2000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function attachRadio({ node, usbId }, AntDevice, usb, devices, scan) {
  const candidate = usb.getDeviceList().find(d => usbNode(d) === node);
  if (!candidate || !['0fcf:1008', '0fcf:1009'].includes(usbId)) return;
  const { idVendor, idProduct } = candidate.deviceDescriptor;
  if (idVendor !== 0x0fcf || idProduct !== parseInt(usbId.slice(5), 16)) return;
  // incyclist-ant-plus caches the first enumeration. Keep every live index
  // stable. Never release or reuse a peer channel, even after an unplug.
  const list = new AntDevice({}).getDevices();
  if (!Array.isArray(list)) return;
  let index = list.findIndex(row => row.device === candidate);
  if (index < 0) {
    index = list.findIndex(row => row.device === null);
    if (index < 0 && list.length >= 32) return;
    if (index < 0) index = list.length;
    list[index] = { device: candidate, inUse: false };
  }
  if (devices.has(index) || list[index].inUse) return;
  const device = new AntDevice({ startupTimeout: 5000, deviceNo: index });
  if (await device.open() === true) {
    devices.set(index, device);
    await scan(device, index);
  }
}
