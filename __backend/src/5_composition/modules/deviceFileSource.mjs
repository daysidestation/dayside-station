/**
 * Builds an IDeviceFileSource from a device's `file_server` block in
 * devices.yml. The block's `provider` picks who serves the device's files:
 *
 *   file_server:              # X-plore WiFi file manager
 *     provider: xplore
 *     host: {device-address}
 *     port: {xplore-port}
 *
 *   file_server:              # the DaysideStation Android app
 *     provider: dayside-android
 *
 * `dayside-android` takes host, port and auth_ref from the device's
 * `content_control` block when that block is also `dayside-android` (the app
 * has one control port and one token per device); any of the three may be
 * given in `file_server` instead. The token comes from the household auth file
 * only, as for every other dayside-android capability.
 *
 * @module composition/modules/deviceFileSource
 */
import { XploreFileSource } from '#adapters/devices/XploreFileSource.mjs';
import { DaysideAndroidFileSource } from '#adapters/devices/DaysideAndroidFileSource.mjs';
import { resolveDaysideAndroidToken } from './daysideAndroidAuth.mjs';

const DEFAULT_FACTORIES = {
  xplore: (config, deps) => new XploreFileSource(config, deps),
  daysideAndroid: (config, deps) => new DaysideAndroidFileSource(config, deps),
};

/**
 * @param {Object} args
 * @param {string} args.deviceId
 * @param {Object} args.device - the device's devices.yml entry
 * @param {Object} [args.configService] - for the dayside-android token
 * @param {Object} args.httpClient - axios-shaped (get with config)
 * @param {Object} [args.logger]
 * @param {Object} [args.factories] - provider constructors, for tests
 * @returns {import('#apps/devices/ports/IDeviceFileSource.mjs').IDeviceFileSource|null}
 */
export function createDeviceFileSource({ deviceId, device, configService = null, httpClient, logger = console, factories = DEFAULT_FACTORIES }) {
  const config = device?.file_server;
  if (!config) return null;
  if (!httpClient) {
    logger.warn?.('deviceFileSource.noHttpClient', { deviceId });
    return null;
  }

  if (config.provider === 'xplore') {
    if (!config.host || !config.port) {
      logger.warn?.('deviceFileSource.incomplete', { deviceId, provider: config.provider });
      return null;
    }
    return factories.xplore({ host: config.host, port: config.port }, { httpClient, logger });
  }

  if (config.provider === 'dayside-android') {
    const content = device.content_control?.provider === 'dayside-android' ? device.content_control : {};
    const host = config.host || content.host;
    if (!host) {
      logger.warn?.('deviceFileSource.incomplete', { deviceId, provider: config.provider });
      return null;
    }
    return factories.daysideAndroid({
      host,
      port: config.port || content.port,
      token: resolveDaysideAndroidToken({
        configService,
        deviceId,
        config: { token: config.token, auth_ref: config.auth_ref || content.auth_ref },
        block: 'file_server',
        logger,
      }),
    }, { httpClient, logger });
  }

  logger.warn?.('deviceFileSource.unsupportedProvider', { deviceId, provider: config.provider ?? null });
  return null;
}

/**
 * The household's file source: built from the first device with a
 * `file_server` block (one device serves RetroArch's files today).
 *
 * @returns {import('#apps/devices/ports/IDeviceFileSource.mjs').IDeviceFileSource|null}
 */
export function findDeviceFileSource({ configService, httpClient, logger = console, factories = DEFAULT_FACTORIES }) {
  const devices = configService?.getHouseholdDevices?.()?.devices || {};
  const found = Object.entries(devices).find(([, device]) => device?.file_server);
  if (!found) return null;
  const [deviceId, device] = found;
  return createDeviceFileSource({ deviceId, device, configService, httpClient, logger, factories });
}

export default createDeviceFileSource;
