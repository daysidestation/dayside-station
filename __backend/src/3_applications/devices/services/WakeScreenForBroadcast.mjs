/**
 * Powers and foregrounds an already-mounted screen without reloading its content.
 * A screen that was off starts at its default volume, set before this answers (WakeVolume).
 */
export class WakeScreenForBroadcast {
  constructor({ devices, wakeVolume }) {
    this.devices = devices;
    this.wakeVolume = wakeVolume;
  }

  async execute({ target, prepareOnly = false } = {}) {
    const device = target ? this.devices.get(target) : null;
    if (!device) return { ok: false, error: `unknown target: ${target}` };
    const { power, volume } = prepareOnly
      ? { power: { ok: true, skipped: true } }
      : await this.wakeVolume.wake(target, () => device.powerOn());
    // Side by side, so the level costs the wake no time of its own.
    const [foreground] = await Promise.all([
      device.prepareForContent({ skipCameraCheck: true, profile: 'broadcast' }), volume,
    ]);
    return { ok: power?.ok !== false && foreground?.ok !== false, power, foreground };
  }
}

export default WakeScreenForBroadcast;
