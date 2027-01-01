import { useCallback, useMemo } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { Button } from '../../../../../frontend/src/lib/ui/index.js';
import ChessPartner from '../ChessPartner.jsx';
import WatchedBoard from '../friends/WatchedBoard.jsx';
import '../friends/FriendsPage.scss';
import './GatheringChess.scss';

/** Chess in a gathering: the seats until both are taken, then the board to play on or to watch. */
export default function GatheringChess({ view: { state, game }, part, activity, people, desk, press, busy }) {
  const { act: ask } = desk;
  // The gathering knows who asks, and which game it is.
  const act = useCallback((type, _gameId, { by: _by, ...body }) => ask({ type, ...body }), [ask]);
  const live = useMemo(() => ({ games: [game], act }), [game, act]);
  if (state === 'waiting' || state === 'open') return <Seats activity={activity} people={people} desk={desk} press={press} busy={busy} />;
  const plays = part === 'host' || part === 'guest';
  return (
    <div className="gathering-chess">
      {plays && game ? <div className="chess-friends-table">
        <ChessPartner playerId={game[part].id} live={live} where={part === 'host' ? null : undefined} movesInWords
          onAgain={() => press(() => playAgain(activity, desk))} onDismiss={() => press(() => desk.closeActivity(activity.id))} />
      </div> : <WatchedBoard game={game} lost={!game} />}
    </div>
  );
}

/** Another game is another activity, with the same people in the same seats. */
async function playAgain({ id, holders }, desk) {
  let answer = await desk.closeActivity(id);
  if (answer.error) return answer;
  answer = await desk.openActivity('chess');
  const next = answer.gathering?.activity?.id;
  for (const { part, attendeeId } of holders) {
    if (answer.error) return answer;
    if (part !== 'audience') answer = await desk.takePart(next, part, attendeeId);
  }
  return answer;
}

/** One seat after the other, so nobody is offered both. The host is the one at the piano, so no visitor is asked for that seat. */
function Seats({ activity, people, desk, press, busy }) {
  const inSeat = part => people.find(({ id }) => activity.holders.some(row => row.part === part && row.attendeeId === id));
  const host = inSeat('host'), guest = inSeat('guest');
  const free = people.filter(each => each !== host && each !== guest && !each.away);
  const seat = (part, each, says) => <Button key={each.id} variant="secondary" density="compact" disabled={busy} aria-label={`${each.name} ${says}`}
    onClick={() => press(() => desk.takePart(activity.id, part, each.id))}>
    <ProfileAvatar id={each.person} name="" size={96} />{each.name}
  </Button>;
  const atPiano = free.filter(({ visitor }) => !visitor);
  return (
    <div className="chess-friends gathering-chess__seats">
      {host ? <p>{`${host.name} sits at the piano.`}</p> : <section>
        <h2>Who sits at the piano?</h2>
        {atPiano.length ? <div>{atPiano.map(each => seat('host', each, 'sits at the piano'))}</div> : <p>Somebody who lives here. They can come in on a page of their own.</p>}
      </section>}
      {guest && <p>{`${guest.name} plays against ${host?.name ?? 'them'}.`}</p>}
      {host && !guest && <section>
        <h2>{`Who plays against ${host.name}?`}</h2>
        {free.length ? <div>{free.map(each => seat('guest', each, 'plays'))}</div> : <p>Waiting for somebody else to come in.</p>}
      </section>}
    </div>
  );
}
