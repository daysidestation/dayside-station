// Sending a game: whose saved game first, when there is something to choose, then the one list of devices
// (DispatchTargetPicker) with the screens that run it. With a screen already named, by "Pick for" or as where things
// play, the choice of the game sends it there. What the row it came from did not say of the game is read from its page.
import React, { useContext, useLayoutEffect, useRef, useState } from 'react';
import { focusOnArrival } from '@/lib/ui/keyboardModality.js';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { getUser } from '@/lib/auth.js';
import { useContentInfo } from '../browse/useContentInfo.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { deviceName } from '../fleet/deviceDisplay.js';
import { deviceWords } from '../habits/playDestination.js';
import { usePickFor } from '../search/pickFor.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { WaitSlot } from '../shared/waits.jsx';
import { gameFacts, takesGame } from './gameTargets.js';
import { playersQuestion } from './gamePlayers.js';
import { useCastTarget } from './useCastTarget.js';
import { useGamePlayers } from './useGamePlayers.js';
import { sendVerbOf } from '../shared/itemVerbs.js';
import { GamePlayerChoice } from './GamePlayerChoice.jsx';
import { DispatchTargetPicker } from './DispatchTargetPicker.jsx';

const UNSAVED = Object.freeze({
  game: 'This game keeps no progress here: nothing is saved.',
  sender: 'You have no saved games here: nothing is saved.',
});

/** Both lists before they are known: a heading and a row for each device that runs games. */
function GameShape({ count = 1 }) {
  return (
    <>
      <div className="cast-picker__step"><SkeletonText width="35%" /></div>
      <div className="cast-picker__list">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="cast-row"><div className="cast-row__button">
            <Skeleton circle height="2rem" />
            <span className="cast-row__text">
              <span className="cast-row__name"><SkeletonText width="40%" /></span>
              <span className="cast-row__meta"><SkeletonText width="25%" /></span>
            </span>
          </div></div>
        ))}
      </div>
    </>
  );
}

export function GameSend({ item, onComplete }) {
  const contentId = item.id ?? item.contentId;
  const said = gameFacts(item);
  const page = useContentInfo(said ? null : contentId);
  const facts = said ?? (page.info ? gameFacts(page.info) ?? { library: null } : null);
  const library = facts?.library ?? null;
  const players = useGamePlayers(library);
  const user = getUser();
  const question = players.answer ? playersQuestion(players.answer, user?.sub ?? user?.username ?? null) : null;
  const { devices, screenOf } = useGameScreens(library);
  // The device it was picked for, as it was when it became known that there is no question.
  const pickedFor = useRef();
  if (question && pickedFor.current === undefined) pickedFor.current = screenOf?.only ? screenOf.device.id : null;
  const step = library ? { read: 'players', ...players, data: question, error: players.error ?? (players.answer && !question ? new Error('unreadable') : null) }
    : { read: 'game', ...page, data: facts };
  return (
    <WaitSlot componentId="GameSend" regionId="Game" name={library ? 'the saved games' : 'this game'} of={`${contentId} ${step.read}`}
      outcome={dataOutcome({ data: step.data, loading: step.loading, error: step.error, isEmpty: () => !library })} onRetry={step.reload}
      placeholder={GameShape} count={devices.length || 1}
      empty={<div className="cast-picker__empty">There is no copy of this game that a screen here can run.</div>}>
      <Steps item={item} contentId={contentId} library={library} question={question} named={screenOf} pickedFor={pickedFor.current ?? null} onComplete={onComplete} />
    </WaitSlot>
  );
}

/** The devices that run it, and the one a play of it is already meant for: `{ device, only }`, `only` under a pick. */
function useGameScreens(library) {
  const fleet = useContext(FleetContext);
  const pick = usePickFor();
  const { targetIds = [] } = useCastTarget();
  const devices = (fleet?.devices ?? []).filter((device) => takesGame(deviceWords(device, fleet?.registry?.byId), library?.system ?? null));
  const id = pick ? pick.deviceId : targetIds.length === 1 ? targetIds[0] : null;
  const device = devices.find((one) => one.id === id) ?? null;
  return { devices, screenOf: device && { device, only: Boolean(pick) } };
}

function Steps({ item, contentId, library, question, named, pickedFor, onComplete }) {
  // What was chosen, for a question, with the screen the question named; and whether another one was asked for.
  const [chosen, setChosen] = useState(null);
  const [elsewhere, setElsewhere] = useState(false);
  const box = useRef(null);
  const asking = question.kind === 'ask' && !chosen;
  // The first choice has focus at each step, so Enter goes on.
  useLayoutEffect(() => { focusOnArrival(box.current?.querySelector('[data-autofocus]')); }, [asking]);

  if (question.kind === 'refused') {
    const { name } = question.owner;
    return <div className="cast-picker__empty">{`This game is ${name}’s. Only ${name} or a parent can start it.`}</div>;
  }
  const screen = named && !elsewhere ? named : null;
  if (asking) {
    return (
      <div ref={box} className="cast-picker">
        <div className="cast-picker__step">
          <span>{screen ? `Whose game, on ${deviceName(screen.device)}?` : 'Whose game?'}</span>
          {named && !named.only && (
            <PlainButton className="cast-picker__multi" onClick={() => setElsewhere(!elsewhere)}>
              {screen ? 'Another screen…' : `On ${deviceName(named.device)}`}
            </PlainButton>
          )}
        </div>
        <GamePlayerChoice question={question} onChoose={(one) => setChosen({ ...one, sendTo: screen?.device.id ?? null })} />
      </div>
    );
  }
  const { choice, unsaved = null } = question.kind === 'ask' ? chosen : question;
  const source = {
    show: { contentId, ...choice }, title: item.title ?? null,
    item: { ...item, contentId, metadata: { ...item.metadata, runtimes: ['library'], library } },
  };
  // Sent there at once: the person has just said whose, or picked it for that device. It goes where that press said and
  // never where a later answer points. Never before "nothing is saved" is read.
  const sendsTo = unsaved ? null : chosen ? chosen.sendTo : pickedFor;
  return (
    <div ref={box}>
      {unsaved && <div className="cast-picker__said" role="status">{UNSAVED[unsaved]}</div>}
      <div className="cast-picker__step">
        <span>{chosen ? chosen.words : 'On which screen?'}</span>
        {chosen && <PlainButton className="cast-picker__multi" onClick={() => setChosen(null)}>Change</PlainButton>}
      </div>
      <DispatchTargetPicker source={source} verb={sendVerbOf(item)} sendTo={sendsTo} onComplete={onComplete} />
    </div>
  );
}

export default GameSend;
