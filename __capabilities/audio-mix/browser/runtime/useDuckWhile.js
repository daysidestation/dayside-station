import { useEffect } from 'react';
import { getDuckManager } from './ducks.js';

/** A duck lifts by itself in case nobody ends it. This one is renewed for as long as its reason lasts. */
const RENEW_MS = 2_500, LASTS_MS = 5_000;

/** Everything that plays, except effects, dips to `factor` while `active`, such as while someone on a call talks. */
export function useDuckWhile(active, factor = 0.35) {
  useEffect(() => {
    if (!active) return undefined;
    const ducks = getDuckManager();
    const id = ducks.start({ factor, durationMs: LASTS_MS });
    const renewing = setInterval(() => ducks.retime(id, LASTS_MS), RENEW_MS);
    return () => { clearInterval(renewing); ducks.end(id); };
  }, [active, factor]);
}
