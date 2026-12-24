/**
 * The virtual devices of a household: which there are, what each one can be
 * made to do, what is running now, and who can stop it (anybody).
 *
 * A device is described in ./kinds. This service only keeps time and order: a
 * device does one held thing at a time, the newest request wins, and whatever
 * is held or broken ends by itself after a while, because two visitors share
 * one household and the first one may be gone.
 */
import { readValues } from './kinds/values.mjs';

export const HOLD_MS = 15 * 60_000;
const RECENT = 12;
const LOW_BATTERY = 8;
const FULL_BATTERY = 88;
export const FAULTS = Object.freeze({
  disconnected: 'Disconnected',
  'low-battery': 'Low battery',
  stale: 'Stuck on its last reading',
  'paper-out': 'Out of paper',
});

export class VirtualHardware {
  #household; #kinds; #gateway; #refusal; #scheduler; #now; #chance; #logger;
  /** What a device remembers between messages: its counters and its last reading. */
  #memories = new Map();
  #runs = new Map();
  #faults = new Map();
  #recent = [];
  #nextRun = 1;

  /**
   * @param {Object} deps
   * @param {() => Object} deps.household the household's settings the kinds derive their devices from
   * @param {Object[]} deps.kinds
   * @param {import('./ports/IVirtualSignalGateway.mjs').IVirtualSignalGateway} deps.gateway
   * @param {() => string|null} deps.refusal why nothing may be sent now, or null. Asked again before every action
   * @param {{after: Function, every: Function}} deps.scheduler
   */
  constructor({ household, kinds, gateway, refusal, scheduler, now = Date.now, chance = Math.random, logger }) {
    this.#household = household;
    this.#kinds = kinds;
    this.#gateway = gateway;
    this.#refusal = refusal;
    this.#scheduler = scheduler;
    this.#now = now;
    this.#chance = chance;
    this.#logger = logger;
  }

  #devices(household = this.#household()) {
    return new Map(this.#kinds.flatMap((kind) => kind.devices(household).map((device) => [device.id, {
      ...device, kind, actions: kind.actions(device, household),
    }])));
  }

  #memory(id) {
    if (!this.#memories.has(id)) this.#memories.set(id, {});
    return this.#memories.get(id);
  }

  #runOf(deviceId) {
    return [...this.#runs.values()].find(({ holds }) => holds.has(deviceId)) ?? null;
  }

  /** Only sequences whose every step can be done here. */
  #sequences(household, devices) {
    return (household.script?.sequences ?? []).flatMap((each) => {
      const steps = (each?.steps ?? []).map((step) => ({ ...step, values: this.#valuesOf(devices, step) }));
      const possible = each?.id && each.name && Number(each.seconds) > 0 && each.seconds * 1000 <= HOLD_MS && steps.length
        && steps.every(({ at, values }) => Number(at) >= 0 && at < each.seconds && values);
      if (!possible) this.#logger.warn('virtual_hardware.sequence_unusable', { sequence: each?.id });
      return possible ? [{ ...each, steps }] : [];
    });
  }

  #valuesOf(devices, { device, action, values }) {
    if (action === 'stop') return devices.has(device) ? {} : null;
    const does = devices.get(device)?.actions.find(({ id }) => id === action);
    return does ? readValues(does.values, values) : null;
  }

  /** Lets kinds read what has to be waited for, such as the sheets School printed, before the state is asked for. */
  async look() {
    const household = this.#household();
    await Promise.all(this.#kinds.map((kind) => kind.look?.(household)));
  }

  state() {
    const household = this.#household();
    const devices = this.#devices(household);
    return {
      now: new Date(this.#now()).toISOString(),
      devices: [...devices.values()].map((device) => this.#show(device)),
      sequences: this.#sequences(household, devices).map(({ id, name, summary, place, seconds, steps }) => ({
        id, name, place, seconds, ...(summary ? { summary } : {}),
        devices: [...new Set(steps.map((step) => devices.get(step.device).name))],
      })),
      running: [...this.#runs.values()].map(({ id, label, startedAt, endsAt, visitor, holds, sequence }) => ({
        id, label, visitor, ...(sequence ? { sequence } : {}), devices: [...holds.keys()],
        startedAt: new Date(startedAt).toISOString(), endsAt: new Date(endsAt).toISOString(),
      })),
      recent: this.#recent,
    };
  }

  #show(device) {
    const { kind, actions } = device;
    const fault = this.#faults.get(device.id);
    const memory = this.#memories.get(device.id);
    const run = this.#runOf(device.id);
    return {
      id: device.id, name: device.name, kind: kind.kind, place: device.place ?? kind.place, apps: kind.apps,
      actions: actions.map(({ id, label, type, values }) => ({ id, label, type, values })),
      faults: kind.faults.map((id) => ({ id, label: FAULTS[id] })),
      fault: fault ? { id: fault.id, endsAt: new Date(fault.endsAt).toISOString() } : null,
      connected: fault?.id !== 'disconnected' && this.#gateway.reaches(device),
      ...(kind.battery ? { battery: fault?.id === 'low-battery' ? LOW_BATTERY : FULL_BATTERY } : {}),
      reading: (memory && kind.reading?.(memory, device)) || device.now || null,
      ...(kind.output ? { output: kind.output(device) } : {}),
      running: run?.id ?? null, ...(run ? { doing: run.holds.get(device.id).does.id } : {}),
    };
  }

  /** Everything an action may do, for one device: speak, wait a moment, remember. */
  #hands(device, values, wait) {
    const memory = this.#memory(device.id);
    return {
      device, values, memory, nowMs: this.#now(), now: this.#now, chance: this.#chance, household: this.#household,
      say: (signal) => this.#say(device, memory, signal),
      after: wait,
    };
  }

  #say(device, memory, signal) {
    const fault = this.#faults.get(device.id)?.id;
    if (fault === 'disconnected') return false;
    if (fault === 'stale') { if (!memory.said) return false; } else memory.said = signal;
    this.#gateway.send(device, {
      ...memory.said, ...(device.kind.battery ? { battery: fault === 'low-battery' ? LOW_BATTERY : FULL_BATTERY } : {}),
    });
    return true;
  }

  #note(text, visitor) {
    // The same thing again, such as key after key, is one line.
    const [last, ...older] = this.#recent;
    const before = last?.text === text && last.visitor === visitor ? older : this.#recent;
    this.#recent = [{ at: new Date(this.#now()).toISOString(), text, visitor }, ...before].slice(0, RECENT);
    this.#logger.info('virtual_hardware.done', { text });
  }

  /** Gives `{ refused }` with a reason, or the state with the request under way. */
  run({ device: deviceId, action, values, sequence, visitor = null }) {
    const why = this.#refusal();
    if (why) return { refused: 'not_available', why };
    const household = this.#household();
    const devices = this.#devices(household);
    if (sequence) return this.#runSequence(this.#sequences(household, devices).find(({ id }) => id === sequence), devices, visitor);

    const device = devices.get(deviceId);
    if (!device) return { refused: 'unknown_device' };
    const does = device.actions.find(({ id }) => id === action);
    if (!does) return { refused: 'unknown_action' };
    const given = readValues(does.values, values);
    if (!given) return { refused: 'bad_value' };
    if (!this.#gateway.reaches(device)) return { refused: 'nobody_listens' };
    const label = `${device.name}: ${does.describe?.(given) ?? does.label.toLowerCase()}`;
    if (does.type === 'event') {
      does.perform(this.#hands(device, given, (ms, then) => this.#scheduler.after(ms, then)));
      this.#note(this.#faults.get(device.id)?.id === 'disconnected' ? `${label} (disconnected, so nothing arrived)` : label, visitor);
      return this.state();
    }
    const before = this.#runOf(device.id);
    const same = before && !before.sequence && before.holds.get(device.id).does.id === does.id;
    if (before && !same) this.#end(before);
    const run = same ? before : this.#begin({ label, visitor });
    run.label = label;
    run.visitor = visitor;
    this.#until(run, Math.min(HOLD_MS, does.lastsMs?.(given) ?? HOLD_MS));
    this.#hold(run, device, does, given);
    this.#note(label, visitor);
    return this.state();
  }

  #runSequence(sequence, devices, visitor) {
    if (!sequence) return { refused: 'unknown_sequence' };
    const used = [...new Set(sequence.steps.map(({ device }) => device))];
    if (used.some((id) => !this.#gateway.reaches(devices.get(id)))) return { refused: 'nobody_listens' };
    for (const id of used) { const before = this.#runOf(id); if (before) this.#end(before); }
    const run = this.#begin({ label: sequence.name, visitor, sequence: sequence.id });
    this.#until(run, sequence.seconds * 1000);
    for (const { at, device: id, action, values } of sequence.steps) {
      const device = devices.get(id);
      const step = () => {
        if (action === 'stop') { this.#release(run, id); return; }
        const does = device.actions.find((each) => each.id === action);
        if (does.type === 'event') does.perform(this.#hands(device, values, (ms, then) => this.#scheduler.after(ms, then)));
        else this.#hold(run, device, does, values);
      };
      if (at > 0) run.waits.push(this.#scheduler.after(at * 1000, step)); else step();
    }
    this.#note(sequence.name, visitor);
    return this.state();
  }

  #begin({ label, visitor, sequence = null }) {
    const run = { id: `run-${this.#nextRun++}`, label, visitor, sequence, startedAt: this.#now(), endsAt: 0, holds: new Map(), waits: [], cancelEnd: null };
    this.#runs.set(run.id, run);
    return run;
  }

  #until(run, ms) {
    run.cancelEnd?.();
    run.endsAt = this.#now() + ms;
    run.cancelEnd = this.#scheduler.after(ms, () => this.#end(run));
  }

  #hold(run, device, does, values) {
    const held = run.holds.get(device.id);
    held?.quiet();
    if (held && held.does.id !== does.id) this.#rest(held);
    const waits = new Set();
    const hands = () => this.#hands(device, values, (ms, then) => {
      const cancel = this.#scheduler.after(ms, () => { waits.delete(cancel); then(); });
      waits.add(cancel);
    });
    const every = typeof does.everyMs === 'function' ? does.everyMs(values) : does.everyMs;
    const beat = () => {
      try { does.beat(hands()); } catch (error) {
        this.#logger.error('virtual_hardware.stopped_after_error', { device: device.id, error: error.message });
        this.#end(run);
      }
    };
    const cancel = every ? this.#scheduler.every(every, beat) : null;
    run.holds.set(device.id, { device, does, values, quiet: () => { cancel?.(); for (const stop of waits) stop(); waits.clear(); } });
    beat();
  }

  #rest({ device, does, values }) {
    does.rest?.(this.#hands(device, values, (ms, then) => this.#scheduler.after(ms, then)));
  }

  #release(run, deviceId) {
    const held = run.holds.get(deviceId);
    if (!held) return;
    run.holds.delete(deviceId);
    held.quiet();
    this.#rest(held);
  }

  #end(run) {
    if (!this.#runs.delete(run.id)) return;
    run.cancelEnd?.();
    for (const cancel of run.waits) cancel();
    for (const id of [...run.holds.keys()]) this.#release(run, id);
  }

  /** Stops one run, or everything, faults included. Stopping what has ended already is no error. */
  stop({ run: id = null, visitor = null } = {}) {
    if (id !== null) {
      const run = this.#runs.get(id);
      if (run) { this.#end(run); this.#note(`Stopped: ${run.label}`, visitor); }
      return this.state();
    }
    const busy = this.#runs.size + this.#faults.size;
    for (const run of [...this.#runs.values()]) this.#end(run);
    for (const each of [...this.#faults.keys()]) this.#mend(each);
    if (busy) this.#note('Stopped everything', visitor);
    return this.state();
  }

  #mend(deviceId) {
    const fault = this.#faults.get(deviceId);
    if (!fault) return;
    fault.cancel();
    this.#faults.delete(deviceId);
    fault.device.kind.breaks?.(fault.device, null);
  }

  /** Breaks a device in one of the ways its kind can break, or mends it with a null fault. */
  setFault({ device: deviceId, fault = null, visitor = null }) {
    const why = this.#refusal();
    if (why) return { refused: 'not_available', why };
    const device = this.#devices().get(deviceId);
    if (!device) return { refused: 'unknown_device' };
    if (fault !== null && !device.kind.faults.includes(fault)) return { refused: 'unknown_fault' };
    this.#mend(deviceId);
    if (fault) {
      this.#faults.set(deviceId, {
        id: fault, device, endsAt: this.#now() + HOLD_MS, cancel: this.#scheduler.after(HOLD_MS, () => this.#mend(deviceId)),
      });
      device.kind.breaks?.(device, fault);
    }
    this.#note(`${device.name}: ${fault ? FAULTS[fault].toLowerCase() : 'works again'}`, visitor);
    return this.state();
  }

  close() { this.stop(); }
}
