/**
 * IMixSettingsSource — a device's effective mix settings from config
 * (defaults, locks, curve, step, phoneVolume; see domain/MixPolicy.mjs).
 *
 * `known` is false for any id that is not a configured device: such ids
 * get no mix state (planning ruling 11).
 *
 * @interface
 */
export class IMixSettingsSource {
  /**
   * @returns {{known: boolean, settings: {defaults: object, locks: string[], rangeDb: number, step: number, phoneVolume: 'master'|'output'}}}
   */
  forDevice(_deviceId) { throw new Error('IMixSettingsSource.forDevice must be implemented'); }
}

export default IMixSettingsSource;
