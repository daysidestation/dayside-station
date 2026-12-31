import { chapterTarget } from '../../../../../__capabilities/playback/browser/chapters.mjs';
// shell/TransportBar.jsx
// The one control bar bound to any session controller — Now Playing (this
// device) and a screen's Remote (Peek). Now Playing ruling (2026-11-27): one
// row in three zones, aligned to the picture's edges —
//   lead:   what plays (title and subtitle), when the caller passes it;
//   centre: prev · back 10 s · play/pause (filled) · forward 10 s · next;
//   end:    volume (slider on a pointer device, −/+ on touch, never both) ·
//           (a long press on volume opens a screen's mix: the Sound sheet) ·
//           subtitles/audio · speed, or ⚙ (Speed, then the caller's settings) ·
//           Play on… (the caller's) · More ⋯ (Stop, then the caller's items).
// Every command is issued through the selected session controller. The
// optional command adapter lets Peek retain its pending-state policy without
// creating a second surface.
import { adjustableNonMusic } from '../../../../../__capabilities/playback/browser/contracts.mjs';
import { reportedVolume } from '@shared-contracts/media/shapes.mjs';
import { supportsPlaybackQuality } from '@shared-contracts/media/playbackQuality.mjs';
import { useSessionTimeline } from '../controller/useSessionTimeline.js';
import Skeleton, { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { ActionIcon, Menu, Tooltip } from '@mantine/core';
import { PlainButton } from "../shared/PlainButton.jsx";
import {
  IconDots,
  IconMinus,
  IconPlus,
  IconPlayerStopFilled,
  IconPlayerSkipBackFilled,
  IconPlayerSkipForwardFilled,
  IconRewindBackward10,
  IconRewindForward10,
  IconSettings,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-react';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import { useSessionController } from "../controller/useSessionController.js";
import { useIntent } from "../peek/useIntent.js";
import { showsIntent, intentCue, intentWords } from "../peek/intent.js";
import { PeekContext } from "../peek/PeekContext.js";
import { shownQueueIndex } from "../peek/intentControls.js";
import { commandFailureCopy, playbackRateLabel } from "./stateCopy.js";
import { PlayerFeatureControls, TrackButtons, useSlideshowStopGuard, useTrackIntent } from "./PlayerFeatureControls.jsx";
import mediaLog from "../logging/mediaLog.js";
import { hasOtherSongs } from '../../../../../shared/contracts/media/soundMove.mjs';
import { PhoneMixerSheet, useRemoteMix } from "../../../../../__capabilities/audio-mix/browser/public.js";
import { useSpeakerVolume } from "./useSpeakerVolume.js";
import "./NowPlaying.scss";

const PLAYING_STATES = new Set(['playing', 'buffering']);
const SOUND_HOLD_MS = 600;
const SOUND_HOLD_SLOP_PX = 10;

/**
 * A long press on the volume control opens the screen's Sound sheet; there
 * is no button for it. A short press is the control's own (a step, or the
 * slider). A press that moves (a slider drag) is never a hold, and the
 * release after a hold does nothing.
 */
function useSoundHold(enabled, onHold) {
  const press = useRef(null);
  const timer = useRef(null);
  const swallow = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!enabled) return {};
  const cancel = () => { clearTimeout(timer.current); timer.current = null; };
  return {
    onPointerDownCapture: (e) => {
      if (e.button != null && e.button !== 0) return;
      swallow.current = false;
      press.current = { x: e.clientX ?? 0, y: e.clientY ?? 0, fired: false };
      cancel();
      timer.current = setTimeout(() => {
        if (!press.current) return;
        press.current.fired = true;
        onHold();
      }, SOUND_HOLD_MS);
    },
    onPointerMoveCapture: (e) => {
      const p = press.current;
      if (!p || p.fired) return;
      if (Math.abs((e.clientX ?? p.x) - p.x) > SOUND_HOLD_SLOP_PX || Math.abs((e.clientY ?? p.y) - p.y) > SOUND_HOLD_SLOP_PX) cancel();
    },
    onPointerUpCapture: (e) => {
      cancel();
      if (press.current?.fired) { e.preventDefault(); e.stopPropagation(); swallow.current = true; }
      press.current = null;
    },
    onPointerCancelCapture: () => { cancel(); press.current = null; },
    onClickCapture: (e) => {
      if (!swallow.current) return;
      swallow.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onContextMenuCapture: (e) => e.preventDefault(),
  };
}
// On a screen these are intents (peek/intent.js): their words name the screen
// and the control ("Office is still paused"), so the generic failure line
// stays out of their way.
// Next and Previous are the item intent: Peek's status line says what came of them.
const INTENT_ACTIONS = new Set(['play', 'pause', 'stop', 'setVolume', 'skipNext', 'skipPrev']);
const OFFLINE_COPY = commandFailureCopy({ code: 'DEVICE_OFFLINE' });
const SKIP_STEP_S = 10;
const VOLUME_STEP = 10;
// 1× → 1.25× → 1.5× → 2× → 0.75× → 1×
const RATE_CYCLE = [1, 1.25, 1.5, 2, 0.75];

function nextRate(rate) {
  const idx = RATE_CYCLE.indexOf(rate);
  return RATE_CYCLE[(idx + 1) % RATE_CYCLE.length] ?? 1;
}

/** True on a touch-first device (pointer: coarse), where drags are unreliable. */
export function useCoarsePointer() {
  const query = '(pointer: coarse)';
  const read = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(query).matches : false);
  const [coarse, setCoarse] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(query);
    const onChange = () => setCoarse(list.matches);
    list.addEventListener?.('change', onChange);
    return () => list.removeEventListener?.('change', onChange);
  }, []);
  return coarse;
}

/** At most one volume send per this many ms while a screen's slider is dragged. */
export const VOLUME_DRAG_THROTTLE_MS = 150;

/**
 * A drag on the volume slider is one gesture. While it lasts the thumb is the
 * finger's (local drag state), never a report or an intent that lags it.
 * Sends are rate-limited to one per `throttleMs` (an input-rate limit, not an
 * intent timing; each send opens a newer intent that supersedes the last), and
 * the last value always goes out. The gesture ends once the pointer is up and
 * that last value is sent; the thumb then shows the intent until confirmed.
 * `throttleMs` 0 sends every change (this device's own player).
 */
function useVolumeDrag({ onSet, throttleMs }) {
  const [dragValue, setDragValue] = useState(null);
  const gesture = useRef({ down: false, latest: null, sent: null, lastAt: -Infinity, timer: null });
  const onSetRef = useRef(onSet);
  onSetRef.current = onSet;

  const settle = () => {
    const g = gesture.current;
    if (!g.down && g.timer == null && g.latest === g.sent) {
      g.latest = null;
      g.sent = null;
      setDragValue(null);
    }
  };
  const flush = () => {
    const g = gesture.current;
    g.timer = null;
    if (g.latest != null && g.latest !== g.sent) {
      g.sent = g.latest;
      g.lastAt = Date.now();
      onSetRef.current(g.latest);
    }
    settle();
  };
  const schedule = () => {
    const g = gesture.current;
    const wait = g.lastAt + throttleMs - Date.now();
    if (wait > 0) {
      if (g.timer == null) g.timer = setTimeout(flush, wait);
      return;
    }
    if (g.timer != null) { clearTimeout(g.timer); g.timer = null; }
    flush();
  };
  const releaseRef = useRef(null);
  releaseRef.current = () => {
    const g = gesture.current;
    if (!g.down) return;
    g.down = false;
    if (g.timer == null) flush(); else settle();
  };

  useEffect(() => {
    const onUp = () => releaseRef.current?.();
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      // Closed within the throttle window: the last dragged level still goes out.
      const g = gesture.current;
      if (g.timer != null) {
        clearTimeout(g.timer);
        g.timer = null;
        if (g.latest != null && g.latest !== g.sent) {
          g.sent = g.latest;
          onSetRef.current(g.latest);
        }
      }
    };
  }, []);

  return {
    dragValue,
    onPointerDown: () => { gesture.current.down = true; },
    onChange: (value) => {
      gesture.current.latest = value;
      setDragValue(value);
      schedule();
    },
  };
}

/**
 * Volume (owner ruling 2026-11-27): a short slider on a pointer device, -/+
 * steps on touch, never both on one device. The level is a tooltip and an
 * aria value, never a printed number in the bar. `onStep(n)` counts from the
 * asked level on a screen (the intent), not the last report.
 * `volume`: 0 to 100, or null for one that is not known: an empty track that changes nothing. At 0 it says Muted.
 * `relative`: the device takes each step itself, so − / + work also while the level is not known.
 */
export function VolumeControl({ label: control = 'Volume', volume, disabled: off, onSet, onStep, coarse, throttleMs, intentAttr, step = 1, stepSize = VOLUME_STEP, relative = false }) {
  const drag = useVolumeDrag({ onSet, throttleMs });
  const known = Number.isFinite(volume);
  const disabled = off || !known;
  const stepOff = off || !(known || relative);
  const shown = known ? drag.dragValue ?? volume : 0;
  const muted = known && shown <= 0;
  const label = !known ? 'Not known yet' : muted ? 'Muted' : `${shown}%`;
  const name = !known ? `${control} not known yet` : muted ? `${control}, Muted` : control;
  const Icon = muted ? IconVolumeOff : IconVolume;
  const level = <span className="media-sr-only" data-testid="np-volume-level">{label}</span>;
  if (!coarse) {
    return (
      <Tooltip label={!known || muted ? name : `Volume ${label}`} withinPortal>
        <span className="np-volume-group np-volume-group--slider" data-intent={intentAttr}>
          <Icon size={18} aria-hidden="true" className="np-volume-icon" />
          <input
            type="range"
            data-testid="np-volume"
            className={`np-volume${known ? '' : ' np-volume--unknown'}`}
            min={0}
            max={100}
            step={step}
            value={shown}
            aria-label={name}
            aria-valuetext={label}
            disabled={disabled}
            data-intent={intentAttr}
            style={{ '--np-volume-fill': `${shown}%` }}
            onPointerDown={drag.onPointerDown}
            onChange={(e) => { if (known) drag.onChange(Number(e.target.value)); }}
          />
          {level}
        </span>
      </Tooltip>
    );
  }
  return (
    <span className="np-volume-group np-volume-group--steps" role="group" aria-label={name} data-testid="np-volume" data-intent={intentAttr} data-muted={muted || undefined} title={!known || muted ? name : `Volume ${label}`}>
      <ActionIcon
        className="np-volume-step"
        variant="subtle"
        color="gray"
        size={44}
        aria-label="Decrease volume"
        disabled={stepOff || (known && volume <= 0)}
        onClick={() => onStep(-stepSize)}
      >
        <IconMinus size={18} />
      </ActionIcon>
      <Icon size={18} aria-hidden="true" className="np-volume-icon" />
      {level}
      <ActionIcon
        className="np-volume-step"
        variant="subtle"
        color="gray"
        size={44}
        aria-label="Increase volume"
        disabled={stepOff || (known && volume >= 100)}
        onClick={() => onStep(stepSize)}
      >
        <IconPlus size={18} />
      </ActionIcon>
    </span>
  );
}

/** Whether a screen has said that it plays nothing and has nothing waiting. One that has said nothing has not. */
export const nothingLinedUp = (snapshot, itemIntent) => Boolean(snapshot) && !snapshot.currentItem && !snapshot.queue?.items?.length
  && !PLAYING_STATES.has(snapshot.state) && !itemIntent?.showIntent;

/**
 * The bar. `lead` (title block), `playOn` (the caller's Play on… / Move to…),
 * `moreItems` (Menu items after Stop) and `trailing` (e.g. Shrink) are
 * optional slots, so this device and a screen share one layout. With no
 * `moreItems`, Stop is a button, not a menu of one. `compact` is one row for
 * a small window: volume, transport, the rest; no Previous or Next while
 * there is nowhere to go. `idleAction`: what to do while nothing is lined up.
 * `comingBack`: a speaker dropped out and will go on by itself, so its music is still lined up.
 * `volumeOnly`: what is on has no player to work (an app with controls of its own), and the screen still has its volume.
 */
export function TransportBar({
  target, snapshot: snapshotOverride = null, onCommand = null, pendingActions = {}, targetLabel = null,
  availability = null, lead = null, playOn = null, moreItems = null, settingsItems = null, trailing = null,
  seekReason = true, compact = false, idleAction = null, comingBack = false, volumeOnly = false,
}) {
  const coarse = useCoarsePointer();
  const session = useSessionController(target);
  const snapshot = snapshotOverride ?? session.snapshot;
  const { transport, config, capabilities } = session;
  const [commandFeedback, setCommandFeedback] = useState(null);
  const [guardStop, stopGuardDialog] = useSlideshowStopGuard(target, snapshotOverride);
  const commandGeneration = useRef(0);
  const targetKey = target === 'local' ? 'local' : target?.deviceId ?? 'unknown';
  const targetGeneration = useRef(0);
  const activeTargetKey = useRef(targetKey);
  const moreRef = useRef(null);
  // A rejection can arrive in the same commit that changes target, before an
  // effect has had a chance to run. Advance the generation during render as
  // well so an old target can never write feedback into the new surface.
  if (activeTargetKey.current !== targetKey) {
    activeTargetKey.current = targetKey;
    targetGeneration.current += 1;
    commandGeneration.current += 1;
  }
  useEffect(() => {
    setCommandFeedback(null);
  }, [targetKey]);

  const currentItem = snapshot?.currentItem ?? null;
  const queueItems = snapshot?.queue?.items ?? [];
  const hasReadyQueue = !currentItem && queueItems.length > 0;
  const hasPlayableItem = !!currentItem || hasReadyQueue;
  const remoteId = target === 'local' ? null : target?.deviceId;
  // A screen's play/pause and Stop: the asked state shows until the screen
  // reports it; the button stays live, a newer press supersedes.
  const playIntent = useIntent(remoteId, 'playState');
  const stopIntent = useIntent(remoteId, 'stop');
  const isPlaying = PLAYING_STATES.has(playIntent?.showIntent ? playIntent.value : snapshot?.state);
  const playsQueue = hasReadyQueue && !isPlaying;
  const playIntentAttr = showsIntent(playIntent?.state) ? playIntent.state : undefined;
  const transportWords = intentWords(stopIntent) ?? intentWords(playIntent);
  const transportCue = intentCue(stopIntent) ?? intentCue(playIntent);
  const repeat = snapshot?.config?.repeat ?? 'off';
  // A screen's volume is an intent (CONTROL_SPECS.volume): the asked level
  // shows, and a step counts from it, until the screen reports it within 2.
  const intents = useContext(PeekContext)?.intents ?? null;
  const reportedLevel = reportedVolume(snapshot?.config);
  const volumeIntent = useIntent(remoteId, 'volume');
  const volume = volumeIntent?.showIntent ? volumeIntent.value : reportedLevel;
  const volumeIntentAttr = showsIntent(volumeIntent?.state) ? volumeIntent.state : undefined;
  const volumeWords = intentWords(volumeIntent);
  const volumeCue = intentCue(volumeIntent);
  // A screen's sound mix (audio-mix §5h). Where the screen says
  // `phoneVolume: 'master'` the single control is its Master channel, a step
  // of the grid per press. Where its real volume is hardware ('output') the
  // single control is that hardware: the device's own volume steps
  // (useSpeakerVolume), − / + only, never Master; Master stays in the Sound
  // sheet. A screen with no mix keeps the session volume path. The Sound
  // sheet draws every channel the screen advertises.
  const mix = useRemoteMix(remoteId);
  const mixMaster = mix.advertisement?.phoneVolume === 'master' ? mix.view?.channels?.master ?? null : null;
  const mixStep = mix.view?.step ?? 5;
  const [soundOpen, setSoundOpen] = useState(false);
  useEffect(() => { setSoundOpen(false); }, [targetKey]);
  const hardwareVolume = mix.advertisement?.phoneVolume === 'output';
  const speaker = useSpeakerVolume(remoteId, hardwareVolume);
  const soundHold = useSoundHold(Boolean(mix.advertisement), () => {
    mix.clearRefusal();
    setSoundOpen(true);
    mediaLog.nowPlayingSoundOpened?.({ target: targetKey });
  });
  const mixWords = hardwareVolume ? speaker.words
    : mix.refusal?.channel === 'master' && mixMaster ? mix.refusal.words : null;
  // A screen's speed is an intent (peek/intent.js): the asked rate shows, and
  // the next press steps from it, until the screen reports it. Three fast
  // presses all sent 1.25 when this read the snapshot alone (2026-12-02).
  const rateIntent = useIntent(target === 'local' ? null : target?.deviceId, 'rate');
  const rate = rateIntent?.showIntent ? rateIntent.value : (snapshot?.config?.playbackRate ?? 1);
  // Pending is quiet (announced only); Lost and the words after an unmet
  // change show. Lost greys the asked rate, like the seek bar's.
  const rateLost = rateIntent?.state === 'lost';
  const rateWords = intentWords(rateIntent);
  const rateCue = intentCue(rateIntent);
  const rateIntentAttr = rateLost ? 'lost' : undefined;
  // A screen's track pick (the bar's Subtitles / Audio chips, M28): a refusal
  // or an unmet change says why here, naming the screen; the chips show the
  // asked track meanwhile (TrackButtons).
  const trackWords = useTrackIntent(target).words;
  const showSpeed = adjustableNonMusic(snapshot);
  // ⚙ holds Speed with the caller's own settings; Speed alone is a button of its own.
  const hasMoreSettings = Boolean(settingsItems && session.controller?.quality?.setOverrides && supportsPlaybackQuality(currentItem));
  const speedCapability = capabilities?.speed;
  const canSetRate = typeof config.setPlaybackRate === 'function'
    && speedCapability?.available !== false;
  const speedUnavailableReason = speedCapability?.reason
    ?? 'Playback speed is not available for this screen';
  const controlsAvailable = availability?.available !== false;
  const unavailableReason = availability?.reason ?? 'Playback controls are unavailable for this screen';

  const items = queueItems;
  // A screen's Next / Previous is an item intent: the neighbours are the
  // asked item's while it is open, so a second press steps on from it.
  const itemIntent = useIntent(remoteId, 'item');
  const itemIntentAttr = showsIntent(itemIntent?.state) ? itemIntent.state : undefined;
  const currentIndex = shownQueueIndex(snapshot, itemIntent);
  const idle = controlsAvailable && nothingLinedUp(snapshot, itemIntent);
  // Neighbor checks mirror advancement.js: skipPrev never wraps; skipNext
  // wraps only under repeat='all'.
  const { chapters, position, known: placeKnown } = useSessionTimeline(session.controller, snapshot, target);
  const jump = forward => capabilities?.seekable && placeKnown ? chapterTarget(chapters, position, forward) : undefined;
  const previousChapter = jump(false);
  const nextChapter = jump(true);
  const otherSongs = hasOtherSongs(snapshot);
  const hasPrev = previousChapter != null || otherSongs || currentIndex > 0;
  const hasNext = nextChapter != null || otherSongs || currentIndex >= 0
    && (currentIndex < items.length - 1 || (repeat === 'all' && items.length > 1));

  const isLive = capabilities?.live === true || currentItem?.isLive === true;
  const showSeek = !!currentItem && !isLive;
  const canSeek = !!capabilities?.seekable;
  const seekUnavailableReason = capabilities?.reason ?? 'Seeking is not available for this playback';

  const runCommand = (action, operation, seconds) => {
    // Disabled controls are the normal UI boundary; retain this guard for
    // synthetic events and delayed callbacks while a target is unavailable.
    if (!controlsAvailable) return;
    const operationGeneration = ++commandGeneration.current;
    const operationTargetGeneration = targetGeneration.current;
    setCommandFeedback(null);
    const reportFailure = (error) => {
      // A screen's play/pause/stop intent says what went wrong, naming the
      // screen; only "Not sent — device is offline" is more specific.
      if (playIntent && INTENT_ACTIONS.has(action) && commandFailureCopy(error) !== OFFLINE_COPY) return;
      if (commandGeneration.current === operationGeneration
        && targetGeneration.current === operationTargetGeneration) {
        setCommandFeedback(commandFailureCopy(error));
      }
    };
    let pending;
    try {
      if (!onCommand) pending = operation();
      else pending = seconds == null ? onCommand(action, operation) : onCommand(action, operation, seconds);
    } catch (error) {
      reportFailure(error);
      return;
    }
    if (pending && typeof pending.catch === 'function') {
      pending.catch(reportFailure);
    }
  };
  const isPending = (action) => pendingActions?.[action] === true;
  const setVolume = (next) => runCommand('setVolume', () => config.setVolume?.(
    Math.max(0, Math.min(100, Math.round(next)))
  ));
  // Steps count from the asked level (Newest), read at the press, not the render.
  const stepVolume = (delta) => {
    const from = remoteId && intents ? intents.valueOr(remoteId, 'volume', reportedLevel) : volume;
    if (Number.isFinite(from)) setVolume(from + delta);
  };
  const volumeDisabled = !controlsAvailable || typeof config.setVolume !== 'function';
  const stopDisabled = !controlsAvailable || typeof transport.stop !== 'function' || isPending('stop');
  const volumeControl = (
    <div className="np-volume-hold" data-testid="np-volume-hold" style={{ display: 'contents' }} {...soundHold}>
    {hardwareVolume ? (
      <VolumeControl
        volume={speaker.level}
        disabled={speaker.disabled}
        relative={speaker.relative}
        onSet={() => {}}
        onStep={(delta) => speaker.onStep(delta > 0 ? 1 : -1)}
        coarse
        throttleMs={0}
        intentAttr={speaker.disabled ? 'pending' : undefined}
      />
    ) : mixMaster ? (
      <VolumeControl
        volume={mixMaster.muted ? 0 : mixMaster.level}
        disabled={false}
        onSet={(level) => mix.setLevel('master', level)}
        onStep={(delta) => mix.step('master', delta > 0 ? 1 : -1)}
        coarse={coarse}
        throttleMs={VOLUME_DRAG_THROTTLE_MS}
        intentAttr={mix.pending.master ? 'pending' : undefined}
        step={mixStep}
        stepSize={mixStep}
      />
    ) : (
      <VolumeControl
        volume={volume}
        disabled={volumeDisabled}
        onSet={setVolume}
        onStep={stepVolume}
        coarse={coarse}
        throttleMs={remoteId ? VOLUME_DRAG_THROTTLE_MS : 0}
        intentAttr={volumeIntentAttr}
      />
    )}
    </div>
  );
  const askStop = (event) => guardStop((opts) => runCommand('stop', () => transport.stop?.(opts)), moreItems ? moreRef.current : event.currentTarget);
  const stepRate = () => runCommand('setPlaybackRate', () => config.setPlaybackRate?.(nextRate(rate)));
  const speedReasonId = `np-rate-reason-${targetKey}`;

  return (
    <div className="np-transport" data-testid="np-transport">
      {targetLabel && <span className="media-sr-only" data-testid="np-target-label">{targetLabel}</span>}
      {volumeOnly ? <div className="np-bar"><div className="np-bar-end">{volumeControl}</div></div> : <div className={`np-bar${lead ? ' np-bar--lead' : ''}${hasPlayableItem ? '' : ' np-bar--idle'}${compact ? ' np-bar--compact' : ''}`}>
        {compact && <div className="np-bar-start">{volumeControl}</div>}
        {lead && <div className="np-bar-lead">{lead}</div>}
        {idle ? (
          <div className="np-bar-centre np-bar-nothing">{!comingBack && <><span>Nothing is lined up here</span>{idleAction}</>}</div>
        ) : <div className="np-bar-centre" role="group" aria-label="Playback" aria-description={controlsAvailable ? undefined : unavailableReason}>
          {(!compact || hasPrev) && (
            <PlainButton
              data-testid="np-prev"
              className="np-icon-btn"
              aria-label="Previous"
              data-intent={itemIntentAttr}
              disabled={!controlsAvailable || !hasPrev || isPending('skipPrev')}
              onClick={() => previousChapter != null ? runCommand('seekAbs', () => transport.seekAbs(previousChapter), previousChapter) : runCommand('skipPrev', () => transport.skipPrev?.())}
            >
              <IconPlayerSkipBackFilled size={20} />
            </PlainButton>
          )}
          {showSeek && (
            <PlainButton
              data-testid="np-rew"
              className="np-icon-btn"
              aria-label="Back 10 seconds"
              aria-description={controlsAvailable && !canSeek ? seekUnavailableReason : undefined}
              disabled={!controlsAvailable || !canSeek || isPending('seekRel')}
              onClick={() => runCommand('seekRel', () => transport.seekRel?.(-SKIP_STEP_S))}
            >
              <IconRewindBackward10 size={20} />
            </PlainButton>
          )}
          <PlainButton
            data-testid="np-toggle"
            className={`np-icon-btn np-icon-btn--primary${playsQueue ? ' np-icon-btn--words' : ''}`}
            aria-label={isPlaying ? 'Pause' : playsQueue ? 'Play the queue' : 'Play'}
            data-intent={playIntentAttr}
            disabled={!controlsAvailable || !hasPlayableItem || typeof (isPlaying ? transport.pause : transport.play) !== 'function' || isPending(isPlaying ? 'pause' : 'play')}
            onClick={() => runCommand(isPlaying ? 'pause' : 'play', () => (isPlaying ? transport.pause?.() : transport.play?.()))}
          >
            <UiIcon name={isPlaying ? 'pause' : 'play'} size={26} />
            {playsQueue && <span>Play the queue</span>}
          </PlainButton>
          {showSeek && (
            <PlainButton
              data-testid="np-ffw"
              className="np-icon-btn"
              aria-label="Forward 10 seconds"
              aria-description={controlsAvailable && !canSeek ? seekUnavailableReason : undefined}
              disabled={!controlsAvailable || !canSeek || isPending('seekRel')}
              onClick={() => runCommand('seekRel', () => transport.seekRel?.(SKIP_STEP_S))}
            >
              <IconRewindForward10 size={20} />
            </PlainButton>
          )}
          {(!compact || hasNext) && (
            <PlainButton
              data-testid="np-next"
              className="np-icon-btn"
              aria-label="Next"
              data-intent={itemIntentAttr}
              disabled={!controlsAvailable || !hasNext || isPending('skipNext')}
              onClick={() => nextChapter != null ? runCommand('seekAbs', () => transport.seekAbs(nextChapter), nextChapter) : runCommand('skipNext', () => transport.skipNext?.())}
            >
              <IconPlayerSkipForwardFilled size={20} />
            </PlainButton>
          )}
        </div>}

        <div className="np-bar-end">
          {/* Inside the ⚙ menu speed is out of sight, so the bar shows it when it is not 1×. */}
          {showSpeed && hasMoreSettings && rate !== 1 && <span className="np-rate-chip" data-testid="np-rate-chip" data-intent={rateIntentAttr}>{playbackRateLabel(rate)}</span>}
          {!compact && volumeControl}
          <TrackButtons target={target} snapshot={snapshotOverride} />
          {showSpeed && !hasMoreSettings && <ActionIcon
            data-testid="np-rate"
            className="np-icon-btn np-rate-alone"
            variant="subtle"
            color="gray"
            size={44}
            radius="xl"
            data-intent={rateIntentAttr}
            aria-label={`Playback speed: ${playbackRateLabel(rate)}`}
            aria-describedby={controlsAvailable && !canSetRate ? speedReasonId : undefined}
            title={controlsAvailable && !canSetRate ? speedUnavailableReason : 'Playback speed'}
            disabled={!controlsAvailable || !canSetRate || isPending('setPlaybackRate')}
            onClick={stepRate}
          >
            {playbackRateLabel(rate)}
          </ActionIcon>}
          {showSpeed && !hasMoreSettings && controlsAvailable && !canSetRate && (
            <span id={speedReasonId} className="media-sr-only np-control-unavailable">{speedUnavailableReason}</span>
          )}
          {hasMoreSettings && <ActionMenu
            position="top-end"
            withinPortal={false}
            shadow="md"
            dropdownProps={{ 'data-testid': 'np-settings-menu', className: 'np-more-menu' }}
            trigger={
              <ActionIcon
                data-testid="np-settings"
                className="np-icon-btn"
                variant="subtle"
                color="gray"
                size={44}
                radius="xl"
                aria-label="Playback settings"
                title="Playback settings"
              >
                <IconSettings size={20} />
              </ActionIcon>
            }
          >
            {showSpeed && <Menu.Item
              data-testid="np-rate"
              className="np-more-explained"
              aria-label={`Playback speed: ${playbackRateLabel(rate)}`}
              aria-describedby={controlsAvailable && !canSetRate ? speedReasonId : undefined}
              closeMenuOnClick={false}
              disabled={!controlsAvailable || !canSetRate || isPending('setPlaybackRate')}
              rightSection={<span className="np-menu-aside" data-intent={rateIntentAttr}>{playbackRateLabel(rate)}</span>}
              onClick={stepRate}
            >
              <span className="np-more-label">Speed</span>
              {controlsAvailable && !canSetRate && (
                <span id={speedReasonId} className="np-more-explain np-control-unavailable">{speedUnavailableReason}</span>
              )}
            </Menu.Item>}
            {settingsItems}
          </ActionMenu>}
          {playOn}
          {moreItems ? (
            <ActionMenu
              position="top-end"
              withinPortal={false}
              shadow="md"
              dropdownProps={{ 'data-testid': 'np-more-menu', className: 'np-more-menu' }}
              trigger={
                <ActionIcon
                  ref={moreRef}
                  data-testid="np-more"
                  className="np-icon-btn"
                  variant="subtle"
                  color="gray"
                  size={44}
                  radius="xl"
                  aria-label="More"
                  title="More"
                  onClick={() => mediaLog.nowPlayingMoreOpened?.({ target: targetKey })}
                >
                  <IconDots size={20} />
                </ActionIcon>
              }
            >
              <Menu.Item
                data-testid="np-stop"
                aria-label="Stop"
                leftSection={<IconPlayerStopFilled size={16} />}
                disabled={stopDisabled}
                onClick={askStop}
              >
                Stop
              </Menu.Item>
              <Menu.Divider />
              {moreItems}
            </ActionMenu>
          ) : (
            <ActionIcon data-testid="np-stop" className="np-icon-btn" variant="subtle" color="gray" size={44} radius="xl"
              aria-label="Stop" title="Stop" disabled={stopDisabled} onClick={askStop}>
              <IconPlayerStopFilled size={20} />
            </ActionIcon>
          )}
          {trailing}
        </div>
      </div>}

      {/* The seek bar says it itself where one is shown (seekReason=false): never twice. */}
      {!volumeOnly && (seekReason || isLive) && !!currentItem && !canSeek && (
        <div className="np-control-unavailable" role="status">{seekUnavailableReason}</div>
      )}
      {/* A reachable screen with nothing on needs no reason: its status says
          nothing is playing, and the play button waits for an item. */}
      {(!controlsAvailable || (!hasPlayableItem && !snapshot)) && (
        <div className="np-control-unavailable" role="status">{unavailableReason}</div>
      )}
      {commandFeedback && <div className="np-command-feedback" data-testid="np-command-feedback" role="status">{commandFeedback}</div>}
      {/* A screen's play/pause or Stop gap: the pending cue is announced (the
          button already shows the asked state); Lost and the words after an
          unmet change show. */}
      {transportCue && <span className="media-sr-only" role="status" data-testid="np-play-cue">{transportCue}</span>}
      {!commandFeedback && transportWords && (
        <div className="np-command-feedback" data-testid="np-play-words" role="status">{transportWords}</div>
      )}
      {/* A screen's volume gap: the pending cue is announced (the level
          already shows the asked value); Lost and the words after an unmet
          change show. */}
      {volumeCue && <span className="media-sr-only" role="status" data-testid="np-volume-cue">{volumeCue}</span>}
      {/* A refused Master press says why (the sheet has its own status line). */}
      {!soundOpen && mixWords && (
        <div className="np-command-feedback" data-testid="np-mix-words" role="status">{mixWords}</div>
      )}
      {!commandFeedback && volumeWords && (
        <div className="np-command-feedback" data-testid="np-volume-words" role="status">{volumeWords}</div>
      )}
      {/* A screen's speed gap: the pending cue is announced (the label already
          shows the asked rate); the words after a gap closes unmet show, unless
          a command failure already says why. */}
      {showSpeed && !volumeOnly && rateCue && (
        <span className="media-sr-only" role="status" data-testid="np-rate-cue">{rateCue}</span>
      )}
      {showSpeed && !commandFeedback && rateWords && (
        <div className="np-command-feedback" data-testid="np-rate-words" role="status">{rateWords}</div>
      )}
      {!commandFeedback && trackWords && (
        <div className="np-command-feedback" data-testid="pf-track-words" role="status">{trackWords}</div>
      )}
      <PlayerFeatureControls target={target} snapshot={snapshotOverride} withTracks={false} />
      {stopGuardDialog}
      {mix.advertisement && (
        <Sheet open={soundOpen} onClose={() => setSoundOpen(false)} title="Sound">
          <PhoneMixerSheet
            deviceId={remoteId}
            speaker={mix.advertisement.phoneVolume === 'output' ? speaker : null}
          />
        </Sheet>
      )}
    </div>
  );
}

/** The bar before it is known what plays: the round controls, then the sound and the rest. */
/** `idle`: of a screen that had nothing lined up. */
export function TransportShape({ idle = false }) {
  const round = (key, primary = false) => (
    <span key={key} className={`np-icon-btn np-icon-btn--shape${primary ? ' np-icon-btn--primary' : ''}`}><Skeleton circle height="100%" /></span>
  );
  return (
    <div className="np-transport" aria-hidden="true">
      <div className="np-bar np-bar--idle">
        {idle ? <div className="np-bar-centre np-bar-nothing"><SkeletonText width="9.25rem" /><Skeleton height="2.75rem" width="9.75rem" radius="sm" /></div>
          : <div className="np-bar-centre">{round(0)}{round(1)}{round(2, true)}{round(3)}{round(4)}</div>}
        <div className="np-bar-end">
          <span className="np-volume-group np-volume-group--slider"><Skeleton height=".375rem" width="8em" radius="sm" /></span>
          {round(5)}{!idle && round(6)}
        </div>
      </div>
    </div>
  );
}

export default TransportBar;
