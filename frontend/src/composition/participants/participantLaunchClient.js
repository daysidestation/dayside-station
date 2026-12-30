import { buildHeaders, fromAnotherPerson } from '../../lib/api.mjs';
import { getLogger } from '../../lib/logging/Logger.js';
import { PARTICIPANT_LAUNCH_ROUTES } from '../../../../__capabilities/content-catalog/portable/participant-launch.mjs';

export function createParticipantLaunchClient(fetcher = (...args) => fetch(...args)) {
  async function request(operation, input) {
    const logger = getLogger();
    logger.info('participant-launch.request', { operation });
    try {
      const response = await fetcher(PARTICIPANT_LAUNCH_ROUTES.path(operation), {
        method: 'POST', headers: buildHeaders(localStorage.getItem('ds_token'), true), body: JSON.stringify(input),
      });
      if (response.status === 409) await fromAnotherPerson(response);
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.message || 'Launch request failed'), data, { status: response.status });
      logger.info('participant-launch.response', { operation, kind: data.kind });
      return data;
    } catch (error) {
      logger.warn('participant-launch.error', { operation, code: error.code, status: error.status });
      throw error;
    }
  }
  return {
    ...Object.fromEntries(['inspect', 'begin', 'resume'].map(operation => [operation, input => request(operation, input)])),
    /** An item experience finished: the launch API records it (CompleteLaunch). */
    complete: (launchId, result) => request('complete', { launch_id: launchId, result }),
  };
}
export const participantLaunchClient = createParticipantLaunchClient();
