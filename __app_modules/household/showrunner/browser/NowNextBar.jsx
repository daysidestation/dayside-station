import { PresentationControls } from '../../../../__capabilities/presentation/browser/public.mjs';
import { useEffect } from 'react';
import { IconArrowRight, IconPlayerStopFilled, IconPlayerTrackNextFilled } from '@tabler/icons-react';
import { useArmedAction } from '@/lib/identity/useArmedAction.js';
import { ActionButton, Reason, Spinner } from './ActionButton.jsx';
import { STATE_WORDS, canStop, controlKey, isRunning, roomWords, roomsOf, sameRooms, triggerState } from './words.js';

const byId = (items, id) => items.find(item => item.id === id);

/**
 * A film that is on would start over from the beginning, so its Stop asks for a second tap.
 * One that is only starting, or whose Stop just failed, stops with one.
 */
function StopButton({ sceneId, now, unsure, show, taps, disabled }) {
  const type = canStop(now) ? byId(show.live.scenes, now.sceneId)?.type : null;
  const state = taps[controlKey(sceneId, 'rest')];
  const film = type === 'feature' && now.kind === 'play' && !unsure && state?.status !== 'failed';
  const game = type === 'game' && !unsure;
  const stop = () => show.control(sceneId, 'rest');
  const { armed, trigger, reset } = useArmedAction(stop, { armMs: 4000 });
  useEffect(() => reset, [film, now?.sceneId, now?.triggerId, now?.since, reset]);
  const label = armed ? 'Tap to stop' : game ? 'End game' : 'Stop';
  return <ActionButton className={`sr-stop ${armed ? 'sr-stop--armed' : ''}`} label={label} icon={IconPlayerStopFilled}
    state={state} disabled={disabled} onPress={film ? trigger : stop} />;
}

/** The scene or item last tapped for this room that is on its way, else the one that failed. */
function tappedItem(live, taps, roomId) {
  const inRoom = item => byId(live.scenes, item.sceneId)?.room === roomId;
  const own = Object.entries(taps).filter(([key, tap]) => !key.startsWith('control:') && inRoom(tap)).map(([, tap]) => tap);
  const sending = own.filter(tap => tap.status === 'sending').at(-1) ?? live.inFlight?.filter(inRoom).at(-1);
  const item = sending ?? own.filter(tap => tap.status === 'failed').at(-1);
  if (!item) return null;
  const scene = byId(live.scenes, item.sceneId);
  const trigger = item.triggerId ? byId(scene.triggers, item.triggerId) : null;
  const title = trigger?.person ? `${trigger.label}: ${trigger.person.name}` : trigger ? trigger.title || trigger.label : scene.title;
  return { sceneId: scene.id, triggerId: item.triggerId ?? null, title, status: sending ? 'sending' : 'failed' };
}

/** The next scene is somewhere else: people have to get up, so it is said before Start is tapped. */
const Moves = ({ live, rooms, title }) => <p className="sr-moves"><IconArrowRight size={20} aria-hidden="true" />{title ? `${title} moves` : 'Moves'} to {roomWords(live, rooms)}</p>;

/** Always on screen: what is on, where, its real state and Stop; then what comes next. */
export function NowNextBar({ show, viewed }) {
  const { live, taps, offline } = show;
  const index = live.scenes.findIndex(scene => scene.id === live.sceneId);
  const scene = live.scenes[index] ?? null;
  const roomIds = Object.keys(live.rooms ?? {});
  const rows = roomIds.map(id => {
    const room = live.rooms[id];
    const isHere = Boolean(scene?.rooms.includes(id));
    const tapped = tappedItem(live, taps, id);
    const stopScene = isHere ? scene.id : (canStop(room.now) ? room.now : tapped)?.sceneId;
    const stopTap = taps[controlKey(stopScene, 'rest')];
    // The screen may hold an item that is starting, or whose start was not confirmed: it can be stopped too.
    const unsure = Boolean(tapped?.triggerId);
    // A failure never hides something that is still running in that room.
    const item = tapped?.status === 'failed' && canStop(room.now) ? null : tapped;
    return { id, room, isHere, item, unsure, stopScene, stopTap, stoppable: canStop(room.now) || unsure || Boolean(stopTap) };
  // The live scene's room, and any other room where something is starting or still has to be stopped.
  }).filter(row => row.isHere || row.item || row.stoppable).sort((a, b) => b.isHere - a.isHere);

  const waiting = scene?.next ? byId(scene.triggers, scene.next) : null;
  const nextState = waiting && triggerState({ live, taps, sceneId: scene.id, triggerId: waiting.id });
  // Once a look, game or film is up, what comes next is the next scene.
  const next = scene?.type !== 'performers' && isRunning(nextState) ? null : waiting;
  const nextScene = live.scenes[index + 1] ?? null;
  const nextRooms = nextScene ? roomsOf(live, nextScene) : [];
  const moves = Boolean(scene) && nextRooms.length > 0 && !sameRooms(nextRooms, roomsOf(live, scene));
  const nextLabel = next && (scene.type === 'game' ? 'Start game' : scene.type === 'feature' ? 'Play' : next.label);
  const who = next && (next.person?.name || next.title);
  const nextWho = nextState?.status === 'idle' ? who : `${nextLabel} ${who ?? ''}`;
  // The reason sits under the button in the scene; here only when that scene is out of sight.
  const reason = [
    nextState?.status === 'failed' && viewed?.id !== scene.id ? nextState.reason : null,
    ...rows.map(({ stopTap }) => (stopTap?.status === 'failed' ? stopTap.reason : null)),
  ].find(Boolean);

  const now = <>
    {rows.map(({ id, room, item, unsure, stopScene, stoppable }) => {
      const state = item?.status ?? room.now?.status;
      const title = item?.title ?? room.now?.title;
      return <div key={id} className="sr-now" data-state={state}>
        <div className="sr-now__words">
          <span className="sr-now__title">{title || 'Nothing on yet'}</span>
          <span className="sr-now__state">
            {state === 'sending' ? <Spinner size={16} /> : isRunning({ status: state }) && <span className={`sr-dot sr-dot--${state}`} aria-hidden="true" />}
            {state ? <><b>{room.media?.state === 'paused' && state === 'on' ? 'Paused' : STATE_WORDS[state] ?? 'On'}</b> <span>{room.label}</span></> : <span>{room.label}</span>}
          </span>
        </div>
        {stoppable && <StopButton sceneId={stopScene} now={room.now} unsure={unsure} show={show} taps={taps} disabled={offline} />}
      </div>;
    })}
    {!rows.length && <div className="sr-now"><div className="sr-now__words"><span className="sr-now__title">Nothing on yet</span></div></div>}
  </>;
  const render = advance => next
    ? <ActionButton className="sr-next" icon={IconPlayerTrackNextFilled} label={`Next: ${nextLabel}`} state={nextState}
      disabled={offline || Boolean(next.problem)} onPress={advance}>
      {nextWho && <span className="sr-next__who">{nextWho}</span>}
    </ActionButton>
    : <p className="sr-after">{nextScene ? <>
      <span>{scene ? 'Next scene' : 'First scene'}</span> {nextScene.title}
      {!moves && nextRooms.length > 0 && <span>{roomWords(live, nextRooms)}</span>}
    </> : <span>This is the last scene</span>}</p>;
  return <footer className="sr-bar">
    {reason && <Reason>{reason}</Reason>}
    <PresentationControls live={{ now, next: { render } }}
      preview={next && moves && <Moves live={live} rooms={nextRooms} title={nextScene.title} />}
      onCommand={() => show.fire(scene.id, next.id)} />
    {!next && moves && <Moves live={live} rooms={nextRooms} />}
  </footer>;
}
