import { useEffect } from 'react';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { createLearnCoachClient } from './learnCoachClient.js';

const send = (path, { method = 'GET', body } = {}) => DaysideAPI(path, body ?? {}, method);

/**
 * When the piano's own tablet starts, it sends the lesson results it still holds. The station takes each result once,
 * so a piece that is opened meanwhile may send the same ones. Any other browser (`station` null) sends nothing.
 */
export function useResendPractice(station, { request = send, storage } = {}) {
  useEffect(() => {
    if (!station) return undefined;
    const logger = getLogger().child({ component: 'piano-learn-resend' });
    let client;
    try {
      client = createLearnCoachClient({ request, storage: storage ?? globalThis.localStorage, logger });
      client.resendAll().then((left) => { if (left) logger.warn('piano.learn.resend-left', { left }); },
        (error) => logger.warn('piano.learn.resend-failed', { error: error.message }));
    } catch (error) { logger.warn('piano.learn.resend-failed', { error: error.message }); }
    return () => client?.dispose();
  }, [station]); // eslint-disable-line react-hooks/exhaustive-deps -- the transport is chosen once
}
