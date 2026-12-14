const transportActions = new Map([
  ['next', 'skipNext'], ['previous', 'skipPrev'],
  ['seek-forward', 'seekRel'], ['seek-back', 'seekRel'],
]);

const unsupported = { ok: false, refused: true, reason: 'unsupported_control' };
const invalid = { ok: false, refused: true, reason: 'invalid_control' };

/** Resolve only fleet destinations with a real playback address. */
export function createPhoneTargetAccess({ devices, colorOf, hubConfig, speakers, screens, fleet }) {
  async function phoneTargetAvailable(target) {
    const device = devices.get(target);
    if (!device) return false;
    const color = colorOf(target, device);
    if (color) {
      const config = await hubConfig?.();
      return !!config?.devices.some((lane) => lane.color.value === color && !!lane.mac);
    }
    return !!device.screenPath && device.hasCapability('contentControl');
  }

  async function phoneControl({ target, action, params = {}, dispatchId: commandId }) {
    const speaker = !!colorOf(target, devices.get(target));
    if (action === 'volume') {
      const { level } = params;
      if (!Number.isInteger(level) || level < 0 || level > 100) return invalid;
      if (speaker) return speakers?.config(target, { setting: 'volume', value: level, commandId }) ?? unsupported;
      const { result } = await fleet.volume(target, level, { viaLegacyRoute: false });
      return result ?? unsupported;
    }
    const transport = transportActions.get(action);
    if (!transport) return unsupported;
    const service = speaker ? speakers : screens;
    let value;
    if (transport === 'seekRel') {
      if (!Number.isFinite(params.seconds) || params.seconds <= 0) return invalid;
      value = action === 'seek-back' ? -params.seconds : params.seconds;
    }
    return service?.transport(target, { action: transport, commandId, ...(value !== undefined ? { value } : {}) }) ?? unsupported;
  }
  return { phoneTargetAvailable, phoneControl };
}
