/**
 * Turns what a virtual device says into the message the real device sends, and
 * delivers it where the real one's arrives: on the event bus as a client's
 * message, or on the in-process MQTT hub. A TV is told through the station's own
 * remote control, and what a camera sees is kept in memory. Nothing here opens
 * a connection.
 */
import { IVirtualSignalGateway } from '#apps/virtual-hardware/ports/IVirtualSignalGateway.mjs';

const asId = (sensor) => (/^\d+$/.test(sensor) ? Number(sensor) : sensor);
const battery = (level) => ({ BatteryLevel: level, BatteryVoltage: level < 20 ? 2.4 : 4.1, BatteryStatus: level < 20 ? 'Low' : 'Good' });

/** One reading of an ANT+ sensor, as the gym's receiver passes it on. */
const ant = (profile, { sensor }, { seconds, battery: level }, data, at) => ({
  topic: 'fitness', source: 'fitness', type: 'ant', timestamp: new Date(at).toISOString(), profile, deviceId: asId(sensor), dongleIndex: 0,
  data: {
    ManId: 255, SerialNumber: asId(sensor), HwVersion: 5, SwVersion: 1, DeviceID: asId(sensor), Channel: 0,
    OperatingTime: Math.round(seconds * 1000), ...battery(level), ...data,
  },
});

const piano = (type, sessionId, data, at) => ({ source: 'piano', topic: 'midi', type, timestamp: new Date(at).toISOString(), sessionId, data });

/** Frames that arrive on the event bus. */
const FRAMES = {
  'heart-rate': (device, said, at) => {
    const beatTime = Math.floor(said.seconds * 1024) % 65_536;
    return ant('HR', device, said, {
      BeatTime: beatTime, BeatCount: said.beats % 256, ComputedHeartRate: said.bpm, PreviousBeat: (beatTime + 65_536 - Math.round(61_440 / said.bpm)) % 65_536,
    }, at);
  },
  cadence: (device, said, at) => ant('CAD', device, said, {
    CadenceEventTime: Math.floor(said.seconds * 1024) % 65_536, CumulativeCadenceRevolutionCount: said.turns % 65_536, CalculatedCadence: said.rpm,
  }, at),
  jumps: ({ address, name }, { jumps }, at) => ({
    topic: 'fitness', source: 'fitness', type: 'ble_jumprope', deviceId: address, deviceName: name, timestamp: new Date(at).toISOString(), data: { revolutions: jumps },
  }),
  step: ({ mat }, { event, on, steps, stomps }, at) => ({
    source: 'pressure-mat-relay', type: 'presence', protocol_version: 1, id: mat, event, occupied: on, steps, stomps, ts: at,
    voltage: on ? 1.9 : 0.4, rest_voltage: 0.4, delta_v: on ? 1.5 : 0, gradient_vps: event === 'stomped' ? 24 : on ? 9 : 0,
    classified_stomp: event === 'stomped', detection_state: on ? 'pressed' : 'ready', occupancy_known: true,
  }),
  scan: ({ scanner }, { code, route, number }) => ({ source: 'barcode-relay', type: 'scan', device: scanner, route, code, eventId: number }),
  card: ({ reader }, { uid }) => ({ source: 'omr-relay', type: 'nfc', id: reader, uid: uid.replaceAll(/[^0-9a-f]/gi, '') }),
  sheet: ({ reader }, { marks }) => ({
    source: 'omr-relay', type: 'sheet', id: reader, columns: marks.length, markedColumns: marks.filter(Boolean).length, marks,
  }),
  weight: ({ scale }, { grams, settled }) => ({ source: 'food-scale-relay', type: 'scale', id: scale, grams, stable: settled, unit: 'g' }),
  note: (_device, { on, note, force, sitting }, at) => piano('note', sitting, { event: on ? 'note_on' : 'note_off', note, velocity: force }, at),
  sitting: ({ name }, { begins, sitting, played, seconds }, at) => piano('session', sitting, begins
    ? { event: 'session_start', sessionId: sitting, device: name }
    : { event: 'session_end', sessionId: sitting, duration: seconds, noteCount: played }, at),
  finger: (_device, { finger }) => ({ topic: 'biometric.scan', modality: 'fingerprint', ...(finger ? { matched: true, uuid: finger } : { matched: false }) }),
};

/** Payloads that arrive on the device's own MQTT topic. */
const PAYLOADS = {
  shake: ({ shaking, x, y, z, battery: level }) => ({
    vibration: shaking, x_axis: x, y_axis: y, z_axis: z, battery: level, battery_low: level < 20, linkquality: 140,
  }),
  button: ({ press }) => ({ action: press, battery: 88, linkquality: 140 }),
};

export class VirtualSignalGateway extends IVirtualSignalGateway {
  #eventBus; #hub; #cameras; #screens; #busListens; #now;

  /** @param {{eventBus: Object, hub: Object, cameras?: Object, screens?: () => Object|null, busListens?: () => boolean, now?: () => number}} deps `screens` steers the household's screens and knows which are open. `busListens` is false where the bus takes no unsigned device messages */
  constructor({ eventBus, hub, cameras = null, screens = () => null, busListens = () => true, now = Date.now }) {
    super();
    if (typeof eventBus?.publishAsClient !== 'function') throw new TypeError('VirtualSignalGateway requires eventBus.publishAsClient');
    this.#eventBus = eventBus;
    this.#hub = hub;
    this.#cameras = cameras;
    this.#screens = screens;
    this.#busListens = busListens;
    this.#now = now;
  }

  /** A device that is `here` is an object in this server, which its apps use directly. */
  reaches({ topic, here, camera, screen }) {
    if (here || camera) return true;
    if (screen) return this.#screens()?.stateOf(screen)?.online === true;
    return topic ? this.#hub.hasListener(topic) : this.#busListens();
  }

  send(device, signal) {
    if (device.camera) {
      if (signal.as === 'ring') {
        // First the visitor, then the bell: a screen asks for the picture as soon as it hears it.
        this.#cameras.ring(device.camera);
        this.#eventBus.broadcast('doorbell', { event: 'ring', cameraId: device.camera });
      } else this.#cameras.show(device.camera, signal.sees);
      return;
    }
    if (device.screen) { this.#screens().steer(device.screen, signal.action, signal.value); return; }
    if (device.topic) { this.#hub.publish(device.topic, PAYLOADS[signal.as](signal)); return; }
    this.#eventBus.publishAsClient(`virtual:${device.id}`, FRAMES[signal.as](device, signal, this.#now()));
  }
}
