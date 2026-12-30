// Sending a game: the one list of devices (DispatchTargetPicker), with the screens that run it. What the row it came
// from did not say of the game is read from its page first.
import React, { useContext } from 'react';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useContentInfo } from '../browse/useContentInfo.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { deviceWords } from '../habits/playDestination.js';
import { WaitSlot } from '../shared/waits.jsx';
import { gameFacts, takesGame } from './gameTargets.js';
import { DispatchTargetPicker } from './DispatchTargetPicker.jsx';

/** The list before it is known: a row for each device that runs games. */
function ScreensShape({ count = 1 }) {
  return (
    <div className="cast-picker__list">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="cast-row"><div className="cast-row__button">
          <span className="cast-row__icon"><Skeleton circle height="1.25rem" /></span>
          <span className="cast-row__text">
            <span className="cast-row__name"><SkeletonText width="40%" /></span>
            <span className="cast-row__meta"><SkeletonText width="25%" /></span>
          </span>
        </div></div>
      ))}
    </div>
  );
}

export function GameSend({ item, onComplete }) {
  const contentId = item.id ?? item.contentId;
  const said = gameFacts(item);
  const { info, loading, error, reload } = useContentInfo(said ? null : contentId);
  const facts = said ?? (info ? gameFacts(info) ?? { library: null } : null);
  const fleet = useContext(FleetContext);
  const count = (fleet?.devices ?? []).filter((device) => takesGame(deviceWords(device, fleet?.registry?.byId))).length || 1;
  return (
    <WaitSlot name="this game" outcome={dataOutcome({ data: facts, loading, error, isEmpty: ({ library }) => !library })} onRetry={reload} of={contentId}
      placeholder={ScreensShape} count={count}
      empty={<div className="cast-picker__empty">There is no copy of this game that a screen here can run.</div>}>
      <Screens item={item} contentId={contentId} facts={facts} onComplete={onComplete} />
    </WaitSlot>
  );
}

function Screens({ item, contentId, facts, onComplete }) {
  const source = {
    show: { contentId }, title: item.title ?? null,
    item: { ...item, contentId, metadata: { ...item.metadata, runtimes: ['library'], library: facts.library } },
  };
  return <DispatchTargetPicker source={source} verb="Play" onComplete={onComplete} />;
}

export default GameSend;
