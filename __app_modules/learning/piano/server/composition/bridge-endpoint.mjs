import { androidCredentialSource } from '#adapters/devices/androidCredentials.mjs';
/**
 * Where the piano backend reaches the tablet's MIDI bridge: the DaysideStation
 * Android app's control API.
 *
 * It reads the tablet's `content_control` block in devices.yml (provider
 * `dayside-android`): its host and control port, the lifeline port
 * (`lifeline_port`, default control port + 1) and the token from the household
 * auth file named by `auth_ref`, keyed by the device id. The token goes in the
 * `X-Dayside-Token` header only; it is never part of a URL or a log line.
 *
 * @module piano/composition/bridge-endpoint
 */

export const DAYSIDE_ANDROID = 'dayside-android';
const DEFAULT_CONTROL_PORT = 8780;
const TOKEN_HEADER = 'X-Dayside-Token';

/**
 * @param {Object} opts
 * @param {string} opts.deviceId - the tablet's device id in devices.yml
 * @param {Object} [opts.configService] - getDeviceConfig, getHouseholdAuth
 * @param {Object} [opts.logger]
 * @param {string} [opts.event] - prefix for the misconfiguration log line
 * @returns {null | {provider: string, httpBase: string, wsUrl: string, headers: Object, lifelineBase: string}}
 *   null when the tablet cannot be reached with what is configured (logged as an error)
 */
export function resolvePianoBridgeEndpoint({ deviceId, configService = null, logger = console, event = 'piano-bridge' }) {
  const control = configService?.getDeviceConfig?.(deviceId)?.content_control;
  // The bridge and the kiosk are one app; a tablet whose content control names
  // another provider has no control API to reach.
  if (control?.provider !== DAYSIDE_ANDROID || !control.host) {
    logger.error?.(`${event}.provider-mismatch`, {
      deviceId, contentProvider: control?.provider ?? null, hasHost: !!control?.host,
    });
    return null;
  }
  if (control.token) logger.warn?.(`${event}.inline-token-ignored`, { deviceId });
  const token = androidCredentialSource(configService, control.auth_ref, deviceId);
  if (!token.read()) {
    logger.error?.(`${event}.no-token`, { deviceId, authRef: control.auth_ref ?? null });
    if (!control.auth_ref) return null;
  }
  const port = Number(control.port) || DEFAULT_CONTROL_PORT;
  const lifelinePort = Number(control.lifeline_port) || port + 1;
  const headers = recovery => ({
    get [TOKEN_HEADER]() {
      token.refresh().catch(() => {});
      const value = token.read(recovery);
      if (!value) throw Object.assign(new Error('Android enrollment pending'), { unauthorized: true });
      return value;
    },
  });
  return {
    provider: DAYSIDE_ANDROID,
    httpBase: `http://${control.host}:${port}`,
    wsUrl: `ws://${control.host}:${port}/`,
    headers: headers(false),
    recoveryHeaders: headers(true),
    lifelineBase: `http://${control.host}:${lifelinePort}`,
  };
}
