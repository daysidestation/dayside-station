/** A remote's volume step when the device does not say how many notches it has. */
export const VOLUME_STEP_PERCENT = 5;

/**
 * The level one step from a reading: one hardware notch when the device reports
 * its index and range (the level that lands on that notch, given that the
 * device maps a percentage onto its notches rounding down), else
 * VOLUME_STEP_PERCENT. Always 0..100.
 * @param {{level:number, appliedIndex?:number, maxIndex?:number}} reading
 * @param {1|-1} direction
 * @returns {number}
 */
export function stepVolumeLevel(reading, direction) {
  const { appliedIndex, maxIndex } = reading;
  if (Number.isInteger(appliedIndex) && Number.isInteger(maxIndex) && maxIndex > 0) {
    const index = Math.max(0, Math.min(maxIndex, appliedIndex + direction));
    return Math.min(100, Math.ceil((index * 100) / maxIndex));
  }
  const level = Math.round(Number(reading.level)) + direction * VOLUME_STEP_PERCENT;
  return Math.max(0, Math.min(100, level));
}

export class DeviceFleetControlService {
  #devices; #configuration; #calls; #volumeBoosts; #scheduler; #boostTimers; #logger; #activities; #sessions; #newCommandId;
  /**
   * @param {object} deps
   * @param {{ savingControlsOf: (deviceId: string) => { activityId: string, action: string }[] }|null} [deps.activities]
   * @param {object|null} [deps.sessions]  SessionControlService. With `activities`: what is on a screen is saved before it is turned off
   */
  constructor({ devices, configuration, callControl, volumeBoosts = null, scheduler = null, logger = console, activities = null, sessions = null, newCommandId }) {
    this.#activities = activities; this.#sessions = sessions; this.#newCommandId = newCommandId;
    this.#devices = devices; this.#configuration = configuration; this.#calls = callControl;
    this.#volumeBoosts = volumeBoosts; this.#scheduler = scheduler;
    this.#boostTimers = new Map(); this.#logger = logger;
  }
  configuration(householdId) { return this.#configuration.householdDevices(householdId); }
  /** The settings one page runs with: a device's, or a further screen's of a device. */
  pageConfiguration(id, householdId) { return this.#configuration.device(id, householdId); }
  list() { return this.#devices.listDevices(); }
  async state(deviceId) {
    const device = this.#devices.get(deviceId);
    return device ? { kind: 'ok', state: await device.getState() } : { kind: 'not_found' };
  }
  async healAudioBridge({ force, deviceId }) {
    const ids = deviceId ? [deviceId] : this.#devices.listDeviceIds();
    const healed = [];
    for (const id of ids) {
      const device = this.#devices.get(id);
      if (!device) continue;
      const result = await device.healAudioBridge({ force });
      if (result && result.supported === false) continue;
      healed.push({ deviceId: id, ...result });
    }
    const ok = healed.every(result => result.ok !== false);
    this.#logger.info?.('device.router.heal-audio-bridge', { count: healed.length, force });
    return { ok, healed, ...(healed.length ? {} : { reason: 'no-eligible-devices' }) };
  }
  async powerOn(deviceId, display) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    this.#logger.info?.('device.router.powerOn', { deviceId, display });
    return { kind: 'ok', result: await device.powerOn(display) };
  }
  /**
   * @param {object} options
   * @param {string} [options.place]  the address of the one screen that goes off, when only what is on it is to be saved
   * @param {() => Promise<object>} [options.by]  how it goes off, when not by the device's power control
   */
  async powerOff(deviceId, { display, force, place, by }) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    if (this.#calls.hasActive(deviceId) && !force) {
      this.#logger.info?.('device.router.powerOff.blocked', { deviceId, reason: 'active-videocall' });
      return { kind: 'busy' };
    }
    if (force && this.#calls.hasActive(deviceId)) {
      this.#logger.info?.('device.router.powerOff.forced', { deviceId });
      await this.#calls.forceEnd(deviceId);
    }
    this.#logger.info?.('device.router.powerOff', { deviceId, display });
    return { kind: 'ok', result: await this.#turnOff(deviceId, device, display, { place, by }) };
  }
  /** Off, once the screen has saved what it is asked to (a game), or has had its time for that (`saves`, SessionControlService). */
  async #turnOff(deviceId, device, display, { place = deviceId, by = () => device.powerOff(display) } = {}) {
    for (const control of this.#activities?.savingControlsOf(place) ?? []) {
      try {
        const answer = await this.#sessions.activity(place, { ...control, commandId: this.#newCommandId(), saves: true });
        this.#logger[answer?.ok ? 'info' : 'warn']?.('device.router.powerOff.saved', { deviceId, action: control.action, ok: answer?.ok === true, code: answer?.code });
      } catch (error) {
        this.#logger.warn?.('device.router.powerOff.saved', { deviceId, action: control.action, ok: false, error: error?.message });
      }
    }
    return by();
  }
  /**
   * Power on when off, off when on, decided here from the device's own power
   * state (a remote's power button never guesses). No power adapter toggles
   * by itself, so the state is read and the matching on/off is run; an
   * unreadable or unknown state turns it on. Turning off keeps /off's guard:
   * an active video call answers `busy`. `action` says which one ran.
   */
  async toggle(deviceId, display) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    let on = false;
    try {
      const power = (await device.getState())?.power;
      const state = display ? power?.displays?.[display] : power?.state;
      on = state === 'on';
    } catch (error) {
      this.#logger.warn?.('device.router.toggle.stateUnread', { deviceId, error: error?.message });
    }
    if (on && this.#calls?.hasActive?.(deviceId)) {
      this.#logger.info?.('device.router.toggle.blocked', { deviceId, reason: 'active-videocall' });
      return { kind: 'busy' };
    }
    const action = on ? 'off' : 'on';
    this.#logger.info?.('device.router.toggle', { deviceId, display, action });
    const result = on ? await this.#turnOff(deviceId, device, display) : await device.powerOn(display);
    return { kind: 'ok', result: { ...result, action } };
  }
  async reboot(deviceId) {
    this.#logger.info?.('device.router.reboot.start', { deviceId });
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    const result = await device.reboot();
    this.#logger.info?.('device.router.reboot.complete', { deviceId, ok: result.ok });
    return { kind: 'ok', result };
  }
  /**
   * The everyday volume ceiling for a device, and where it came from. A live
   * boost window raises it; the device's own boost_max is the hard limit that
   * neither this nor a boost may exceed (Device.setVolume enforces that too).
   * @returns {{ceiling:number|null, source:'boost'|'cap'|'ungoverned', until?:number}}
   */
  #volumeCeiling(deviceId, device) {
    const { cap, boostMax } = device.volumePolicy ?? { cap: null, boostMax: null };
    const boost = this.#volumeBoosts?.get(deviceId) ?? null;
    if (boost) {
      const ceiling = boostMax === null ? boost.ceiling : Math.min(boost.ceiling, boostMax);
      return { ceiling, source: 'boost', until: boost.until };
    }
    return cap === null
      ? { ceiling: null, source: 'ungoverned' }
      : { ceiling: cap, source: 'cap' };
  }

  /**
   * Set the hardware level under the cap. `viaLegacyRoute: false` marks an
   * in-process caller (the Home Line volume hold), which is not the deprecated
   * route and must not log as one.
   */
  async volume(deviceId, level, { viaLegacyRoute = true } = {}) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    if (!device.hasCapability('volume')) return { kind: 'unsupported' };

    // '+' / '-': one hardware notch from the level the device reports now (a
    // remote's Vol + / Vol −). Resolved to a number here, so the cap below
    // applies to a step as to any level. A device whose level cannot be read
    // cannot step.
    const step = level === '+' ? 1 : level === '-' ? -1 : 0;
    // A volume control with its own step (a TV through Home Assistant) moves
    // one of the TV's notches; the level need not be known, which it is not
    // while the TV is off. The device keeps the ceiling on the way up.
    if (step && device.stepsVolumeNatively) {
      const { ceiling, source } = this.#volumeCeiling(deviceId, device);
      this.#logger.info?.('device.router.volume.step', {
        deviceId, direction: step, ceilingSource: source, ...(ceiling !== null && { ceiling }),
      });
      return { kind: 'ok', result: await device.stepVolume(step, { ceiling }) };
    }
    if (step) {
      const reading = await device.getVolume();
      if (!reading?.ok || !Number.isFinite(Number(reading.level))) {
        this.#logger.warn?.('device.router.volume.stepUnread', { deviceId, error: reading?.error ?? null });
        return { kind: 'ok', result: { ok: false, error: reading?.error || 'The volume cannot be read, so it cannot step' } };
      }
      level = stepVolumeLevel(reading, step);
    }

    // Deprecation is about the ROUTE, so it belongs after the checks that decide
    // whether anything happens at all. Emitted first, it was the only volume
    // event an unsupported device produced — which read as "the volume was set,
    // via a legacy path" when in fact nothing was. A step is not the deprecated
    // use (setting a level outright); the session route has no hardware step.
    if (viaLegacyRoute && !step) {
      this.#logger.warn?.('device.volume.deprecated', { deviceId,
        note: 'Use PUT /api/v1/device/:id/session/volume instead' });
    }

    const { ceiling, source, until } = this.#volumeCeiling(deviceId, device);
    const requested = level;
    if (ceiling !== null && level > ceiling) level = ceiling;
    const capped = level !== requested;

    this.#logger.info?.('device.router.volume', {
      deviceId, level, ceilingSource: source,
      ...(ceiling !== null && { ceiling }),
      ...(until && { boostUntil: new Date(until).toISOString() }),
      ...(capped && { requested, capped: true }),
    });
    return { kind: 'ok', result: await device.setVolume(level), ...(capped && { capped: true, requested, level }) };
  }

  /** Current hardware level plus the policy governing it. `relativeSteps`: it steps by itself, so a step needs no known level. */
  async volumeState(deviceId) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    if (!device.hasCapability('volume')) return { kind: 'unsupported' };
    const { ceiling, source, until } = this.#volumeCeiling(deviceId, device);
    const reading = await device.getVolume();
    return { kind: 'ok', result: {
      ...reading,
      ...(device.stepsVolumeNatively && { relativeSteps: true }),
      ceiling, ceilingSource: source,
      ...(until && { boostUntil: new Date(until).toISOString() }),
    } };
  }

  /**
   * Open a time-boxed window allowing this device above its everyday cap, and
   * apply the boosted level immediately. On expiry the cap is re-applied, so the
   * override genuinely ends rather than merely stopping being renewed.
   */
  async boostVolume(deviceId, { level, minutes }) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    if (!device.hasCapability('volume')) return { kind: 'unsupported' };
    if (!this.#volumeBoosts) return { kind: 'unsupported' };

    const { cap, boostMax } = device.volumePolicy ?? { cap: null, boostMax: null };
    if (cap === null) return { kind: 'ungoverned' };

    const requested = level;
    const ceiling = boostMax === null ? level : Math.min(level, boostMax);
    const entry = this.#volumeBoosts.set(deviceId, ceiling, minutes);

    this.#logger.warn?.('device.volume.boost', {
      deviceId, ceiling, minutes, cap, boostMax,
      until: new Date(entry.until).toISOString(),
      ...(ceiling !== requested && { requested, capped: true }),
    });

    const result = await device.setVolume(ceiling);
    this.#scheduleBoostExpiry(deviceId, device, entry, cap);
    return { kind: 'ok', result: {
      ...result, ceiling, cap, boostMax,
      until: new Date(entry.until).toISOString(),
      ...(ceiling !== requested && { requested, capped: true }),
    } };
  }

  /** Drop a boost window early and return the device to its cap. */
  async clearVolumeBoost(deviceId) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    if (!this.#volumeBoosts) return { kind: 'unsupported' };
    this.#volumeBoosts.clear(deviceId);
    this.#boostTimers.get(deviceId)?.();
    this.#boostTimers.delete(deviceId);
    const { cap } = device.volumePolicy ?? { cap: null };
    this.#logger.info?.('device.volume.boost.cleared', { deviceId, restoredTo: cap });
    if (cap === null) return { kind: 'ok', result: { ok: true, cleared: true } };
    return { kind: 'ok', result: { ...(await device.setVolume(cap)), cleared: true, restoredTo: cap } };
  }

  #scheduleBoostExpiry(deviceId, device, entry, cap) {
    // A replaced window must not be reverted by the timer it superseded.
    this.#boostTimers.get(deviceId)?.();
    this.#boostTimers.delete(deviceId);
    if (!this.#scheduler?.after) return;

    const delay = Math.max(0, entry.until - Date.now());
    const cancel = this.#scheduler.after(delay, async () => {
      this.#boostTimers.delete(deviceId);
      // Only revert if the window really is over. A boost renewed between the
      // timer firing and this check is still live and must be left alone.
      if (this.#volumeBoosts?.get(deviceId)) return;
      this.#logger.info?.('device.volume.boost.expired', { deviceId, restoredTo: cap });
      try {
        await device.setVolume(cap);
      } catch (error) {
        this.#logger.warn?.('device.volume.boost.restore-failed', { deviceId, error: error.message });
      }
    });
    this.#boostTimers.set(deviceId, cancel);
  }
  async audio(deviceId, audioDevice) {
    const device = this.#devices.get(deviceId); if (!device) return { kind: 'not_found' };
    if (!device.hasCapability('audioDevice')) return { kind: 'unsupported' };
    this.#logger.info?.('device.router.audio', { deviceId, audioDevice });
    return { kind: 'ok', result: await device.setAudioDevice(audioDevice) };
  }
}
