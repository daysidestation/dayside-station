import { moveIdentity } from '../../../../../shared/contracts/media/soundMove.mjs';
import { ActivityControls } from '../fleet/ActivityControls.jsx';
import { ActivityView, activityPicture } from '../fleet/ActivityView.jsx';
import { isPlayerOfAnother, isScreenItself } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { offeredActions } from '../../../../../frontend/src/lib/deviceActivity/activityActions.js';
// frontend/src/modules/Media/shell/FleetView.jsx
// Every configured playback surface, live. What is on now leads, large: its
// name, state (one stateColor source: status can't lie), item, progress and
// its actions; the first of them holds the page's one filled button, Pause or
// Resume. Every other screen is a line: its name (which opens its Remote) and
// its room. Starting something is one control for the page, "Play
// something…", which asks which screen; a line also shows its own Play… under
// a pointer or keyboard focus. Screens that are off or not heard from wait
// under one control on a phone. Move here appears only when a session is
// actually active.
// House additions (P1/P2): every row shows its start progress or last
// failure to everyone (RQ-HOUSE-04), how its playback started (RQ-HOUSE-07),
// Add only with a way to switch it off (RQ-PLAY-10), the notes of a screen
// that can't show them with Put it back (RQ-STEER-21), the "(was …)" of a
// recent rename (RQ-HOUSE-06) and Stop "and turn the screen off" where the
// screen supports it (RQ-STEER-11). The view offers Pause all / Stop all /
// Resume all (RQ-STEER-13) and leads to screen admin and routine history.
// A card's Pause / Resume and Stop are the screen's intents (peek/intent.js),
// the same ones its handle and Peek show: the asked state at once, then the
// screen's answer, with plain words when it did not happen.
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Title, Text, Progress, Group, Menu } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconChevronRight, IconPlayerPlay, IconPlayerPauseFilled, IconDevices, IconHistory, IconPlugConnectedX } from '@tabler/icons-react';
import { ArtCollection } from "../shared/ArtCollection.jsx";
import { ArtFrame } from "../shared/ArtFrame.jsx";
import { useFleetContext } from "../fleet/useFleetContext.js";
import { useDevice } from "../fleet/useDevice.js";
import { FleetPlayPicker } from "../fleet/FleetPlayPicker.jsx";
import { deviceName, deviceLocation, deviceGlyph } from "../fleet/deviceDisplay.js";
import { DeviceIcon } from "../fleet/DeviceIcon.jsx";
import AudienceRow from "../fleet/AudienceRow.jsx";
import { useNav } from "./NavProvider.jsx";
import { usePeek } from "../peek/usePeek.js";
import { useIntent } from "../peek/useIntent.js";
import { intentCue, intentWords } from "../peek/intent.js";
import { useDevicePosition } from "../peek/useDevicePosition.js";
import { stateColor } from "../theme/mediaTheme.js";
import { deviceStateLabel } from "./stateCopy.js";
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { Callout } from '@/lib/ui/Callout.jsx';
import { Button as UiButton } from '@/lib/ui/Button.jsx';
import { LoadingState, StateMessage } from '@/lib/ui/states.jsx';
import { PlainButton } from "../shared/PlainButton.jsx";
import { deviceKind } from "../cast/castCopy.js";
import { canShowNotes, wasNameLabel } from "../house/houseCopy.js";
import { useStartStatuses, useStartedByAll } from "../house/useHouseSignals.js";
import { useMoveHere } from "../household/useMoveHere.js";
import { useSlideshowStopGuard } from "./PlayerFeatureControls.jsx";
import { formatTime } from "./formatTime.js";
import { StartStatusLine, StartedByLine, AddOnlyNotice, RowNotes, ScreenStopControl } from "../house/RowExtras.jsx";
import { HouseQuietBar } from "../house/HouseQuietControls.jsx";
import { TopMoreList } from '@/lib/ui/TopMore.jsx';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import mediaLog from "../logging/mediaLog.js";
import { useLastPlayed } from "./PeekLastOn.jsx";
import { playedAtLabel, readableTitle } from "../household/householdModel.js";
import "../house/House.scss";
import "../fleet/Fleet.scss";

// The Devices page leads with what is on; screens that are off or have not
// been heard from wait under one control (the fleet keeps them last already).
const OFF_STATES = new Set(['off', 'unknown']);
const isOnNow = (device) => !OFF_STATES.has(device?.displayState ?? device?.state);

const MOVE_HERE_UNAVAILABLE = "This screen's playback can't be moved here.";
const ACTIVE_STATES = new Set(['playing', 'paused', 'buffering', 'stalled']);
// What steps through the thing that is on: its own command, the words on the button, and how it is sent.
const STEP_BUTTONS = [
  ['player', 'skipPrev', 'Previous', controller => controller.transport?.skipPrev?.()],
  ['player', 'skipNext', 'Next', controller => controller.transport?.skipNext?.()],
  ['document', 'turn', 'Previous page', controller => controller.reading?.turn?.('prev')],
  ['document', 'turn', 'Next page', controller => controller.reading?.turn?.('next')],
];
const NO_ROOM = 'Not in a room';

// Rooms lead with the screens people watch: a room is as early as its best
// kind of device, and a device with no room comes last. Inside a room the
// same order, then by name.
const KIND_ORDER = ['tv', 'desktop', 'tablet', 'phone', 'speaker', 'browser'];
const kindRank = (device) => {
  const rank = KIND_ORDER.indexOf(deviceKind(device) === 'phone' ? 'phone' : deviceGlyph(device));
  return rank < 0 ? KIND_ORDER.length : rank;
};

/** `devices` as [{ room, devices }] in that order. */
export function fleetRooms(devices) {
  const rooms = new Map();
  for (const device of devices) {
    const room = deviceLocation(device) || NO_ROOM;
    if (!rooms.has(room)) rooms.set(room, []);
    rooms.get(room).push(device);
  }
  const byKindThenName = (a, b) => kindRank(a) - kindRank(b) || deviceName(a, a.id).localeCompare(deviceName(b, b.id));
  return [...rooms.entries()]
    .map(([room, list]) => ({ room, devices: list.sort(byKindThenName), rank: Math.min(...list.map(kindRank)) }))
    .sort((a, b) => (a.room === NO_ROOM) - (b.room === NO_ROOM) || a.rank - b.rank || a.room.localeCompare(b.room));
}

/**
 * The line beside the page title while nothing is playing. Asked only once the
 * screens have answered; with no answer at all (`known` false) it says so.
 */
export function houseSummary(devices, { known = true } = {}) {
  if (!known) return 'Not known yet what is on';
  if (devices.length && !devices.some(isOnNow)) return 'Every screen is off or not heard from';
  return 'Nothing is playing';
}

function FleetCard({ device, activity, match, startStatus, startedBy, featured = false, lead = false, lastOn = false, inRoom = false, dim = false }) {
  const { id: deviceId, sourceId = deviceId } = device;
  const { entry } = useDevice(sourceId);
  const { identity, statesKnown } = useFleetContext();
  const localId = identity?.deviceId ?? null;
  const { push } = useNav();
  const { getController } = usePeek();
  const moveHere = useMoveHere();
  // Inline "play something on this device" panel (FleetPlayPicker).
  const [playOpen, setPlayOpen] = useState(false);
  const playOpenerRef = useRef(null);
  const closePlay = useCallback(() => setPlayOpen(false), []);
  const offline = !!entry?.offline;
  const snap = entry?.snapshot;
  // The merged fleet row's state (browser liveness, or the two-minute
  // uncertainty mergeCanonicalFleetState applies to physical screens) is
  // what the list sorts by — the card must read the same, not the raw
  // snapshot. The offline label still wins below.
  const reportedState = device?.state ?? snap?.state ?? 'unknown';
  // The asked play state while its intent is open (every surface shows it).
  const playIntent = useIntent(sourceId, 'playState');
  const stopIntent = useIntent(sourceId, 'stop');
  const stopping = stopIntent?.showIntent === true;
  const devState = playIntent?.showIntent && ACTIVE_STATES.has(reportedState) ? playIntent.value : reportedState;
  // A line surface: it shows the pending cue and the words alike, a stop first.
  const lineWords = intentWords(stopIntent) ?? intentCue(stopIntent)
    ?? intentWords(playIntent) ?? intentCue(playIntent);
  const item = snap?.currentItem;
  // A filtered activity set can look empty too. Only use the separately
  // delivered legacy item before the first authoritative report.
  const useLegacyItem = !!item && ACTIVE_STATES.has(snap.state) && !activity?.activities.length
    && (!activity || activity.revision === 0 || activity.contactOnly === true);
  const duration = item?.duration ?? 0;
  // The screen's clock (the one its Remote draws), re-read once a second
  // while it plays (peek/useDevicePosition.js).
  // This device's own card (as fleet/usePlayingOn.js decides) never asks
  // for a remote controller; an idle or offline card asks for nothing.
  const isThisDevice = device?.isLocal === true || (localId != null && deviceId === localId);
  const position = useDevicePosition(item && !offline ? sourceId : null, {
    entry, playing: !offline && !entry?.isStale && snap?.state === 'playing', remote: !isThisDevice,
  }) ?? snap?.position ?? 0;
  const isActive = !offline && !stopping && ACTIVE_STATES.has(devState);
  const isPaused = devState === 'paused';
  const location = deviceLocation(device);
  const name = deviceName(device, deviceId);
  const was = wasNameLabel(device);
  const controls = !offline ? snap?.controls ?? null : null;
  // Move here needs the playback-owner identity the move transaction checks
  // before it stops the other screen (household/useMoveHere.js).
  const canMoveHere = !!moveIdentity(snap);
  // Stopping a slideshow with music behind asks "Keep the music?" here too,
  // and the answer rides the stop command (never inferred from who sent it).
  const [guardStop, stopGuardDialog] = useSlideshowStopGuard({ deviceId: sourceId }, snap ?? null, { available: isActive });
  // A failure is the intent's to say (Contradicted / Lost words below); the
  // rejection is logged here, never swallowed silently.
  const sendTransport = (action, opts) => {
    let result;
    try { result = getController(sourceId)?.transport?.[action]?.(opts); } catch (error) { result = Promise.reject(error); }
    result?.catch?.((error) => mediaLog.fleetCommandFailed({ deviceId, action, error: error?.message ?? String(error) }));
  };
  const somethingOn = activity?.activities.some(row => !isScreenItself(row)) ?? false;
  // What is on says itself what may be done to it. One that says nothing keeps the buttons every player has.
  const offered = offeredActions(activity?.activities, snap?.sessionId);
  const takes = (...words) => !offered.player || words.some(word => offered.player.includes(word));
  const moves = !(offered.document ?? offered.player) || (offered.document ?? offered.player).includes('move');
  const step = (label, send) => {
    let result;
    try { result = send(getController(sourceId) ?? {}); } catch (error) { result = Promise.reject(error); }
    result?.catch?.((error) => mediaLog.fleetCommandFailed({ deviceId, action: label, error: error?.message ?? String(error) }));
  };
  // The screen that leads a house with nothing on says what it last played
  // (the Remote's own read, shell/PeekLastOn.jsx).
  const lastPlayed = useLastPlayed(lastOn && !item && !somethingOn ? sourceId : null);
  const off = offline || !isOnNow({ state: devState });
  // An open document's player only holds it, so the paused it reports is not the screen's. A paused slideshow is paused.
  const rows = activity?.activities ?? [];
  const holdsDocument = isPaused && rows.some(row => row.schema === 'reading.session') && !rows.some(row => row.schema === 'media.slideshow')
    && rows.every(row => row.schema !== 'media.playback' || isPlayerOfAnother(row, rows));
  // A picture, a document or a game is on, though nothing plays. An app that is merely open is not.
  const showing = !offline && (['idle', 'unknown'].includes(devState) || holdsDocument) && (activity?.activities.some(row => !isScreenItself(row) && !['app.running', 'media.playback', 'scene.display', 'navigation.browse'].includes(row.schema)) ?? false);
  const stateLabel = showing ? 'On'
    // No link has brought a word on any screen yet, so this one's silence says nothing about it.
    : statesKnown === false && !offline && devState === 'unknown' ? 'Not known'
    : deviceStateLabel(offline ? (snap?.state ?? devState) : devState, { offline });
  const stale = entry?.isStale || activity?.stale;
  const className = [
    'fleet-card', featured ? 'fleet-card--now' : 'fleet-card--row',
    dim && off && !featured ? 'fleet-card--off' : '', inRoom ? 'fleet-card--in-room' : '',
  ].filter(Boolean).join(' ');

  const play = (
    <PlainButton
      ref={playOpenerRef}
      data-testid={`fleet-play-${deviceId}`}
      className="fleet-act fleet-act--go"
      title={`Play something on ${name}`}
      aria-expanded={playOpen}
      onClick={() => setPlayOpen((v) => !v)}
    >
      Play…
    </PlainButton>
  );
  const keeps = deviceKind(device) === 'phone' && (
    <PlainButton data-testid={`fleet-keeps-${deviceId}`} className="fleet-act" onClick={() => push('phone-keeps', { deviceId })}>
      On this phone
    </PlainButton>
  );

  return (
    <li data-testid={`fleet-card-${deviceId}`} className={className}>
      {/* The name is the way in: it opens this device's Remote. */}
      <PlainButton
        data-testid={`fleet-peek-${deviceId}`}
        className="fleet-card-open"
        title={`Open the remote for ${name}`}
        onClick={() => push('peek', { deviceId: sourceId })}
      >
        <span className="fleet-card-icon" aria-hidden><DeviceIcon device={device} /></span>
        <span className="fleet-card-titles">
          <span className="fleet-card-name">
            <span className="fleet-sr">Remote: </span>
            {name}
            {was && <span className="house-was-name" data-testid={`fleet-was-name-${deviceId}`}> {was}</span>}
            <IconChevronRight className="fleet-card-chev" size={featured ? 22 : 16} aria-hidden />
          </span>
          <span className="fleet-card-sub">
            {featured && (
              <span className="fleet-card-dot" style={{ backgroundColor: stateColor(devState, { offline }) }} aria-hidden />
            )}
            {/* Every line says its own state, whatever the others say. */}
            <span className="fleet-card-state" data-testid={`fleet-state-${deviceId}`}>
              {stateLabel}
            </span>
            {location && <span className="fleet-card-location">{location}</span>}
            {device?.isLocal && (
              <span data-testid={`fleet-this-device-${deviceId}`} className="fleet-card-this-device">This device</span>
            )}
            {stale && <span className="fleet-card-stale">Out of date</span>}
          </span>
        </span>
      </PlainButton>
      {/* A line keeps its Play… at its right end; a screen shown large keeps it with its actions. */}
      <div className="fleet-card-play">{keeps}{!featured && play}</div>
      <div className="fleet-card-body">
        {lineWords && (
          <Text size="xs" className="fleet-card-intent" data-testid={`fleet-intent-${deviceId}`} role="status" aria-live="polite">{lineWords}</Text>
        )}
        {entry?.isStale && (
          <Text data-testid={`fleet-uncertain-${deviceId}`} size="xs" className="fleet-card-uncertain">
            Last heard {entry.lastSeenAt ? new Date(entry.lastSeenAt).toLocaleString() : 'at an unknown time'}; control results may not be confirmed.
          </Text>
        )}
        <StartStatusLine deviceId={deviceId} status={startStatus} kind={deviceKind(device)} />
        {match && <strong className="fleet-card-match">Shared match</strong>}
        {activity && !useLegacyItem && (somethingOn || item) ? (
          <div className="fleet-activity"><ActivityView snapshot={activity} /></div>
        ) : item ? (
          <div className="fleet-card-item">
            <ArtFrame item={item} iconSize={28} className="fleet-card-thumb" />
            <div className="fleet-card-item-meta">
              <Text className="fleet-card-item-title" lineClamp={2}>{item.title ?? item.contentId}</Text>
              {isActive && <StartedByLine deviceId={deviceId} info={startedBy ?? null} />}
              {duration > 0 && (
                <Group gap="xs" wrap="nowrap" className="fleet-card-progress">
                  <Text size="xs" span>{formatTime(position)}</Text>
                  <Progress aria-label={`Playback progress on ${name}`} value={(100 * position) / duration} size="xs" color="gray.2" style={{ flex: 1 }} />
                  <Text size="xs" span>{formatTime(duration)}</Text>
                </Group>
              )}
            </div>
          </div>
        ) : lastPlayed ? (
          <div className="fleet-card-item fleet-card-last" data-testid={`fleet-last-on-${deviceId}`}>
            <ArtFrame item={lastPlayed} iconSize={28} className="fleet-card-thumb" />
            <div className="fleet-card-item-meta">
              <Text size="xs" span className="fleet-card-last-label">Last on</Text>
              <Text className="fleet-card-item-title" lineClamp={2}>{readableTitle(lastPlayed)}</Text>
              {playedAtLabel(lastPlayed.startedAt ?? lastPlayed.localTime) && (
                <Text size="xs" span className="fleet-card-last-when">{playedAtLabel(lastPlayed.startedAt ?? lastPlayed.localTime)}</Text>
              )}
            </div>
          </div>
        ) : (devState === 'unknown' && !offline && featured && !lastOn) ? (
          // A line in a room says "Not reporting" beside its name; only a
          // device shown large explains itself.
          <Text size="xs" className="fleet-card-hint">This device hasn't reported yet</Text>
        ) : null}
        {!activity && <AudienceRow audience={snap?.audience} deviceId={deviceId} />}
        {isActive && !(item && !(activity && !useLegacyItem)) && <StartedByLine deviceId={deviceId} info={startedBy ?? null} />}
        <AddOnlyNotice deviceId={deviceId} name={name} controls={controls} />
        {!canShowNotes(device) && <RowNotes deviceId={deviceId} name={name} controls={controls} />}
      </div>
      <div className="fleet-card-actions">
        {featured && play}
        {!offline && <ActivityControls deviceId={sourceId} activity={activity} />}
        {isActive && (
          <>
            {/* Either word will do: the asked state shows before the screen's own answer. */}
            {takes('play', 'pause') && <PlainButton
              data-testid={`fleet-${isPaused ? 'resume' : 'pause'}-${deviceId}`}
              className={`fleet-act ${lead ? 'fleet-act--main' : 'fleet-act--second'}`}
              onClick={() => sendTransport(isPaused ? 'play' : 'pause')}
            >
              {isPaused ? <IconPlayerPlay size={18} aria-hidden /> : <IconPlayerPauseFilled size={18} aria-hidden />}
              {isPaused ? 'Resume' : 'Pause'}
            </PlainButton>}
            {STEP_BUTTONS.filter(([of, word]) => offered[of]?.includes(word)).map(([, , label, send]) => (
              <PlainButton key={label} className="fleet-act" onClick={() => step(label, send)}>{label}</PlainButton>
            ))}
            <ScreenStopControl device={device ?? { id: deviceId }} name={name} onStop={event => guardStop((opts) => sendTransport('stop', opts), event.currentTarget)} />
            {stopGuardDialog}
            {!device?.isLocal && moves && (
              <PlainButton
                data-testid={`fleet-takeover-${deviceId}`}
                className={`fleet-act${canMoveHere ? '' : ' fleet-act--unavailable'}`}
                disabled={!canMoveHere}
                title={canMoveHere ? undefined : MOVE_HERE_UNAVAILABLE}
                aria-describedby={canMoveHere ? undefined : `fleet-takeover-why-${deviceId}`}
                onClick={() => moveHere(sourceId, { contentId: item?.contentId ?? null, title: item?.title ?? null })}
              >
                Move here
              </PlainButton>
            )}
          </>
        )}
        {isActive && !device?.isLocal && moves && !canMoveHere && (
          <Text data-testid={`fleet-takeover-unavailable-${deviceId}`} id={`fleet-takeover-why-${deviceId}`} size="xs" className="fleet-card-why">
            {MOVE_HERE_UNAVAILABLE}
          </Text>
        )}
      </div>
      {playOpen && <FleetPlayPicker deviceId={deviceId} sourceId={sourceId} displayName={name} onClose={closePlay} openerRef={playOpenerRef} />}
    </li>
  );
}

/**
 * The page's one way to start something: which screen, then what. The screens
 * that are on come first; the picker opens under the header for the one chosen.
 */
function PlaySomething({ rows, filled }) {
  const [target, setTarget] = useState(null);
  const openerRef = useRef(null);
  const close = useCallback(() => setTarget(null), []);
  // The page's own order: the screens people watch first, by room.
  const inOrder = (list) => fleetRooms(list).flatMap(room => room.devices);
  const on = inOrder(rows.filter(isOnNow));
  const off = inOrder(rows.filter(d => !isOnNow(d)));
  const item = (d) => (
    <Menu.Item
      key={d.id}
      data-testid={`fleet-play-on-${d.id}`}
      className="session-controls-menu-item"
      leftSection={<DeviceIcon device={d} size={16} />}
      onClick={() => setTarget(d)}
    >
      {deviceName(d, d.id)}
      {deviceLocation(d) && <span className="fleet-menu-room"> · {deviceLocation(d)}</span>}
    </Menu.Item>
  );
  return (
    <>
      <ActionMenu
        position="bottom-end"
        withinPortal
        shadow="md"
        dropdownProps={{ 'data-testid': 'fleet-play-menu' }}
        trigger={
          <PlainButton ref={openerRef} data-testid="fleet-play-something" className={`fleet-act fleet-play-something${filled ? ' fleet-act--main' : ''}`}>
            <IconPlayerPlay size={filled ? 18 : 16} aria-hidden />
            Play something…
          </PlainButton>
        }
      >
        <Menu.Label>Play on</Menu.Label>
        {on.map(item)}
        {on.length > 0 && off.length > 0 && <Menu.Label>Off or not heard from</Menu.Label>}
        {off.map(item)}
      </ActionMenu>
      {target && (
        <div className="fleet-top-picker" data-testid="fleet-top-picker">
          <FleetPlayPicker deviceId={target.id} sourceId={target.sourceId ?? target.id} displayName={deviceName(target, target.id)} onClose={close} openerRef={openerRef} />
        </div>
      )}
    </>
  );
}

/** The page's shape before anything is known: the screen that leads, then a line per room, at their own heights. */
function FleetSkeleton() {
  return (
    <LoadingState data-testid="fleet-loading" role="status" label="devices" className="fleet-view fleet-skeleton">
      <div className="fleet-skeleton-first"><Skeleton height={28} width="40%" radius="sm" /></div>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="fleet-skeleton-line"><Skeleton height={20} width={`${60 - (i % 3) * 10}%`} radius="sm" /></div>
      ))}
    </LoadingState>
  );
}

export function FleetView() {
  const { devices, activities, loading, error, connection, statesSettled, statesKnown, unread, registry, store, refresh, retryList } = useFleetContext();
  const { push } = useNav();
  const deviceIds = useMemo(() => devices.map((d) => d.id), [devices]);
  const startStatuses = useStartStatuses(deviceIds);
  // What plays where: a change re-reads "Started by" for every row.
  const playingKey = devices.map((d) => {
    const item = store?.getEntry?.(d.sourceId ?? d.id)?.snapshot?.currentItem;
    return `${d.id}:${d.state ?? ''}:${item?.contentId ?? ''}`;
  }).join('|');
  const startedBy = useStartedByAll(playingKey);
  const [offOpen, setOffOpen] = useState(false);
  // A wide window has room for every screen; the fold is for a phone.
  const wide = useMediaQuery('(min-width: 768px)') === true;

  // First in every state of the page: what is below it can be old, missing or still on its way.
  const lostTouch = connection === 'lost' && (
    <Callout tone="warning" icon={IconPlugConnectedX} data-testid="fleet-connection-warning">
      This device has lost touch with the house. Information may be out of date; it will reconnect automatically.
    </Callout>
  );
  if (error && !loading) {
    return (
      <>
        {lostTouch}
        <StateMessage data-testid="fleet-error" state="error" role="alert" title="Couldn’t load your devices">
          <UiButton density="compact" variant="secondary" onClick={refresh}>Retry</UiButton>
          <details className="error-detail">
            <summary>Technical details</summary>
            {error.message}
          </details>
        </StateMessage>
      </>
    );
  }
  if (loading && unread?.list) {
    return (
      <>
        {lostTouch}
        <StateMessage data-testid="fleet-error" state="error" role="alert" title="Couldn’t read the list of screens">
          <p>The house has not answered. The screens appear here as soon as it does.</p>
          <UiButton density="compact" variant="secondary" onClick={retryList}>Try again</UiButton>
        </StateMessage>
      </>
    );
  }
  // Names and rooms come with the registry, states with the screens' first
  // answers. Until all three are in, or have had their time, the page has nothing true to say.
  if (loading || !(registry?.loaded || unread?.names) || !statesSettled) return <>{lostTouch}<FleetSkeleton /></>;
  if (!devices.length) {
    return <>{lostTouch}<StateMessage state="empty" data-testid="fleet-empty" title="No devices set up yet" /></>;
  }

  const groups = new Map();
  for (const device of devices) {
    const frame = activities?.get(device.id);
    const shared = frame?.activities.flatMap(e => e.contexts ?? [])
      .find(c => c.schema === 'sharedSession' && c.version === 1)?.payload;
    const key = shared ? shared.id ?? shared.sessionId : device;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(device);
  }
  const rows = [...groups.values()].flatMap(group => group.map((device, i) => ({
    ...device, match: group.length > 1 && i === 0,
  })));
  const inUse = (d) => !!activities?.get(d.id)?.activities.length;
  // Large: what plays or is in use now. Lines by room: everything else that is on.
  const now = rows.filter(d => inUse(d) || (isOnNow(d) && ACTIVE_STATES.has(d.displayState ?? d.state)));
  const nowIds = new Set(now.map(d => d.id));
  const on = rows.filter(d => !nowIds.has(d.id) && isOnNow(d));
  let off = rows.filter(d => !nowIds.has(d.id) && !isOnNow(d));
  // With nothing playing every screen is listed, by room, whatever it says of
  // itself: one that turns on or stops reporting changes its line, and no other
  // line moves. A More that would hide one screen is not worth its row either.
  let listed = !now.length || off.length === 1 ? [...on, ...off] : on;
  if (listed.length !== on.length) off = [];
  // With nothing playing, the first screen people watch leads, with what it last played.
  const first = now.length === 0 && listed.length > 1 ? fleetRooms(listed)[0]?.devices[0] ?? null : null;
  if (first) listed = listed.filter(d => d.id !== first.id);
  const rooms = fleetRooms(listed);
  // What a device's card shows, so the cards of a list can share a frame.
  const shownOn = (d) => activityPicture(activities?.get(d.id)) ?? store?.getEntry?.(d.sourceId ?? d.id)?.snapshot?.currentItem ?? null;
  const card = (d, extra = {}) => (
    <FleetCard key={d.id} device={d} activity={activities?.get(d.id)} match={d.match} startStatus={startStatuses.get(d.id) ?? null} startedBy={startedBy.get(d.id) ?? null} {...extra} />
  );
  const offCard = (d) => card(d, { dim: true });
  const offSection = off.length > 0 && (
    <section className="fleet-room fleet-room--off" aria-label="Off or not heard from">
      {(wide || offOpen) && <h2 className="fleet-room-name">Off or not heard from</h2>}
      <ul className="fleet-list">
        {wide ? off.map(offCard) : (
          <TopMoreList
            items={off}
            n={0}
            canTop={() => false}
            moreAs="li"
            testId="fleet"
            moreClassName="fleet-more"
            moreLabel={(count) => `Off or not heard from (${count})`}
            onExpand={(counts) => { setOffOpen(true); mediaLog.listMoreExpanded({ surface: 'devices', shown: counts.shown + now.length + on.length, hidden: counts.hidden }); }}
            renderItem={offCard}
          />
        )}
      </ul>
      {!wide && !offOpen && <p className="fleet-off-names" data-testid="fleet-off-names">{off.map(d => deviceName(d, d.id)).join(', ')}</p>}
    </section>
  );
  return (
    <div data-testid="fleet-view" className="fleet-view">
      {lostTouch}
      <header className="fleet-top">
        <Title order={1} className="fleet-title">Devices</Title>
        {/* With something on, the screens below say it themselves (and the house indicator counts them). */}
        {now.length === 0 && <p className="fleet-summary" data-testid="fleet-summary">{houseSummary(rows, { known: statesKnown !== false })}</p>}
        <HouseQuietBar />
        <PlaySomething rows={rows} filled={now.length === 0} />
        <div className="fleet-admin">
          <PlainButton data-testid="fleet-open-screens" className="fleet-act" onClick={() => push('screens', {})}>
            <IconDevices size={16} aria-hidden />
            Screens
          </PlainButton>
          <PlainButton data-testid="fleet-open-routines" className="fleet-act" onClick={() => push('routines', {})}>
            <IconHistory size={16} aria-hidden />
            Routines
          </PlainButton>
        </div>
      </header>
      {unread?.names && (
        <Callout data-testid="fleet-names-unread" action={<UiButton density="compact" variant="secondary" onClick={registry.refresh}>Try again</UiButton>}>
          Couldn’t read the names and rooms your household gave its screens. They are listed under their set-up names.
        </Callout>
      )}
      {now.length > 0 && (
        <ArtCollection as="ul" className="fleet-now" aria-label="On now" items={now.map(shownOn)}>
          {now.map((d, i) => card(d, { featured: true, lead: i === 0 }))}
        </ArtCollection>
      )}
      {first && (
        <ul className="fleet-now fleet-now--first" data-testid="fleet-first">
          {card(first, { featured: true, lastOn: true, dim: !isOnNow(first) })}
        </ul>
      )}
      <div className="fleet-rooms">
        {rooms.map(({ room, devices: list }) => (
          <section className="fleet-room" key={room}>
            <h2 className="fleet-room-name">{room}</h2>
            <ArtCollection as="ul" className="fleet-list" items={list.map(shownOn)}>
              {list.map(d => card(d, { inRoom: room !== NO_ROOM, dim: !isOnNow(d) }))}
            </ArtCollection>
          </section>
        ))}
        {offSection}
      </div>
    </div>
  );
}

export default FleetView;
