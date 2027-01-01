import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { dissolveGathering, startGathering } from '../../../../../__capabilities/gathering/browser/public.mjs';
import { liveChessLogger } from '../useLiveChess.js';

/** What the station calls an offer that nobody can take up any more. */
const OFFER_IS_OVER = new Set(['offer_gone', 'offer_taken']);

/**
 * Starts a gathering of the host of an offered game, who is at the piano, and of `me`, who takes the game up. Both keep
 * their places in it when the game is over. Answers `{ id }`, or `{ error, message }` and then leaves nothing behind.
 */
async function startTogether({ id: gameId, host }, me) {
  const desk = await startGathering(me);
  if (desk.error) return desk;
  const steps = [
    () => desk.openActivity('chess', { gameId }),
    ({ gathering: { activity, you } }) => desk.takePart(activity.id, 'guest', you.attendeeId),
    // The piano's own screen, which then keeps this place when it comes in by itself.
    () => desk.bring({ person: host.id, name: host.name }, host.deviceId ?? `piano-${host.id}`),
    ({ gathering: { activity, you } }) => desk.takePart(activity.id, 'host', you.attendeeId),
  ];
  let answer;
  for (const step of steps) {
    answer = await step(answer);
    if (!answer.error) continue;
    void dissolveGathering(desk);
    return answer;
  }
  return { id: desk.id };
}

/**
 * `stay(game, me)` starts one and goes to its page. `refusalFor(id)` is
 * `{ text, retry, gone }` after it did not start, as with a join, until the next one or `clear()`.
 */
export function useStayTogether() {
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState(null);
  const busy = useRef(false);
  const stay = async (game, { id: person, name, visitor }) => {
    if (busy.current) return;
    busy.current = true;
    setStarting(true);
    setRefused(null);
    const { id, error, message } = await startTogether(game, visitor ? { name } : { person, name });
    liveChessLogger().info('chess.live.together', { gameId: game.id, gatheringId: id ?? null, error: error ?? null });
    busy.current = false;
    setStarting(false);
    if (error) setRefused({ gameId: game.id, text: message ?? "Couldn't start. Try again.", retry: !OFFER_IS_OVER.has(error), gone: error === 'offer_gone' });
    else navigate(`/gathering/${encodeURIComponent(id)}`);
  };
  const clear = useCallback(() => setRefused(null), []);
  return { stay, starting, clear, refusalFor: id => (refused?.gameId === id ? refused : null) };
}
