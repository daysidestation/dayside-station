import { DaysideAPI, daysideApiResponse } from '../../../lib/api.mjs';

const base = deviceId => `/api/v1/admin/household/devices/${encodeURIComponent(deviceId)}/console`;

async function jsonRequest(request) {
  try {
    return await request;
  } catch (error) {
    const jsonSuffix = / - (\{.*\})$/.exec(error?.message || '');
    if (jsonSuffix) {
      try {
        const body = JSON.parse(jsonSuffix[1]);
        if (body?.error) {
          const safeError = new Error(body.error);
          safeError.status = error.status;
          safeError.code = body.code;
          throw safeError;
        }
      } catch (parseError) {
        if (parseError?.code || parseError?.status) throw parseError;
      }
    }
    throw error;
  }
}

export const deviceConsoleApi = {
  status: (deviceId, { signal } = {}) => jsonRequest(DaysideAPI(`${base(deviceId)}/status`, {}, 'GET', { signal })),
  settings: (deviceId, { signal } = {}) => jsonRequest(DaysideAPI(`${base(deviceId)}/settings`, {}, 'GET', { signal })),
  action: (deviceId, action, params = {}) => jsonRequest(DaysideAPI(
    `${base(deviceId)}/actions/${encodeURIComponent(action)}`,
    params,
    'POST',
  )),
  updateSetting: (deviceId, key, value) => jsonRequest(DaysideAPI(
    `${base(deviceId)}/settings/${encodeURIComponent(key)}`,
    { value },
    'PUT',
  )),
  // The session player: one experience unlocked for one household member.
  session: (deviceId, { signal } = {}) => jsonRequest(DaysideAPI(`${base(deviceId)}/session`, {}, 'GET', { signal })),
  startSession: (deviceId, session) => jsonRequest(DaysideAPI(`${base(deviceId)}/session`, session, 'POST')),
  endSession: deviceId => jsonRequest(DaysideAPI(`${base(deviceId)}/session/end`, {}, 'POST')),
  /** What the screen is playing (a cast): the device session snapshot, null when nothing is. */
  playback: (deviceId, { signal } = {}) => DaysideAPI(`/api/v1/device/${encodeURIComponent(deviceId)}/session`, {}, 'GET', { signal }),
  /** The household roster with each member's profile (`type`, `display_name`). */
  householdMembers: ({ signal } = {}) => DaysideAPI('/api/v1/admin/household', {}, 'GET', { signal })
    .then(result => (Array.isArray(result?.members) ? result.members : [])),
  /** The emulator library the tablet's games come from: `{ systems, games: [{ id, system, title }] }`. */
  gameLibrary: ({ signal } = {}) => DaysideAPI('/api/v1/emulator/library', {}, 'GET', { signal }),
  async screenshot(deviceId, { signal } = {}) {
    const response = await daysideApiResponse(`${base(deviceId)}/screenshot`, { signal });
    if (!response.ok) {
      let message = `Screenshot failed (${response.status})`;
      try {
        const body = await response.json();
        if (body?.error) message = body.error;
      } catch { /* response was not JSON */ }
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return {
      blob: await response.blob(),
      capturedAt: response.headers.get('X-Captured-At') || new Date().toISOString(),
    };
  },
};

export default deviceConsoleApi;
