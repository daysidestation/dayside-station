import { QualityMenuItem } from "../quality/PlaybackQualityButtons.jsx";
// frontend/src/modules/Media/shell/PeekPanel.jsx
// Remote control for one device. The shared TransportBar remains target-bound;
// this panel draws the screen's intents (peek/intent.js) over its reported
// state: play/pause and the item asked for (Next, Previous, a jump) show at
// once, rather than a second set of transport controls.
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Button, Title, Text, Menu } from '@mantine/core';
import { PlainButton } from "../shared/PlainButton.jsx";
import { PlayedEarlier } from "../household/PlayedEarlier.jsx";
import { CoverArt, CoverArtShape } from "../shared/CoverArt.jsx";
import { useLastPlay, PeekLastArtShape, PeekLastLineShape, PeekLastOnArt, PeekLastOnLine } from "./PeekLastOn.jsx";
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { ReadSlot, SignInButton } from '../shared/ReadSlot.jsx';
import { cannotSee, deviceRefusal } from '../shared/refusal.js';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import { IconPlaylistAdd, IconSwitchHorizontal, IconChevronDown } from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import { browserPreference } from '../../../../../frontend/src/lib/browserPreference.js';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useSessionController } from "../controller/useSessionController.js";
import { usePeek } from "../peek/usePeek.js";
import { useDeviceMissing } from "../fleet/useDeviceMissing.js";
import { NotFoundView } from "./NotFoundView.jsx";
import { useDevice } from "../fleet/useDevice.js";
import { statusIn } from "../fleet/fleetStatus.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { LIST_WAIT_MS } from "../fleet/useConnection.js";
import { useEnded } from "../shared/waits.jsx";
import mediaLog from "../logging/mediaLog.js";
import { awayReason, deviceName, nameAndPlace, nameWithPlace } from "../fleet/deviceDisplay.js";
import { DeviceIcon } from "../fleet/DeviceIcon.jsx";
import { useIntent } from "../peek/useIntent.js";
import { intentCue, intentWords } from "../peek/intent.js";
import { shownQueueIndex } from "../peek/intentControls.js";
import { useNav } from "./NavProvider.jsx";
import { QueuePanel, QueueShape } from "./QueuePanel.jsx";
import { SeekBar, SeekBarShape } from "./SeekBar.jsx";
import { TransportBar, TransportShape, nothingLinedUp } from "./TransportBar.jsx";
import { useOpenDocument } from '../fleet/useOpenDocument.js';
import { showsDocument } from '../fleet/openDocument.js';
import { ActivityControls } from "../fleet/ActivityControls.jsx";
import { ActivityView, activityPicture } from "../fleet/ActivityView.jsx";
import { isGame } from "../cast/gameTargets.js";
import { speakerAway } from "../cast/speakerStart.js";
import { endsItself } from '../../../../../frontend/src/lib/deviceActivity/activityActions.js';
import { ReadingControls } from "./ReadingControls.jsx";
import PageRemote, { PagesShape } from "./PageRemote.jsx";
import { usePagesOnTheWay } from '../cast/pagesSent.js';
import { hasPages } from "./useScreenPages.js";
import { remoteStatusLine, playbackStateLabel } from "./stateCopy.js";
import { heroSubtitle } from "./nowPlayingModel.js";
import { playOf } from "../house/playOf.js";
import { useRemoteStopFeedback } from "./useRemoteStopFeedback.js";
import { SessionControlFrame } from "../controller/SessionControlFrame.jsx";
import { SessionControlsPanel, SessionControlMenuItems, countdownOwnsItem } from "./SessionControlsPanel.jsx";
import { useSearchLauncher } from "./SearchLauncherContext.js";
import { LineUpOffer } from "./LineUpOffer.jsx";
import { MoveToMenu } from "./MoveToMenu.jsx";
import { StartedByLine } from "../house/RowExtras.jsx";
import { TopMoreMenu } from '@/lib/ui/TopMore.jsx';
import { rankScreens, screenCanTop, SCREEN_TOP_N } from "../fleet/screenRanking.js";
import { liveRank } from "../fleet/browserLiveness.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { RehearsalPanel } from "../content-filter/rehearsal/RehearsalPanel.jsx";

import { ZoomJoinDialog } from '../meetings/ZoomJoinDialog.jsx';
import { zoomAvailability } from '../meetings/zoomApi.js';
import { ItemTitle, titleSaid } from '../household/ItemTitle.jsx';

function PeekZoom({ deviceId, name }) {
  const [answer, setAnswer] = useState(null);
  const [attempt, ask] = useReducer((n) => n + 1, 0);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    zoomAvailability(deviceId, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setAnswer(result);
    });
    return () => controller.abort();
  }, [deviceId, attempt]);

  // Only a device without Zoom has no button. One this person may not use, or whose answer was lost, says so.
  if (!answer || (!answer.available && !answer.reason)) return null;
  if (answer.reason === 'failed') return <Button variant="light" title={`Couldn’t check Zoom on ${name}`} onClick={ask}>Check Zoom again</Button>;
  if (answer.reason) {
    const words = answer.reason === 'signed-out' ? `Sign in to join Zoom on ${name}` : `You can’t join Zoom on ${name} from here`;
    return <p className="peek-zoom-refused" role="note">{words}</p>;
  }
  return (
    <>
      <Button variant="light" onClick={() => setOpened(true)}>Join Zoom</Button>
      <ZoomJoinDialog deviceId={deviceId} deviceName={name} opened={opened} onClose={() => setOpened(false)} />
    </>
  );
}

/** What a screen plays and its controls, before the screen has said. */
export function PeekPlayerShape() {
  return (
    <div className="peek-main" aria-hidden="true">
      <div className="np-head np-head--remote">
        <CoverArtShape alone className="np-art np-art--remote" />
        <div className="np-titles">
          <div className="now-playing-title peek-item-title"><SkeletonText width="9em" /></div>
          <div className="np-subtitle"><SkeletonText width="7em" /></div>
          <Text component="div" size="sm" className="peek-status np-where"><SkeletonText width="4em" /></Text>
        </div>
      </div>
      <SeekBarShape />
      <TransportShape />
      {/* The session's own controls stand here: usually none, and a row's gap. */}
      <div />
    </div>
  );
}

/** A screen that had nothing on last time: its last play's picture, its state, its controls. */
export function PeekIdleShape() {
  return (
    <div className="peek-main" aria-hidden="true">
      <div className="np-head np-head--remote">
        <PeekLastArtShape />
        <div className="np-titles">
          <Text component="div" size="sm" className="peek-status np-where"><SkeletonText width="9em" /></Text>
          <PeekLastLineShape />
        </div>
      </div>
      <TransportShape idle />
    </div>
  );
}

// The screens that had nothing on when this browser last showed them: their page is laid out
// around what played earlier, so the wait is drawn that way too.
const idleScreens = browserPreference('media.device.idle', [], (raw) => {
  const saved = JSON.parse(raw);
  return Array.isArray(saved) ? saved : null;
});

/** One device's page. A device the house does not have says so. */
export function PeekPanel({ deviceId }) {
  return useDeviceMissing(deviceId) ? <NotFoundView /> : <DevicePage deviceId={deviceId} />;
}

function DevicePage({ deviceId }) {
  const { enterPeek, exitPeek } = usePeek();
  useEffect(() => {
    enterPeek(deviceId);
    return () => exitPeek(deviceId);
  }, [deviceId, enterPeek, exitPeek]);

  const ctl = useSessionController({ deviceId });
  const realSnap = ctl.snapshot;
  const { device, entry } = useDevice(deviceId);
  const { push, pop, backDestination, nameEntry } = useNav();
  const visit = useRef(null);
  useLayoutEffect(() => {
    visit.current = {};
    return () => { visit.current = null; };
  }, [deviceId]);
  const captureLocalMoveNavigation = () => {
    // A stopped screen can remove MoveToMenu before its claim settles. The
    // selected Peek visit still owns navigation until the user leaves it.
    const startedIn = visit.current;
    return () => {
      if (startedIn && visit.current === startedIn) push('now-playing', {});
    };
  };
  const fleet = useContext(FleetContext);
  const devices = fleet?.devices ?? [];
  const status = statusIn(fleet, device ?? { id: deviceId }, entry);
  // Until the screens have given their first answers, one without a report is not yet known.
  const waiting = !realSnap && !entry?.offline && fleet?.statesSettled === false;
  // Without a report, whether this viewer may see what the device does is the reason nothing is known.
  const refusal = !realSnap && !entry?.offline ? deviceRefusal(fleet?.activityAccess, deviceId) : null;
  const answer = useEnded(waiting ? 'loading' : 'loaded', fleet?.retryList, { of: deviceId, limit: LIST_WAIT_MS });
  // Steer another screen in one step (STEER.1b/AC3): the controls move to it; my aim is untouched.
  // Every screen with something on, then the few this browser uses most; the
  // rest under More.
  const { screenWeightsFor } = usePlayDestination();
  const switchWeights = screenWeightsFor(null);
  const steerable = devices.filter((d) => typeof d?.id === 'string' && d.id !== deviceId);
  const onNowIds = steerable.filter((d) => liveRank(d) <= 1).map((d) => d.id);
  const otherScreens = rankScreens(steerable, { preferredIds: onNowIds, weights: switchWeights });
  const usedFirst = screenCanTop({ weights: switchWeights });
  // The three slots are for screens beyond the ones with something on.
  const switchCanTop = (d) => !onNowIds.includes(d.id) && usedFirst(d);
  const switchTo = (toId) => {
    mediaLog.peekSwitched({ from: deviceId, to: toId });
    push('device', { deviceId: toId });
  };
  const queueRef = useRef(null);
  const searchLauncher = useSearchLauncher();
  const { queueKeptCount, noteStop } = useRemoteStopFeedback(deviceId, realSnap, entry);

  // Play/pause and the item are the screen's intents (peek/intent.js), shared
  // with the handle, the fleet and the Home rows: the asked state and item
  // show until the screen reports them, a newer press supersedes, nothing is
  // disabled.
  const playIntent = useIntent(deviceId, 'playState');
  const itemIntent = useIntent(deviceId, 'item');
  const snap = useMemo(
    () => (playIntent?.showIntent && realSnap ? { ...realSnap, state: playIntent.value } : realSnap),
    [realSnap, playIntent],
  );

  // While a Next / Previous / jump is open the hero is the item asked for:
  // its queue entry when known, else its title alone. When neither is known
  // (a shuffled Next) the hero stays on the current item and the status line
  // says "Starting the next item on <screen>…".
  const asked = itemIntent?.showIntent && (itemIntent.value?.title || itemIntent.value?.queueItemId)
    ? itemIntent.value : null;
  const askedUnknown = itemIntent?.showIntent === true && !asked;
  const heroIndex = shownQueueIndex(snap, itemIntent);
  const heroEntry = heroIndex >= 0 ? snap?.queue?.items?.[heroIndex] ?? null : null;
  const shownItem = asked
    ? (asked.queueItemId != null && heroEntry?.queueItemId === asked.queueItemId ? heroEntry : { contentId: asked.contentId, title: asked.title })
    : snap?.currentItem ?? null;
  const itemTitle = titleSaid(shownItem);
  const heroSub = heroSubtitle(shownItem, heroEntry);
  // An asked item may come without its picture: the one that is on stays until it does.
  const heroPicture = [shownItem, heroEntry, asked ? snap?.currentItem : null].find((it) => it?.thumbnail) ?? null;
  const heroArt = heroPicture?.thumbnail ?? null;
  // A track's artist and album come after its title. Once this screen's items have such a line, its height is kept.
  const [subFor, setSubFor] = useState(null);
  if (heroSub && subFor !== deviceId) setSubFor(deviceId);
  const subLine = heroSub ?? (shownItem && subFor === deviceId ? '\u00a0' : null);
  // The item's gap: a quiet cue while pending, plain words when it did not
  // happen or the screen cannot be reached. This status line is the only
  // owner of the item's cue and words (the queue only marks the asked row),
  // except while the countdown banner owns them (Play now): one live region
  // per gap.
  const countdownIntent = useIntent(deviceId, 'countdown');
  const bannerOwnsItem = countdownOwnsItem(countdownIntent, realSnap?.controls);
  const itemCue = intentCue(itemIntent);
  const itemWords = intentWords(itemIntent);
  const itemAnnounced = bannerOwnsItem ? null : (itemCue ?? itemWords);
  const statusLine = remoteStatusLine(snap?.state, itemTitle);
  const location = nameAndPlace(device, deviceId).place;
  // An open document has pages in place of a clock: its controls take the
  // place of the seek bar and the transport row until it closes.
  const openDocument = useOpenDocument(deviceId);
  const reading = (!!openDocument || showsDocument(realSnap)) && !!ctl.controller?.reading;
  const statePending = playIntent?.showIntent === true;
  const itemPending = itemIntent?.showIntent === true;
  const calledBy = deviceName(device, deviceId);
  const availability = useMemo(() => {
    const away = awayReason({ offline: entry?.offline, isStale: entry?.isStale }, calledBy);
    if (away) return { available: false, reason: away };
    if (!realSnap) return { available: false, reason: cannotSee(refusal, `what is on ${calledBy}`) ?? `${calledBy} has not said what it is playing` };
    return { available: true };
  }, [entry?.isStale, entry?.offline, realSnap, calledBy, refusal]);

  // Return the actual ack promise to TransportBar. It displays a plain failure
  // when an optimistic remote command cannot be confirmed; swallowing it here
  // would make a rejected command look like success.
  const handleCommand = useCallback((action, invoke) => {
    if (action === 'stop') {
      // Stop is an intent in the controller ("Stopping Office…" until the
      // screen reports it, STEER.3a/AC3); the queue-kept note follows it.
      const result = invoke();
      noteStop(result);
      return result;
    }
    // Play/pause, Next / Previous, a seek, a ±10 s and a speed change are
    // intents in the controller (peek/intent.js): the bar shows the target
    // until the screen reports it, and a newer press replaces the older one
    // (or, for Next, steps on from it) rather than waiting.
    return invoke();
  }, [noteStop]);

  const name = deviceName(device, deviceId);
  // Of a hub that cannot be heard nothing is known, so nothing is promised.
  const away = shownItem || !availability.available ? null : speakerAway(snap, name);
  const knownName = device ? name : null;
  useEffect(() => { nameEntry?.(knownName); }, [nameEntry, knownName]);
  // The app on the screen says itself what it is and what may be done to it, in the words and by the rule of Devices.
  const activity = fleet?.activities?.get(device?.id ?? deviceId) ?? null;
  // In use for something the player does not show: the hero is that, until a report comes without it. What was only
  // heard of before stays too, and the page says that it is not sure.
  const told = !shownItem && !reading && !waiting && !refusal && !away;
  const inUse = told && status.now && activity ? activity : null;
  const inUsePicture = inUse && activityPicture(inUse);
  const markedAbove = status.is !== 'on' && !waiting;
  const openApp = told && status.app && fleet?.connection !== 'lost';
  // Nothing on: the hero says what this screen last played.
  const idle = !shownItem && !inUse;
  // Read while something else is on too, so that it is there when that ends.
  const lastPlayed = useLastPlay(shownItem ? null : deviceId);
  const lastOn = idle ? lastPlayed.row : null;
  const lastLoading = idle && lastPlayed.loading;
  const hasQueue = (snap?.queue?.items?.length ?? 0) > 0;
  // What this screen played earlier has its own column beside the queue (a
  // wide screen) or follows it (a phone); the queue panel does not repeat it.
  const liveOnly = snap?.currentItem?.isLive === true && (snap?.queue?.items?.length ?? 0) <= 1;
  // On a phone with a queue to steer, what played earlier waits under one
  // line: the queue is the list in use. With nothing queued it is the page's
  // list and stays open, as it does in its own column on a wide window.
  const phone = useMediaQuery('(max-width: 767px)', false, { getInitialValueInEffect: false }) === true;
  const foldHistory = phone && hasQueue && !liveOnly;
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => { setHistoryOpen(false); }, [deviceId]);

  const hasLayout = hasQueue && !liveOnly;
  const wasIdle = useMemo(() => idleScreens.read().includes(deviceId), [deviceId]);
  useEffect(() => {
    if (!realSnap) return;
    const others = idleScreens.read().filter((id) => id !== deviceId);
    idleScreens.write(JSON.stringify(hasLayout ? others : [...others, deviceId]));
  }, [deviceId, hasLayout, !realSnap]); // eslint-disable-line react-hooks/exhaustive-deps

  // What played earlier stands beside a screen with nothing on, and under the controls of any other (on a
  // phone always under them): until the answer says which, or fails to come, it has no place yet.
  const historyPlaced = useRef(null);
  if (!waiting || (wasIdle && !phone) || answer.outcome === 'failed') historyPlaced.current = deviceId;

  const ownEnd = !reading && (isGame(realSnap?.currentItem) || endsItself(activity?.activities, realSnap?.sessionId));
  const appControls = <div className="fleet-app-controls"><ActivityControls deviceId={deviceId} activity={activity} /></div>;
  // With nothing lined up the bar says so and offers the way to change it; else that stands under the queue.
  const addInBar = !waiting && availability.available !== false && nothingLinedUp(snap, itemIntent);
  const addToQueue = searchLauncher && (
    <Button
      data-testid="peek-add-to-queue"
      className={`session-controls-btn peek-add-btn${hasQueue ? '' : ' peek-add-btn--lead'}`}
      variant={hasQueue ? 'subtle' : 'filled'}
      color={hasQueue ? 'gray' : undefined}
      size="sm"
      leftSection={<IconPlaylistAdd size={16} />}
      disabled={availability.available === false}
      onClick={() => searchLauncher.openAddToQueue({ deviceId, name })}
    >
      {`Add to ${name}’s queue`}
    </Button>
  );

  const pages = hasPages(snap?.currentItem);
  const coming = usePagesOnTheWay(deviceId, realSnap?.currentItem?.contentId ?? null);
  // One thing to read has no queue: nothing to repeat, and nothing comes at its end.
  const alone = !!coming || (pages && reading && (snap.queue?.items?.length ?? 0) < 2);
  const startedByLine = snap?.currentItem ? <StartedByLine deviceId={deviceId} contentId={snap.currentItem.contentId ?? null} play={playOf(snap)} /> : null;
  const moveTo = snap?.currentItem ? (
    <MoveToMenu key={deviceId} sourceId={deviceId} available={availability.available !== false} title={itemTitle}
      captureLocalMoveNavigation={captureLocalMoveNavigation} />
  ) : null;
  // The picture, the title and the player's controls. A magazine or a photo has its pages in their place.
  const player = <>
    {/* One hero for the far session (Now Playing ruling 2026-11-27): its
        picture, the title once, a subtitle, and the state in one word. */}
    <div className={`np-head np-head--remote${heroArt || inUse ? '' : ' np-head--bare'}`}>
      {heroArt && (
        <CoverArt alone steady item={heroPicture} iconSize={32} className="np-art np-art--remote" imgTestId="peek-art" />
      )}
      {inUsePicture && <CoverArt key={inUsePicture.id} alone steady item={inUsePicture} iconSize={32} className="np-art np-art--remote" imgTestId="peek-art" />}
      {!heroArt && !inUse && (lastLoading ? <PeekLastArtShape /> : <PeekLastOnArt row={lastOn} />)}
      <div className="np-titles">
        {shownItem && <h2 className="now-playing-title peek-item-title" title={itemTitle ?? undefined} data-testid="peek-item-title" data-intent={itemPending ? itemIntent.state : undefined}><ItemTitle item={shownItem} /></h2>}
        {inUse && <div className="fleet-activity peek-in-use" data-testid="peek-in-use"><ActivityView snapshot={inUse} pictured={false} /></div>}
        {subLine && <div className="np-subtitle">{subLine}</div>}
        <Text
          size="sm"
          className="peek-status np-where"
          data-testid="peek-status"
          data-pending={statePending || itemPending ? 'true' : undefined}
        >
          {/* The screen is named once, in the header; the state is a word. */}
          {itemWords ?? (askedUnknown ? itemCue : null) ?? (reading ? 'Reading' : shownItem ? (playbackStateLabel(snap?.state) || 'Waiting') : (away?.status ?? (inUse && markedAbove ? null : inUse || openApp ? status.doing : statusLine)))}
        </Text>
        {away?.help && <Text size="sm" className="np-where" data-testid="peek-away">{away.help}</Text>}
        {lastLoading ? <PeekLastLineShape /> : <PeekLastOnLine row={lastOn} />}
        {itemAnnounced && <span className="media-sr-only" role="status" data-testid="peek-item-cue">{itemAnnounced}</span>}
        {!pages && startedByLine}
      </div>
    </div>

    {appControls}
    {reading ? <ReadingControls deviceId={deviceId} hotkeys /> : <>
    {snap?.currentItem && !ownEnd && <SeekBar
      target={{ deviceId }}
      availability={availability}
      onCommand={handleCommand}
    />}

    {/* A screen in use whose player never reported has no player to work. */}
    {(realSnap || !inUse) && <TransportBar
      target={{ deviceId }}
      seekReason={false}
      snapshot={snap}
      targetLabel={name}
      onCommand={handleCommand}
      availability={availability}
      volumeOnly={ownEnd}
      playOn={moveTo}
      idleAction={addToQueue}
      comingBack={Boolean(away?.help)}
      settingsItems={availability.available
        ? <QualityMenuItem target={{ deviceId }} targetLabel={name} />
        : null}
      moreItems={<SessionControlMenuItems target={{ deviceId }} targetName={name} />}
    />}
    </>}
  </>;

  return (
    <div data-testid="peek-panel" className={`peek-panel${(waiting ? !wasIdle : hasLayout) && !alone ? '' : ' peek-panel--noqueue'}`}>
      <div className="peek-top">
        <PlainButton data-testid="peek-back" className="np-back-btn" onClick={() => pop()}>
          <UiIcon name="back" /> {backDestination}
        </PlainButton>
        <div className="peek-top-end">
          <PeekZoom key={deviceId} deviceId={deviceId} name={name} />
          {otherScreens.length > 0 && (
            <ActionMenu
              position="bottom-end" withinPortal shadow="md"
              dropdownProps={{ 'data-testid': 'peek-switch-menu' }}
              trigger={
                <Button data-testid="peek-switch" className="session-controls-btn peek-switch" variant="subtle" color="gray" leftSection={<IconSwitchHorizontal size={16} aria-hidden />}>
                  Switch screen
                </Button>
              }
            >
              <Menu.Label>Steer another screen</Menu.Label>
              <TopMoreMenu
                items={otherScreens}
                n={SCREEN_TOP_N}
                keepIds={onNowIds}
                canTop={switchCanTop}
                testId="peek-switch"
                onExpand={(counts) => mediaLog.listMoreExpanded({ surface: 'peek-switch', ...counts })}
                renderItem={(d) => (
                  <Menu.Item key={d.id} data-testid={`peek-switch-${d.id}`} className="session-controls-menu-item" onClick={() => switchTo(d.id)}>
                    {nameWithPlace(d, d.id)}
                  </Menu.Item>
                )}
              />
            </ActionMenu>
          )}
        </div>
      </div>

      {/* The screen is named once: its name, its room, and whether it can be reached. */}
      <div className="peek-heading">
        <Title order={1} className="peek-title">
          <DeviceIcon device={device} size={24} className="peek-title-icon" />{name}
        </Title>
        {location && <span className="peek-location">{location}</span>}
        {markedAbove && <span className="peek-reach" data-testid="peek-state">{status.doing}</span>}
      </div>

      <div className="peek-layout">
      <SessionControlFrame targetKind="remote">
      <section className="peek-main" aria-label="Playback">
        {coming ? <div data-testid="peek-coming">
          <Text size="sm" role="status">{`Opening ${coming.title ?? 'it'} on ${name}…`}</Text>
          <PagesShape />
        </div> : waiting ? <ReadSlot componentId="PeekPanel.DevicePage" regionId="content" name={`what is on ${name}`} refusal={refusal} outcome={answer.outcome} onRetry={answer.retry} placeholder={wasIdle ? PeekIdleShape : PeekPlayerShape} data-testid="peek-loading" /> : pages ? (
          <PageRemote deviceId={deviceId} name={name} title={itemTitle} stale={availability.available === false} hotkeys
            otherwise={player}>{reading ? null : moveTo}</PageRemote>
        ) : player}
        {!waiting && refusal === 'signed-out' && <SignInButton />}
        {pages && startedByLine}
        {pages && (itemWords ?? itemCue) && <Text size="sm" role="status">{itemWords ?? itemCue}</Text>}

        {/* A screen that has reported nothing has no session status to show:
            the bar already says its controls are unavailable. */}
        {realSnap && !ownEnd && <SessionControlsPanel target={{ deviceId }} targetName={name} />}
        {/* The filter rehearsal: only while this screen filters the film it plays. */}
        <RehearsalPanel deviceId={deviceId} snapshot={snap} onCommand={handleCommand} />
        {availability.available && <LineUpOffer target={{ deviceId }} targetName={name} />}

        {queueKeptCount != null && (
          <div className="peek-queue-kept" data-testid="peek-queue-kept" role="status">
            <Text size="sm">Queue kept: {queueKeptCount} item{queueKeptCount === 1 ? '' : 's'}</Text>
            <Button
              data-testid="peek-open-queue"
              size="compact-sm"
              variant="subtle"
              onClick={() => {
                queueRef.current?.scrollIntoView?.({ block: 'start' });
                queueRef.current?.focus?.();
              }}
            >
              Open queue
            </Button>
          </div>
        )}
      </section>

      {!alone && <section key={waiting ? 'shape' : 'queue'} className="peek-queue" aria-label="Queue" ref={queueRef} tabIndex={-1}>
        {waiting ? !wasIdle && (answer.outcome === 'failed' ? <div className="ds-slot__held" aria-hidden="true"><QueueShape /></div>
          : <DataSlot componentId="DevicePage" regionId="Queue" name="the queue" outcome="loading" placeholder={QueueShape} />)
          : <QueuePanel target={{ deviceId }} availability={availability} showPlayedEarlier={false} emptySaid={addInBar && !reading} />}
        {/* Only this device is named here: where this page's own plays go is said by the header, and
            beside this button it read as where the button adds. */}
        {!waiting && addToQueue && !(addInBar && !reading) && (
          <div className="peek-add">
            {addToQueue}
          </div>
        )}
      </section>}
      </SessionControlFrame>

      {historyPlaced.current === deviceId && <div className={`peek-history${foldHistory ? ' peek-history--folded' : ''}`}>
        {foldHistory && (
          <PlainButton
            data-testid="peek-history-toggle"
            className="peek-history-toggle"
            aria-expanded={historyOpen}
            onClick={() => {
              if (!historyOpen) mediaLog.listMoreExpanded({ surface: 'peek-played-earlier', shown: 0, hidden: null });
              setHistoryOpen(open => !open);
            }}
          >
            Played earlier
            <IconChevronDown size={16} aria-hidden />
          </PlainButton>
        )}
        {(!foldHistory || historyOpen) && (
          <PlayedEarlier key={deviceId} screenId={deviceId} waiting={waiting} currentContentId={snap?.currentItem?.contentId ?? null} />
        )}
      </div>}
      </div>
    </div>
  );
}

export default PeekPanel;
