/**
 * What each device last said about itself (device-report.v1), and the commands waiting for it.
 *
 * A device that stays awake calls in, and the call is held until there is something for it to do. So the station
 * never needs its address, and a command is answered by the device's own next call. The caller proves which device
 * it is before anything reaches here.
 *
 * A command is given once and never again by itself: one that was not fetched in time is thrown away, so a screen that
 * comes back an hour later does not restart then.
 */
import { uuid } from '#system/utils/id.mjs';
import { DEVICE_REPORT_PROTOCOL, parseDeviceReport } from '#shared-contracts/devices/deviceReport.mjs';

const MAX_WAIT_S = 25;
/** A report without its own word for how long to wait for the next one. */
const NEXT_REPORT_S = 60;
const GRACE_MS = 30_000;

export class DeviceReportService {
  #devices = new Map();
  #clock;
  #scheduler;
  #logger;

  /** @param {{ clock?: { now(): number }, scheduler: { after(ms: number, task: Function): Function }, logger?: object }} deps */
  constructor({ clock = Date, scheduler, logger = null } = {}) {
    if (!scheduler?.after) throw new TypeError('DeviceReportService requires scheduler');
    this.#clock = clock;
    this.#scheduler = scheduler;
    this.#logger = logger;
  }

  #device(id) {
    if (!this.#devices.has(id)) this.#devices.set(id, { report: null, at: 0, commands: new Map(), wake: null });
    return this.#devices.get(id);
  }

  /** Keeps a report and the answers that came with it. @returns {{ ok: true } | { ok: false, error: string }} */
  receive(deviceId, { report: raw, results = [], householdId = null } = {}) {
    if (raw?.deviceId !== undefined && raw.deviceId !== deviceId) return { ok: false, error: 'another_device' };
    const parsed = parseDeviceReport({ ...raw, deviceId });
    if (!parsed.ok) return parsed;
    const device = this.#device(deviceId);
    if (device.hardware && device.hardware.householdId !== householdId) return { ok: false, error: 'hardware' };
    const hardware = parsed.report.hardware;
    if (hardware) {
      const [boot, sequence] = hardware.revision.split('.');
      const last = device.hardware;
      // Repeated snapshots may accompany a command answer. Never renew their
      // sample timestamp, or let an old poll roll back the current boot.
      if (last && (last.retired.has(boot)
        || (last.boot === boot && Number(sequence) < last.sequence))) return { ok: false, error: 'hardware' };
      if (last && last.boot === boot && last.sequence === Number(sequence)) {
        parsed.report.hardware = last.snapshot;
      } else {
        const retired = last?.retired ?? new Set();
        if (last && last.boot !== boot) retired.add(last.boot);
        if (retired.size > 256) retired.delete(retired.values().next().value);
        device.hardware = { householdId, retired, boot, sequence: Number(sequence),
          snapshot: hardware, sampledAt: this.#clock.now() - hardware.ageMs };
      }
    }
    if (device.report?.build.id !== parsed.report.build.id) {
      this.#logger?.info?.('device.report.build', { deviceId, build: parsed.report.build.id, before: device.report?.build.id ?? null });
    }
    device.report = parsed.report;
    device.at = this.#clock.now();
    for (const result of Array.isArray(results) ? results.slice(0, 16) : []) {
      const command = device.commands.get(result?.id);
      if (!command?.fetched) continue;
      command.finish(result.ok === true
        ? { state: 'done', result: result.result ?? null }
        : { state: 'failed', error: typeof result.error === 'string' ? result.error.slice(0, 300) : 'failed' });
    }
    return { ok: true };
  }

  /** The commands waiting for a device, or those that come within `seconds`. `onEnd` is called with a way to stop waiting. */
  async collect(deviceId, seconds = MAX_WAIT_S, onEnd = () => {}) {
    const device = this.#device(deviceId);
    // One call at a time: an older one whose connection is gone must not take the next command.
    device.wake?.();
    const take = async () => {
      const waiting = [...device.commands.values()].filter(command => !command.fetched);
      for (const command of waiting) command.fetched = true;
      const deliver = [];
      for (const command of waiting) {
        const { id, action, params, authorize } = command;
        if (authorize && !await authorize().catch(() => false)) {
          command.finish({ state: 'failed', error: 'access_changed' });
          continue;
        }
        // The deadline can pass while a fresh credential check is in flight.
        if (device.commands.has(id)) deliver.push({ id, action, params });
      }
      return deliver;
    };
    const wait = Math.max(0, Math.min(MAX_WAIT_S, Number(seconds) || 0));
    if (wait && ![...device.commands.values()].some(command => !command.fetched)) {
      const stopped = await new Promise((resolve) => {
        const end = (value) => {
          if (device.wake !== wake) return;
          device.wake = null;
          cancel();
          resolve(value);
        };
        const wake = (given = false) => end(!given);
        const cancel = this.#scheduler.after(wait * 1000, () => end(false));
        device.wake = wake;
        onEnd(() => end(true));
      });
      if (stopped) return [];
    }
    return take();
  }

  /** Ends a call that is being held, with nothing to do: the answer around the commands has changed. */
  nudge(deviceId) { this.#devices.get(deviceId)?.wake?.(true); }

  /** The devices of a household that have reported their hardware since the server started. */
  hardwareHosts(householdId) {
    return [...this.#devices].filter(([, device]) => device.report?.hardware && device.hardware?.householdId === householdId).map(([id]) => id);
  }

  hardware(deviceId, householdId) {
    const device = this.#devices.get(deviceId);
    if (!device?.report?.hardware || device.hardware?.householdId !== householdId) return null;
    const now = this.#clock.now();
    return { ...device.hardware.snapshot, ageMs: Math.max(0, now - device.hardware.sampledAt),
      offline: now - device.at >= 60_000, commands: device.report.commands ?? [] };
  }

  /** The last report, whether the device still keeps in touch, and when it was heard. Null when it never was. */
  latest(deviceId) {
    const device = this.#devices.get(deviceId);
    if (!device?.report) return null;
    const within = (device.report.nextReportWithin ?? NEXT_REPORT_S) * 1000 + GRACE_MS;
    // General fleet consumers never get the station-only hardware projection, nor the manifest with its addresses.
    const { hardware, manifest, ...report } = device.report;
    return { report, at: device.at, online: this.#clock.now() - device.at <= within };
  }

  /**
   * Gives a device one command and waits for its answer.
   * @returns {Promise<{ state: 'done', result: any } | { state: 'failed', error: string } | { state: 'no_answer', fetched: boolean }>}
   */
  send(deviceId, action, params = {}, { timeoutMs = 20_000, authorize = null } = {}) {
    const device = this.#device(deviceId);
    const id = uuid();
    return new Promise((resolve) => {
      const cancel = this.#scheduler.after(timeoutMs, () => command.finish({ state: 'no_answer', fetched: command.fetched }));
      const command = { id, action, params, authorize, fetched: false,
        finish(answer) {
          if (!device.commands.delete(id)) return;
          cancel();
          resolve(answer);
        } };
      device.commands.set(id, command);
      device.wake?.(true);
    });
  }
}

export { DEVICE_REPORT_PROTOCOL };
