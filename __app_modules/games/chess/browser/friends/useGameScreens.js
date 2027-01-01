import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createLiveChessApi } from '../liveChessApi.js';
import { liveChessLogger } from '../useLiveChess.js';

/** How often the screens are read again while somebody waits for one, and otherwise. */
const WAITING_POLL_MS = 2_000;
const POLL_MS = 15_000;

/**
 * The screens of the house and how one game stands on each: `{ id, name, state }`, where `state` is 'opening', 'open',
 * 'failed' (it did not open) or null. A screen this page asked for can also be 'asking', while the station looks
 * whether it is free, or 'busy', when it is in use and nobody has said yet to replace that.
 *
 * `chosen` is the screen last asked for here. A failure is only told where it was asked for, so that a page opened later
 * does not begin with it.
 */
export function useGameScreens(gameId, { waiting }) {
  const api = useMemo(() => createLiveChessApi(), []);
  const [screens, setScreens] = useState([]);
  const [asked, setAsked] = useState({ id: null, state: null });

  // Counts the presses and their answers. A read begun before the latest of them knows less than the page does.
  const turn = useRef(0);

  const read = useCallback(async () => {
    const begun = turn.current;
    const answer = await api.screens(gameId);
    if (begun === turn.current && Array.isArray(answer.screens)) setScreens(answer.screens);
  }, [api, gameId]);
  const quick = waiting || screens.some(({ state }) => state === 'opening');
  useEffect(() => {
    void read();
    const timer = setInterval(read, quick ? WAITING_POLL_MS : POLL_MS);
    return () => clearInterval(timer);
  }, [quick, read]);

  const show = useCallback(async (id, { replace = false } = {}) => {
    liveChessLogger().info('chess.screen.asked', { gameId, screenId: id, replace });
    turn.current += 1;
    setAsked({ id, state: 'asking' });
    const { screens: rows, error } = await api.showOn(gameId, { screenId: id, ...(replace && { replace }) });
    turn.current += 1;
    if (rows) setScreens(rows);
    const refused = error === 'screen_busy' ? 'busy' : 'failed';
    if (error) liveChessLogger().info('chess.screen.refused', { gameId, screenId: id, error });
    setAsked((now) => (now.id === id ? { id, state: error ? refused : null } : now));
  }, [api, gameId]);
  const drop = useCallback(() => setAsked((now) => (now.state === 'busy' ? { id: null, state: null } : now)), []);

  const rows = screens.map(({ id, name, state }) => {
    if (id === asked.id) return { id, name, state: asked.state ?? state };
    return { id, name, state: state === 'failed' ? null : state };
  });
  return { screens: rows, chosen: rows.find(({ id }) => id === asked.id) ?? rows.find(({ state }) => state === 'opening' || state === 'open') ?? null, show, drop };
}
