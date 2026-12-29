import { useEffect } from 'react';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { createLearnCoachClient } from './learnCoachClient.js';

const send = (path, { method = 'GET', body } = {}) => DaysideAPI(path, body ?? {}, method);

/**
 * When the piano's own tablet starts, and each time its screen comes back on, it sends the lesson results it still
 * holds: a page whose screen goes off stops halfway. The station takes each result once, so a piece that is opened
 * meanwhile may send the same ones. Any other browser (`station` null) sends nothing.
 */
export function useResendPractice(station, { request = send, storage } = {}) {
  useEffect(() => {
    if (!station) return undefined;
    const logger = getLogger().child({ component: 'piano-learn-resend' });
    let client = null;
    const resend = async () => {
      if (client || document.visibilityState === 'hidden') return;
      try {
        // A new client each time: it reads what is held now, not what was held at the last look.
        client = createLearnCoachClient({ request, storage: storage ?? globalThis.localStorage, logger });
        const left = await client.resendAll();
        if (left) logger.warn('piano.learn.resend-left', { left });
      } catch (error) { logger.warn('piano.learn.resend-failed', { error: error.message }); }
      client = null;
    };
    resend();
    document.addEventListener('visibilitychange', resend);
    return () => { document.removeEventListener('visibilitychange', resend); client?.dispose(); };
  }, [station]); // eslint-disable-line react-hooks/exhaustive-deps -- the transport is chosen once
}
