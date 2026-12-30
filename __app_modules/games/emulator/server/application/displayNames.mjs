/**
 * The names people see for a member or a screen.
 *
 * @param {object} deps
 * @param {(memberId: string) => string} deps.personName
 * @param {(deviceId: string) => Promise<string|null>} deps.deviceName  the name somebody gave it, or null
 * @param {object} [deps.logger]
 */
export function createDisplayNames({ personName, deviceName, logger = null }) {
  return {
    /** @returns {string|null} null when nobody is meant */
    person: (id) => (id ? personName(id) : null),
    /** @returns {Promise<{ id: string, name: string }|null>} null when nobody would know the device by a name */
    async device(id) {
      if (!id) return null;
      let name = null;
      try { name = await deviceName(id); } catch (error) {
        logger?.warn?.('emulator.device_name_unavailable', { error: error.message });
      }
      if (!name && id.startsWith('browser:')) name = 'A browser';
      return name ? { id, name } : null;
    },
  };
}
