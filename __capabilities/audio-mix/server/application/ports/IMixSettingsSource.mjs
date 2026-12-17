/**
 * IMixSettingsSource — a device's effective mix settings from config
 * (defaults, locks, curve, step, phoneVolume; see domain/MixPolicy.mjs).
 *
 * `known` is false for any id that is not a configured device: such ids
 * get no mix state (planning ruling 11). `configured` is true when the
 * device's config has a `mix:` block; a known device without one has a mix
 * only after a running app declares a surface on it.
 *
 * @interface
 */
export class IMixSettingsSource {
  /**
   * @returns {{known: boolean, configured: boolean, settings: {defaults: object, locks: string[], rangeDb: number, step: number, phoneVolume: 'master'|'output'}}}
   */
  forDevice(_deviceId) { throw new Error('IMixSettingsSource.forDevice must be implemented'); }
}

export default IMixSettingsSource;
