import { androidCredentialSource } from '#adapters/devices/androidCredentials.mjs';
import { DaysideAndroidRestClient } from '#adapters/devices/DaysideAndroidRestClient.mjs';
import { DaysideAndroidArcadeKioskClient } from '../adapters/devices/DaysideAndroidArcadeKioskClient.mjs';

export const DAYSIDE_ANDROID_PROVIDER = 'dayside-android';

/**
 * The control API client for one device on the Android kiosk app: its control
 * address from `content_control`, its token from the household auth file
 * (`{ <deviceId>: { token } }`, named by `auth_ref`). A token written into
 * devices.yml is ignored.
 *
 * @param {Object} [options.clientOptions] - extra DaysideAndroidRestClient config
 * @returns {DaysideAndroidRestClient|null} null when the device has no
 *   address to call or there is no http client
 */
export function createDaysideAndroidRestClient({ deviceId, control = {}, configService, httpClient, logger = console, clientOptions = {} }) {
  if (!control.host || !httpClient) return null;
  if (control.token) logger.warn?.('arcade.kiosk.inline_token_ignored', { deviceId });
  const token = androidCredentialSource(configService, control.auth_ref, deviceId);
  return new DaysideAndroidRestClient(
    { host: control.host, port: control.port, token: token || '', ...clientOptions },
    { httpClient, logger },
  );
}

/**
 * The kiosk client for one arcade device: the Android kiosk app's client, with
 * the per-device token from the household auth file (`{ <deviceId>: { token } }`).
 *
 * @returns {DaysideAndroidArcadeKioskClient|null} null when the device is not on the
 *   Android kiosk app or has no address to call
 */
export function createArcadeKioskClient({ deviceId, control = {}, configService, httpClient, logger = console }) {
  const restClient = control.provider === DAYSIDE_ANDROID_PROVIDER
    ? createDaysideAndroidRestClient({ deviceId, control, configService, httpClient, logger })
    : null;
  if (!restClient) {
    logger.warn?.('arcade.kiosk.unconfigured', { deviceId, provider: control.provider ?? null });
    return null;
  }
  return new DaysideAndroidArcadeKioskClient({ restClient });
}
