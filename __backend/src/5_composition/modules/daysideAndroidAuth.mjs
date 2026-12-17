import { androidCredentialSource } from '#adapters/devices/androidCredentials.mjs';
/**
 * The DaysideStation Android app's token for one device.
 *
 * The household auth file named by `auth_ref` holds an entry per device id,
 * `{ <deviceId>: { host, token } }`, and that file is the only source. A token
 * written into devices.yml (ordinary config, edited from the Admin console and
 * shown in editors) is ignored, and the warning names the device and the
 * block, never the value.
 *
 * @param {Object} args
 * @param {Object} args.configService - provides getHouseholdAuth(name)
 * @param {string} args.deviceId
 * @param {{auth_ref?: string, token?: string}} args.config - the block naming the auth file
 * @param {string} [args.block] - the devices.yml block, for the warning
 * @param {Object} [args.logger]
 * @returns {Function|string} live credential source, or '' when there is none
 */
export function resolveDaysideAndroidToken({ configService, deviceId, config = {}, block = 'content_control', logger = console }) {
  if (config.token) logger.warn?.('deviceFactory.inlineTokenIgnored', { deviceId, block });
  if (!config.auth_ref || !configService) return '';
  const token = androidCredentialSource(configService, config.auth_ref, deviceId);
  if (!token.read()) logger.warn?.('deviceFactory.noAuthToken', { auth_ref: config.auth_ref, deviceId });
  return token;
}

export default resolveDaysideAndroidToken;
