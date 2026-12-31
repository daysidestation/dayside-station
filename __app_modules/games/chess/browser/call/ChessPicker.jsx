import { useEffect, useMemo, useRef, useState } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { useCall } from '../../../../../__capabilities/calling/browser/session.mjs';
import { createLiveChessApi } from '../liveChessApi.js';
import { liveChessLogger } from '../useLiveChess.js';
import { startGame } from './startGame.js';
import './chessPicker.scss';

/** Asks who sits at the screen, which a call does not know, and starts the game with them. */
export function ChessPicker({ onPick }) {
  const { session } = useCall();
  const api = useMemo(() => createLiveChessApi(), []);
  const [people, setPeople] = useState(null);
  const [state, setState] = useState({ busy: false, problem: null });
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/household/roster', { signal: controller.signal, credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : Promise.reject(new Error('roster'))))
      .then(body => setPeople((body.users ?? []).map(({ id, name, group_label: label }) => ({ id, name: label || name || id }))))
      .catch(() => { if (!controller.signal.aborted) setPeople([]); });
    return () => controller.abort();
  }, []);

  const { person: me, name } = session?.detail ?? {};
  async function play(person) {
    setState({ busy: true, problem: null });
    const { game, joined, problem } = await startGame(api, { person, caller: { id: me, name } });
    let said = problem;
    if (game) {
      if (here.current && onPick({ id: game.id, title: 'Chess with ' + person.name })) {
        liveChessLogger().info('chess.live.called', { gameId: game.id, host: person.id, guest: me });
        return;
      }
      if (joined) void api.leave(game.id, { by: me });
      said = 'The board did not open, because this computer lost the station for a moment. Try again.';
    }
    if (here.current) setState({ busy: false, problem: said });
  }

  if (!me) return <p role="status">Chess needs to know who you are. End the call, sign in and call again.</p>;
  if (!people) return <p role="status">Looking who lives here</p>;
  const others = people.filter(person => person.id !== me);
  return <>
    <p>Who is at the screen?</p>
    {others.length ? <div className="chess-picker" role="group" aria-label="Who is at the screen">{others.map(person =>
      <button key={person.id} type="button" disabled={state.busy} onClick={() => play(person)}>
        <span aria-hidden="true"><ProfileAvatar id={person.id} name={person.name} size={96} /></span>{person.name}</button>)}</div>
      : <p role="alert">The household list did not load. Open this again.</p>}
    {state.problem && <p role="alert">{state.problem}</p>}
  </>;
}
