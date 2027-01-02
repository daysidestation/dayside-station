import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INVITATION_POLL_MS } from '../../portable/invitations.mjs';
import { createInvitationsApi } from './invitationsApi.js';

const NOTHING = Object.freeze({ screens: [], incoming: null, outgoing: null, waiting: 0 });

/**
 * This screen's side of the invitations: it checks in every second (`hello`), which is how the other screens know it is
 * on and who is there, and how an invitation sent to it arrives. `view` is what the last check-in answered.
 * `ok` is false while the station cannot be reached, so a screen does not claim anything it cannot know.
 */
export function useScreenInvitations({ screenId, player = null, title = null, enabled = true, api: apiProp = null, pollMs = INVITATION_POLL_MS } = {}) {
  const api = useMemo(() => apiProp ?? createInvitationsApi(), [apiProp]);
  const [view, setView] = useState(NOTHING);
  const [ok, setOk] = useState(false);
  const playerRef = useRef(player);
  playerRef.current = player;
  const playerKey = player ? `${player.id}|${player.name}` : '';

  const check = useCallback(async () => {
    if (!screenId) return null;
    const answer = await api.hello({ screenId, player: playerRef.current, title });
    if (answer.view) { setView(answer.view); setOk(true); } else setOk(false);
    return answer.view ?? null;
  }, [api, screenId, title]);

  useEffect(() => {
    if (!enabled || !screenId) return undefined;
    check();
    const timer = setInterval(check, pollMs);
    return () => clearInterval(timer);
  }, [check, enabled, pollMs, screenId]);
  // Who is there changed: say so now rather than at the next check.
  useEffect(() => { if (enabled && screenId) check(); }, [check, enabled, playerKey, screenId]);

  return { view, ok, check, api };
}
