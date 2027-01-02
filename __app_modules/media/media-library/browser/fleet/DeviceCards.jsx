// The two ways Devices shows a device: large with its controls while something is on it (PlayingCard), else one line with a
// magnifier (DeviceRow). Pressing the name opens the device's own page, or Now Playing for what plays in this page.
// Pause / Resume and Stop are the device's intents (peek/intent.js), the same its handle and its page show: the asked state
// at once, then the device's answer, with plain words when it did not happen.
import React, { useContext, useState } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { IconArrowsMaximize, IconArrowsMinimize, IconChevronLeft, IconChevronRight, IconCircleDashed, IconPlayerPauseFilled, IconPlayerPlayFilled, IconVolume } from '@tabler/icons-react';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { reportedVolume } from '../../../../../shared/contracts/media/shapes.mjs';
import { moveIdentity } from '../../../../../shared/contracts/media/soundMove.mjs';
import { endsItself, offeredActions } from '../../../../../frontend/src/lib/deviceActivity/activityActions.js';
import { deviceKind } from '../cast/castCopy.js';
import { DispatchContext } from '../cast/DispatchProvider.jsx';
import { keptCount } from '../cast/phoneKeeps.js';
import { usePhoneKeeps, useWatchPhoneKeeps } from '../cast/usePhoneKeeps.jsx';
import { canShowNotes, startStatusLine, wasNameLabel } from '../house/houseCopy.js';
import { AddOnlyNotice, RowNotes, ScreenStopControl, ScreenSwitchControls, StartStatusLine, StartedByLine } from '../house/RowExtras.jsx';
import { formatLeft } from '../household/householdModel.js';
import { useMoveHere } from '../household/useMoveHere.js';
import mediaLog from '../logging/mediaLog.js';
import { intentCue, intentWords } from '../peek/intent.js';
import { useDevicePosition } from '../peek/useDevicePosition.js';
import { useIntent } from '../peek/useIntent.js';
import { usePeek } from '../peek/usePeek.js';
import { usePickFor } from '../search/pickFor.js';
import { CoverArt } from '../shared/CoverArt.jsx';
import { PlainButton } from '../shared/PlainButton.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import { useSlideshowStopGuard } from '../shell/PlayerFeatureControls.jsx';
import PageRemote from '../shell/PageRemote.jsx';
import { ReadingControls } from '../shell/ReadingControls.jsx';
import { VolumeControl } from '../shell/TransportBar.jsx';
import { formatTime } from '../shell/formatTime.js';
import { useLineRole } from '../shell/spokenFor.js';
import { ActivityControls } from './ActivityControls.jsx';
import { isGame } from '../cast/gameTargets.js';
import { ItemTitle, titleSaid } from '../household/ItemTitle.jsx';
import { ActivityView, activityPicture } from './ActivityView.jsx';
import AudienceRow from './AudienceRow.jsx';
import { deviceLabel } from './deviceDisplay.js';
import { DeviceIcon } from './DeviceIcon.jsx';
import { deviceStatus } from './deviceStatus.js';
import { FindButton } from './FindButton.jsx';
import { holdsDocument, playingItem, shownActivities } from './houseNow.js';
import { sessionActivity } from './sessionActivity.js';
import { thisPage } from './thisPage.js';
import { useDevice } from './useDevice.js';

const MOVE_HERE_UNAVAILABLE = 'What is playing there can’t be moved.';
const ACTIVE = new Set(['playing', 'paused', 'buffering', 'stalled']);
// What steps through the thing that is on: its own command, the words on the button, how it is sent, and its mark in place of the words.
const STEP_BUTTONS = [
  ['player', 'skipPrev', 'Previous', (controller) => controller.transport?.skipPrev?.()],
  ['player', 'skipNext', 'Next', (controller) => controller.transport?.skipNext?.()],
  ['document', 'turn', 'Previous page', (controller) => controller.reading?.turn?.('prev'), IconChevronLeft],
  ['document', 'turn', 'Next page', (controller) => controller.reading?.turn?.('next'), IconChevronRight],
];

/** What a device is called in the list. This page's own browser with no name of its own is "This browser". */
export function shownName(device) {
  const name = deviceLabel(device);
  return device.isLocal && name === 'A browser' ? thisPage().name : name;
}

/** What a device has on, as its activities. Before they were read, its player's own session stands as the one it is. */
function toldActivity({ entry, activity }) {
  const unread = !activity || activity.revision === 0 || activity.contactOnly === true;
  return unread && !activity?.activities.length ? sessionActivity(entry?.snapshot) ?? activity : activity;
}

/** What a device's card pictures, or null. */
export const coverOf = ({ entry, activity }) => {
  const told = toldActivity({ entry, activity });
  return activityPicture(told) ?? playingItem(entry?.snapshot, told);
};

/** The name that opens the device, with what it is doing under it. */
function NameButton({ device, name, status, className, last = null, opensPlayer = false, children }) {
  const { push } = useNav();
  const { id, sourceId = id } = device;
  const was = wasNameLabel(device);
  return (
    <PlainButton
      data-testid={`fleet-peek-${id}`}
      className={`fleet-open ${className}`}
      title={opensPlayer ? 'Open what is playing' : `Volume and power for ${name}`}
      onClick={() => (opensPlayer ? push('now-playing', {}) : push('device', { deviceId: sourceId }))}
    >
      {children}
      <span className="fleet-titles">
        <span className="fleet-name">{name}{was && <span className="house-was-name" data-testid={`fleet-was-name-${id}`}> {was}</span>}</span>
        <span className="fleet-status" data-testid={`fleet-state-${id}`}>{status.replaceAll(' · ', '\u00a0· ')}</span>
        {/* Only the title is shortened: the time is always seen. */}
        {last && <span className="fleet-last" data-testid={`fleet-last-${id}`} title={`${last.title} · ${last.when}`}><span>Last: {last.title}</span><span> · {last.when}</span></span>}
      </span>
    </PlainButton>
  );
}

/** What the last start on this device came to, with another try when it failed. */
function StartLine({ device, name, status }) {
  const dispatch = useContext(DispatchContext);
  const { id, sourceId = id } = device;
  const kind = deviceKind(device);
  const line = startStatusLine(status, { name, kind });
  if (!line) return null;
  const failed = line.tone === 'failed' && typeof status.contentId === 'string';
  const again = () => (dispatch.dispatches?.get?.(status.dispatchId)
    ? dispatch.retry(status.dispatchId)
    : dispatch.dispatchToTarget({ targetIds: [sourceId], play: status.contentId, mode: 'fork' }));
  return (
    <div className="fleet-start">
      <StartStatusLine deviceId={id} name={name} status={status} kind={kind} />
      {failed && dispatch?.dispatchToTarget && (
        <PlainButton className="fleet-act" data-testid={`fleet-again-${id}`} aria-label={`Try again on ${name}`} onClick={again}>Try again</PlainButton>
      )}
    </div>
  );
}

function CardVolume({ device, name, snap, slider }) {
  const { push } = useNav();
  const { id, sourceId = id } = device;
  const wide = useMediaQuery('(min-width: 1200px) and (pointer: fine)', false, { getInitialValueInEffect: false });
  const { getController } = usePeek();
  const asked = useIntent(sourceId, 'volume');
  const volume = asked?.showIntent ? asked.value : reportedVolume(snap?.config);
  const setVolume = getController(sourceId)?.config?.setVolume;
  const label = `Volume on ${name}`;
  // Only the first card has room for a slider. A level nobody has told is not drawn as zero: the device's page has the steps.
  if (!slider || !wide || !Number.isFinite(volume) || !setVolume) {
    return (
      <PlainButton className="fleet-act fleet-act--icon" data-testid={`fleet-volume-${id}`} aria-label={label} title={label}
        onClick={() => push('device', { deviceId: sourceId })}>
        <IconVolume size={20} aria-hidden />
      </PlainButton>
    );
  }
  const send = async (level) => {
    try { await setVolume(Math.round(level)); } catch (error) {
      mediaLog.fleetCommandFailed({ deviceId: id, action: 'setVolume', error: error?.message ?? String(error) });
    }
  };
  return (
    <div className="fleet-volume" data-testid={`fleet-volume-${id}`}>
      <VolumeControl label={label} volume={volume} coarse={false} throttleMs={250} onSet={send} />
    </div>
  );
}

/** Title, how far it is and how much is left. A place nobody has told is not drawn as the beginning. */
function PlayingItem({ item, position, name, moving }) {
  const duration = item.duration ?? 0;
  return (
    <>
      <p className="fleet-item-title" title={titleSaid(item) ?? undefined}><ItemTitle item={item} /></p>
      {moving && duration > 0 && Number.isFinite(position) && (
        <div className="fleet-progress">
          <span>{formatTime(position)}</span>
          <span className="fleet-bar" role="progressbar" aria-label={`Playback progress on ${name}`} aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(position)}>
            <span style={{ width: `${Math.min(100, (100 * position) / duration)}%` }} />
          </span>
          <span>{formatLeft(position, duration)}</span>
        </div>
      )}
    </>
  );
}

export function PlayingCard({ device, state: reportedState, now, activity, match, lead = false, startStatus = null, startedBy = null }) {
  const { id: deviceId, sourceId = deviceId } = device;
  const { entry } = useDevice(sourceId);
  const { getController } = usePeek();
  const moveHere = useMoveHere();
  const name = shownName(device);
  const snap = entry?.snapshot;
  const told = toldActivity({ entry, activity });
  const rows = shownActivities(told);
  const item = playingItem(snap, told);
  // This page's own player has no remote clock: its last report is carried forward.
  const clock = useDevicePosition(item && !device.isLocal ? sourceId : null, {
    entry, playing: !!item && snap?.state === 'playing',
  }) ?? (snap?.positionKnown === false ? null : snap?.position ?? null);
  // Between two items the reports disagree for a moment: a title never stands beside the other one's place.
  const reported = snap?.currentItem?.contentId;
  const position = (reported ? reported === item?.contentId : ACTIVE.has(snap?.state)) ? clock
    : rows.find(({ schema }) => schema === 'media.playback')?.payload.position ?? null;

  // The asked play state while its intent is open (every surface shows it).
  const playIntent = useIntent(sourceId, 'playState');
  const stopIntent = useIntent(sourceId, 'stop');
  const own = ACTIVE.has(reportedState) ? reportedState : now.kind === 'inUse' ? 'idle' : now.kind;
  const state = playIntent?.showIntent && ACTIVE.has(own) ? playIntent.value : own;
  // That it did not happen is said; that it is on its way is only shown, and what came of it the page says (ChangesSaid).
  const missed = intentWords(stopIntent) ?? intentWords(playIntent);
  const words = intentWords(stopIntent) ?? intentCue(stopIntent) ?? missed ?? intentCue(playIntent);
  const lineRole = useLineRole(sourceId);
  const paused = state === 'paused';
  const document = holdsDocument(activity, state);
  const active = stopIntent?.showIntent !== true && ACTIVE.has(state);

  // What is on says itself what may be done to it. One that says nothing keeps the buttons every player has.
  const offered = offeredActions(activity?.activities, snap?.sessionId);
  const ownEnd = !document && endsItself(activity?.activities, snap?.sessionId);
  const pauses = !document && !isGame(item) && (!offered.player || offered.player.includes('play') || offered.player.includes('pause'));
  const moves = !device.isLocal && ((offered.document ?? offered.player)?.includes('move') ?? true);
  const canMove = !!moveIdentity(snap);
  // What is read has more controls than a card has room for: the page itself, to zoom and move around in. They open in place.
  const [opened, setOpened] = useState(false);
  const zooms = active && !!offered.document?.some((word) => word === 'view' || word === 'zoom');
  const expanded = opened && zooms;
  const [guardStop, stopGuardDialog] = useSlideshowStopGuard({ deviceId: sourceId }, snap ?? null, { available: active });
  // A failure is the intent's to say (its words below); the rejection is logged here, never swallowed.
  const send = async (action, command) => {
    try { await command(getController(sourceId) ?? {}); } catch (error) {
      mediaLog.fleetCommandFailed({ deviceId, action, error: error?.message ?? String(error) });
    }
  };

  const plain = rows.length < 2 && rows.every((row) => row.schema === 'media.playback');
  const picture = coverOf({ entry, activity });
  const status = deviceStatus(device, { name, state, now, entry, activity });
  const controls = snap?.controls ?? null;
  const here = thisPage();
  return (
    <li data-testid={`fleet-card-${deviceId}`} data-device={deviceId} className="fleet-card" data-lead={lead || undefined}>
      {picture ? <CoverArt steady item={picture} iconSize={28} className="fleet-cover" />
        : <span className="fleet-cover fleet-cover--none"><DeviceIcon device={device} size={32} /></span>}
      <div className="fleet-card-head">
        <NameButton device={device} name={name} className="fleet-card-open" opensPlayer={device.isLocal === true}
          status={[status.text, device.isLocal && name !== here.name && here.name].filter(Boolean).join(' · ')} />
        <FindButton device={device} name={name} />
      </div>
      <div className="fleet-card-body">
        {match && <strong className="fleet-match">Shared match</strong>}
        {plain ? item && <PlayingItem item={item} position={position} name={name} moving={active} />
          : <div className="fleet-activity"><ActivityView snapshot={told} pictured={false} /></div>}
        {words && <p key={missed ? 'missed' : 'sent'} className="fleet-intent" data-testid={`fleet-intent-${deviceId}`} role={missed ? lineRole : undefined}>{words}</p>}
        <StartLine device={device} name={name} status={startStatus} />
        {!activity && <AudienceRow audience={snap?.audience} deviceId={deviceId} />}
        {active && <StartedByLine deviceId={deviceId} info={startedBy} />}
        <AddOnlyNotice deviceId={deviceId} name={name} controls={controls} />
        {!canShowNotes(device) && <RowNotes deviceId={deviceId} name={name} controls={controls} />}
      </div>
      <div className="fleet-card-actions">
        <ActivityControls deviceId={sourceId} activity={activity} />
        <ScreenSwitchControls deviceId={sourceId} name={name} switches={activity?.status?.switches} />
        {active && (
          <>
            {/* Either word will do: the asked state shows before the device's own answer. */}
            {pauses && (
              <PlainButton data-testid={`fleet-${paused ? 'resume' : 'pause'}-${deviceId}`} className={`fleet-act ${lead ? 'fleet-act--main' : 'fleet-act--second'}`}
                onClick={() => send(paused ? 'play' : 'pause', (controller) => controller.transport?.[paused ? 'play' : 'pause']?.())}>
                {paused ? <IconPlayerPlayFilled size={18} aria-hidden /> : <IconPlayerPauseFilled size={18} aria-hidden />}
                {paused ? 'Resume' : 'Pause'}
              </PlainButton>
            )}
            {!expanded && STEP_BUTTONS.filter(([of, word]) => offered[of]?.includes(word)).map(([, , label, command, Icon]) => (
              <PlainButton key={label} className={`fleet-act${Icon ? ' fleet-act--icon' : ''}`} aria-label={Icon ? label : undefined} title={Icon ? label : undefined} onClick={() => send(label, command)}>
                {Icon ? <Icon size={22} aria-hidden /> : label}
              </PlainButton>
            ))}
            {zooms && (
              <PlainButton className="fleet-act fleet-act--second" data-testid={`fleet-expand-${deviceId}`} aria-expanded={expanded} onClick={() => setOpened(!expanded)}>
                {expanded ? <IconArrowsMinimize size={18} aria-hidden /> : <IconArrowsMaximize size={18} aria-hidden />}
                {expanded ? 'Fewer controls' : 'Zoom and pages'}
              </PlainButton>
            )}
            {!ownEnd && !expanded && <ScreenStopControl device={device} name={name} label={document ? 'Close' : 'Stop'}
              onStop={(event) => guardStop((opts) => send('stop', (controller) => controller.transport?.stop?.(opts)), event.currentTarget)} />}
            {stopGuardDialog}
            {moves && (
              <PlainButton data-testid={`fleet-takeover-${deviceId}`} className="fleet-act"
                disabled={!canMove} title={canMove ? undefined : MOVE_HERE_UNAVAILABLE} aria-describedby={canMove ? undefined : `fleet-takeover-why-${deviceId}`}
                onClick={() => moveHere(sourceId, { contentId: item?.contentId ?? null, title: item?.title ?? null })}>
                Move to {here.name.toLowerCase()}
              </PlainButton>
            )}
            {!document && <CardVolume device={device} name={name} snap={snap} slider={lead} />}
            {moves && !canMove && <p className="fleet-why" id={`fleet-takeover-why-${deviceId}`} data-testid={`fleet-takeover-unavailable-${deviceId}`}>{MOVE_HERE_UNAVAILABLE}</p>}
          </>
        )}
      </div>
      {expanded && (
        <div className="fleet-card-remote">
          <PageRemote deviceId={sourceId} name={name} title={picture?.title ?? item?.title} stale={!!entry?.offline || !!entry?.isStale} otherwise={<ReadingControls deviceId={sourceId} />} />
        </div>
      )}
    </li>
  );
}

export function DeviceRow({ device, state, now, activity, statesKnown, registered = null, startStatus = null, last = null, tellApart = false }) {
  const { push } = useNav();
  const { id: deviceId, sourceId = deviceId } = device;
  const { entry } = useDevice(sourceId);
  const pick = usePickFor();
  const name = shownName(device);
  const status = deviceStatus(device, { name, state, now, entry, activity, statesKnown, tellApart, registered });
  const controls = entry?.offline ? null : entry?.snapshot?.controls ?? null;
  const stopWords = intentWords(useIntent(sourceId, 'stop'));
  const lineRole = useLineRole(sourceId);
  return (
    <li data-testid={`fleet-card-${deviceId}`} data-device={deviceId} className="fleet-row" data-is={status.is} data-picking={pick?.deviceId === sourceId || undefined}>
      <NameButton device={device} name={name} className="fleet-row-open" status={status.text} last={last}>
        <span className="fleet-row-icon" aria-hidden>
          <DeviceIcon device={device} />
          {status.is === 'unsure' && <IconCircleDashed className="fleet-row-unsure" size={12} stroke={2.4} data-testid={`fleet-unsure-${deviceId}`} />}
        </span>
      </NameButton>
      <FindButton device={device} name={name} />
      <div className="fleet-row-body">
        {stopWords && <p className="fleet-intent" data-testid={`fleet-intent-${deviceId}`} role={lineRole}>{stopWords}</p>}
        <StartLine device={device} name={name} status={startStatus} />
        <AddOnlyNotice deviceId={deviceId} name={name} controls={controls} />
        {!canShowNotes(device) && <RowNotes deviceId={deviceId} name={name} controls={controls} />}
        {deviceKind(device) === 'phone' && (
          <KeptLink deviceId={deviceId} name={name} onOpen={() => push('kept', { deviceId })} />
        )}
        <ActivityControls deviceId={sourceId} activity={activity} />
        <ScreenSwitchControls deviceId={sourceId} name={name} switches={activity?.status?.switches} />
      </div>
    </li>
  );
}

/** The way to what a phone keeps, with how many once it has said. */
function KeptLink({ deviceId, name, onOpen }) {
  useWatchPhoneKeeps(null, { always: true });
  const count = keptCount(usePhoneKeeps().views[deviceId]);
  const words = count == null ? 'Kept on this phone' : `Kept on this phone (${count})`;
  return (
    <PlainButton data-testid={`fleet-keeps-${deviceId}`} className="fleet-act fleet-act--flush" aria-label={`${words}: ${name}`} onClick={onOpen}>{words}</PlainButton>
  );
}

/** A card that has not arrived, in the page's own classes. */
export function CardShape({ stopped = false }) {
  return (
    <li className={`fleet-card${stopped ? ' fleet-card--stopped' : ''}`} data-lead={!stopped || undefined}>
      <span className="fleet-cover fleet-cover--none" />
      <div className="fleet-card-head">
        <span className="fleet-titles">
          <span className={stopped ? 'fleet-item-title' : 'fleet-name'}><SkeletonText width="10ch" /></span>
          <span className="fleet-status"><SkeletonText width="16ch" /></span>
        </span>
      </div>
      {!stopped && <div className="fleet-card-body"><p className="fleet-item-title"><SkeletonText width="18ch" /></p></div>}
      <div className="fleet-card-actions"><span className="fleet-act fleet-act--second"><SkeletonText width="8ch" /></span></div>
    </li>
  );
}

export function RowShape() {
  return (
    <li className="fleet-row">
      <span className="fleet-open fleet-row-open">
        <span className="fleet-row-icon"><SkeletonText width="1.25em" /></span>
        <span className="fleet-titles">
          <span className="fleet-name"><SkeletonText width="11ch" /></span>
          <span className="fleet-status"><SkeletonText width="5ch" /></span>
        </span>
      </span>
    </li>
  );
}
