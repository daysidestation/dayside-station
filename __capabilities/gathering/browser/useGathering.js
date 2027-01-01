import { useEffect, useState } from 'react';
import { useWebSocketSubscription } from '#frontend/hooks/useWebSocket.js';
import { createGatheringDesk, START } from './gatheringDesk.js';

export { startGathering } from './gatheringDesk.js';

export const GATHERING_TOPIC = 'gathering';
/** How often a gathering is read again, whatever the live topic says. */
export const GATHERING_POLL_MS = 5_000;

/**
 * Follows one gathering: `{ gathering, view, act, connected, status, refused }`, and what else a screen may ask of it (see
 * gatheringDesk.js). `gathering` is the whole snapshot as this screen may see it, and `view` is what is open in it, as
 * its app describes it. Nothing here throws: an answer has `error` and `message` after a refusal.
 *
 * The options are those of the first render. Use a `key` to follow another gathering.
 *
 * @param {{id: string, as?: Object, screenId?: string}} options  see `createGatheringDesk`
 */
export function useGathering(options) {
  const [state, setState] = useState(START);
  const [{ id, read, ...desk }] = useState(() => createGatheringDesk({ ...options, tell: next => setState(next) }));
  useEffect(() => {
    void read();
    const timer = setInterval(read, GATHERING_POLL_MS);
    return () => clearInterval(timer);
  }, [read]);
  useWebSocketSubscription(GATHERING_TOPIC, message => { if (message?.id === id) void read(); }, [id, read]);
  return { ...state, ...desk, view: state.gathering?.activity?.view ?? null };
}
