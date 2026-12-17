/**
 * HouseholdMixSettings — a device's effective mix settings from household
 * config: `audio/mix.yml` (registry key `audio-mix`) and the device's entry
 * in devices.yml. Ids not in devices.yml are unknown (no mix state).
 */
import { effectiveMixSettings } from '../domain/MixPolicy.mjs';
import { IMixSettingsSource } from '../application/ports/IMixSettingsSource.mjs';

export class HouseholdMixSettings extends IMixSettingsSource {
  #configService;
  #householdId;

  /** @param {{configService: object, householdId?: string|null}} deps */
  constructor({ configService, householdId = null } = {}) {
    super();
    if (!configService) throw new Error('HouseholdMixSettings requires a configService');
    this.#configService = configService;
    this.#householdId = householdId;
  }

  forDevice(deviceId) {
    const household = this.#configService.getHouseholdAppConfig(this.#householdId, 'audio-mix') ?? null;
    const devices = this.#configService.getHouseholdDevices(this.#householdId)?.devices ?? {};
    const device = typeof deviceId === 'string' && Object.hasOwn(devices, deviceId) ? devices[deviceId] : null;
    const known = device !== null && typeof device === 'object';
    return { known, settings: effectiveMixSettings({ household, device: known ? device : null }) };
  }
}

export default HouseholdMixSettings;
