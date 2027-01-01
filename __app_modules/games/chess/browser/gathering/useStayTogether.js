import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { startGathering } from '../../../../../__capabilities/gathering/browser/public.mjs';
import { liveChessLogger } from '../useLiveChess.js';

/**
 * Starts a gathering of the host of an offered game, who is at the piano, and of `me`, who takes the game up. Both keep
 * their places in it when the game is over. Answers `{ id }`, or `{ error, message }` and then leaves nothing behind.
 */
async function startTogether({ host }, me) {
  const desk = await startGathering(me);
  if (desk.error) return desk;
  const steps = [
    () => desk.openActivity('chess'),
    ({ gathering: { activity, you } }) => desk.takePart(activity.id, 'guest', you.attendeeId),
    // The piano's own screen, which then keeps this place when it comes in by itself.
    () => desk.bring({ person: host.id, name: host.name }, host.deviceId ?? `piano-${host.id}`),
    ({ gathering: { activity, you } }) => desk.takePart(activity.id, 'host', you.attendeeId),
  ];
  let answer;
  for (const step of steps) {
    answer = await step(answer);
    if (!answer.error) continue;
    await desk.end();
    return answer;
  }
  return { id: desk.id };
}

/** `stay(game, me)` starts one and goes to its page. `problemFor(id)` is what to say after it did not start. */
export function useStayTogether() {
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState(null);
  const busy = useRef(false);
  const stay = async (game, { id: person, name, visitor }) => {
    if (busy.current) return;
    busy.current = true;
    setStarting(true);
    setProblem(null);
    const { id, error, message } = await startTogether(game, visitor ? { name } : { person, name });
    liveChessLogger().info('chess.live.together', { gameId: game.id, gatheringId: id ?? null, error: error ?? null });
    busy.current = false;
    setStarting(false);
    if (error) setProblem({ gameId: game.id, text: message ?? "Couldn't start. Try again." });
    else navigate(`/gathering/${encodeURIComponent(id)}`);
  };
  return { stay, starting, problemFor: id => (problem?.gameId === id ? problem.text : null) };
}
