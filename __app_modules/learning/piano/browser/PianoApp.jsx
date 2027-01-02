import { SkeletonStage } from './PianoKiosk/Skeleton.jsx';
import {useActivityStop} from '../../../household/supervision/browser/index.js';
import { StationApp } from '../../../../__capabilities/screen-host/browser/station.mjs';
import { PlaybackSurfaceProvider } from '../../../../__capabilities/playback/browser/public.mjs';
import {suspendChessSounds} from './PianoChessGame/chessSounds.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import useDocumentTitle from '../../../../frontend/src/hooks/useDocumentTitle.js';
import getLogger, { configure as configureLogger } from '../../../../frontend/src/lib/logging/Logger.js';
import { attachPageLifecycleLogging } from '../../../../frontend/src/lib/logging/pageLifecycle.js';
import {
  PianoConfigProvider,
  ActivePianoProvider,
  usePianoKioskConfig,
  usePianoRoster,
} from './PianoKiosk/PianoConfig.jsx';
import { resolvePianoConfig } from './PianoKiosk/pianoConfigModel.js';
import { PianoMidiProvider, usePianoMidi, usePianoMidiNotes, usePianoAnswerKeys } from './PianoKiosk/PianoMidiContext.jsx';
import { PianoUserProvider } from './PianoKiosk/PianoUserContext.jsx';
import { ApproverUnlockProvider, useApproverUnlock } from './PianoKiosk/ApproverUnlockContext.jsx';
import ApproverAreaGate from './PianoKiosk/ApproverAreaGate.jsx';
import { useOnApproverLock } from './PianoKiosk/useOnApproverLock.js';
import { useInactivityReturn } from './PianoKiosk/useInactivityReturn.js';
import { isThoughtfulRoute } from './PianoKiosk/thoughtfulRoutes.js';
import usePianoCurfew from './PianoKiosk/usePianoCurfew.js';
import { shouldPreserveCurfewRoute } from './PianoKiosk/pianoCurfew.js';
import { useAutoStudioEntry } from './PianoKiosk/useAutoStudioEntry.js';
import {
  PianoWakeLockProvider,
  PianoScreenControlProvider,
} from './PianoKiosk/usePianoScreensaver.jsx';
import { usePianoScreensaver } from './PianoKiosk/usePianoScreensaverHooks.js';
import { usePianoScreenOff } from './PianoKiosk/usePianoScreenOff.js';
import { KIOSK_DEVICE_ID, kioskStationName } from './PianoKiosk/kioskDeviceIdentity.js';
import { useFleetDeviceIdentity } from '../../../../__capabilities/screen-host/browser/lifecycle.mjs';
import { useNoSoftKeyboard } from './PianoKiosk/useNoSoftKeyboard.js';
import MashWatch from './PianoKiosk/MashWatch.jsx';
import { useKioskLaunchCommand } from './PianoKiosk/useKioskLaunchCommand.js';
import { openPianoContent, openPianoCourseLesson } from './PianoKiosk/pianoContentOpen.js';
import { PianoPlaybackProvider } from './PianoKiosk/PianoPlaybackContext.jsx';
import { usePianoPlayback } from './PianoKiosk/usePianoPlayback.js';
import { PianoChrome } from './PianoKiosk/PianoChrome.jsx';
import { PianoFullscreenProvider, usePianoFullscreen } from './PianoKiosk/PianoFullscreenContext.jsx';
import { PianoActivity } from './PianoActivity.jsx';
import { useStudentView } from './studentView.js';
import { usePianoSound } from './PianoKiosk/usePianoSound.js';
import { ScreenRefresh } from "../../../../__capabilities/screen-host/browser/refresh.mjs";
import { activitySignal } from './PianoKiosk/activitySignal.js';
import { useResendPractice } from './PianoKiosk/modes/SheetMusic/useResendPractice.js';
import { PianoCastReceiver } from './PianoKiosk/pianoCastReceiver.jsx';
import { StageProvider } from './PianoKiosk/stage/StageProvider.jsx';
import { useStage } from './PianoKiosk/stage/StageContext.js';
import { PianoStage } from './PianoKiosk/stage/PianoStage.jsx';
import StageScore from './PianoKiosk/stage/StageScore.jsx';
import { useDeviceAudience } from "../../../../__capabilities/playback/browser/sessions.mjs";
import { pianoAudience } from "./pianoAudience.js";
import { PianoBreadcrumbProvider } from './PianoKiosk/PianoBreadcrumbContext.jsx';
import { PianoSoundProvider } from './PianoKiosk/PianoSoundContext.jsx';
import { PianoPresetProvider } from './PianoKiosk/usePianoPreset.js';
import { PianoMenu } from './PianoKiosk/PianoMenu.jsx';
import PianoChallengePlacement from './PianoKiosk/PianoChallengePlacement.jsx';
import { PianoPicker } from './PianoKiosk/PianoPicker.jsx';
import { useRenderWatchdog } from './PianoKiosk/useRenderWatchdog.js';
import { installBridgeWifiProbe } from './PianoKiosk/bridgeWifiProbe.js';
import { applyPianoBodyTheme } from "./pianoBodyTheme.js";
import { Videos } from './PianoKiosk/modes/Videos/Videos.jsx';
import { Music } from './PianoKiosk/modes/Music/Music.jsx';
import { Games, PianoRewardCeremonies } from './PianoKiosk/modes/Games/Games.jsx';
import { TogetherInvites } from '../../../games/together/browser/together.mjs';
import { readKioskDeviceId } from './PianoKiosk/kioskDeviceIdentity.js';
import { useSoloKeyTap } from './game-platform/input/useSoloKeyTap.js';
import useSchoolGameAccess from './PianoKiosk/useSchoolGameAccess.js';
import { mayStartGame } from './PianoKiosk/gameStartGate.js';
import { useTestMode } from '../../../../frontend/src/lib/testMode.js';
import { Exercises } from './PianoKiosk/modes/Exercises/Exercises.jsx';
import { Studio } from './PianoKiosk/modes/Studio/Studio.jsx';
import { Producer } from './PianoKiosk/modes/Producer/Producer.jsx';
import { Singalong } from './PianoKiosk/modes/Singalong/Singalong.jsx';
import { Playalong } from './PianoKiosk/modes/Playalong/Playalong.jsx';
import { Composer } from './PianoKiosk/modes/Composer/Composer.jsx';
import PianoTest from './PianoKiosk/modes/Test/PianoTest.jsx';
import KeepAliveVideo from './PianoKiosk/KeepAliveVideo.jsx';
import PianoDesignScale from './PianoKiosk/PianoDesignScale.jsx';
import { useAudioChannel } from '../../../../__capabilities/audio-mix/browser/public.js';
import { PianoMixProvider } from './PianoKiosk/PianoMixContext.jsx';
import { PianoConnectionProvider } from './PianoKiosk/PianoConnectionContext.jsx';
import { usePianoUser } from './PianoKiosk/PianoUserContext.jsx';
import { useIdleGap } from '../../../../frontend/src/lib/identity/useIdleGap.js';
import { useWhoPromptAutoClose } from './PianoKiosk/useWhoPromptAutoClose.js';
import { useAutoMidiHistory } from './PianoKiosk/useAutoMidiHistory.js';
import ProfilePicker from '../../../../frontend/src/lib/identity/ProfilePicker.jsx';
import { ShutdownBlackout, useShutdownLock } from '../../../../frontend/src/hooks/useShutdownLock.js';
// Shared piano tokens first, so the shell's own sheet cascades over them.
import './tokens-style.mjs';
import './components/PianoModePlaceholder.scss';
import { PianoLessonCall, useLessonCall } from './lessonCall/PianoLessonCall.jsx';
import './PianoApp.scss';

/**
 * The app slug this kiosk's events are filed under, on both sides: it becomes
 * `context.app` on every event and the directory name the backend session-file
 * transport writes into (`media/logs/piano-kiosk/*.jsonl`).
 */
export const PIANO_KIOSK_LOG_APP = 'piano-kiosk';

/**
 * A served piano configuration is shared by every browser. Only a matching
 * kiosk owns this device's mix, command receiver and fleet publisher.
 */
function pianoDevice(config) {
  return KIOSK_DEVICE_ID && config.screensaver?.deviceId === KIOSK_DEVICE_ID ? KIOSK_DEVICE_ID : null;
}

// Keep the master at unity until the device mix arrives.
const PIANO_MIX = { app: 'piano', declaration: { channels: [] }, defaults: { master: 100 } };

function PianoFleetPublisher() {
  const { config } = usePianoKioskConfig();
  const deviceId = pianoDevice(config);
  // Online (device-state) and controllable (command receiver: play/pause + media volume, step 5b) are one mount.
  // It sits inside PianoMixProvider because the phone's volume drives the kiosk's media level.
  return <PianoCastReceiver deviceId={deviceId ?? null} />;
}

/**
 * Listens for an approver-initiated app launch from the admin UI and performs it
 * in-page (intent extras need the kiosk bridge's startIntent, which only exists here).
 *
 * Mounted beside ScreensaverDriver so it runs whether or not anyone is at the
 * keyboard — the whole point is that an approver can start a game remotely.
 * The hook's own identity guard drops anything not addressed to this device, so
 * mounting it on a laptop dev tab is harmless.
 *
 * ALSO wires DoNow's `piano.launch` arm (spec §5, surface `piano-kiosk`):
 * `onPianoOpen` resolves a bare contentId via `openPianoContent`
 * (`pianoContentOpen.js`) — reachable today for SheetMusic-shaped
 * (`source:localId`) content ids only, which it navigates to that mode's
 * `sheetmusic/view/*` route; anything else stays a structured warn + no-op
 * (no other piano mode exposes a generic "open by contentId" resolver — see
 * that module's doc comment). Mounted here (not inside useKioskLaunchCommand
 * itself) because this is the one place with both Router context (useNavigate)
 * and this piano's resolved basePath.
 */
export function KioskLaunchListener() {
  const navigate = useNavigate();
  const { basePath } = usePianoKioskConfig();
  const { setCurrentUser } = usePianoUser();
  const { setPlaying, setVideoActive } = usePianoPlayback();
  const { sendPanic } = usePianoMidi();
  // A remote open hands the kiosk to new content (sheet music today): silence whatever was playing first, as the
  // course open below does, so a Listen playback, a metronome or a video's scheduled MIDI never sounds under it.
  const onPianoOpen = useCallback((contentId, { play = null } = {}) => {
    setPlaying(false);
    setVideoActive(false);
    sendPanic?.();
    openPianoContent({ contentId, basePath, navigate, play });
  }, [basePath, navigate, sendPanic, setPlaying, setVideoActive]);
  const onPianoCourseOpen = useCallback(({ learnerId, courseId, lessonId }) => {
    // The School handoff owns the kiosk now. Navigation unmounts the current
    // mode/player; these explicit resets silence scheduled MIDI immediately
    // and prevent the prior activity's identity locks from leaking visually.
    setPlaying(false);
    setVideoActive(false);
    sendPanic?.();
    setCurrentUser(learnerId);
    openPianoCourseLesson({ courseId, lessonId, basePath, navigate });
  }, [basePath, navigate, sendPanic, setCurrentUser, setPlaying, setVideoActive]);
  useKioskLaunchCommand({ onPianoOpen, onPianoCourseOpen });
  return null;
}

function ScreensaverDriver() {
  const { config } = usePianoKioskConfig();
  const { activeNotes, noteHistory } = usePianoMidiNotes();
  // Global playing flag: Listen-mode performs via timestamped sendNoteAt (no
  // activeNotes churn), so without this hold a long performance would blank the
  // screen mid-piece. keepAlive holds it awake, same gate useInactivityReturn uses.
  const { playing } = usePianoPlayback();
  // Only the tablet itself may drive its own backlight. The served config's
  // deviceId is shared by every client that loads this piano, so a second client
  // (a laptop dev tab) would otherwise run its OWN idle clock and sleep the
  // tablet mid-lesson — its wake-lock / `playing` / MIDI-wake state is local and
  // blind to what the tablet is doing (2026-07-15). Gate on self-identity: this
  // client drives the screen only when its `?device=` identity matches the
  // configured target; otherwise pass a falsy deviceId, which makes the hook inert.
  const configDeviceId = config.screensaver?.deviceId;
  const isThisDevice = !!configDeviceId && KIOSK_DEVICE_ID === configDeviceId;
  // A kiosk (any `?device=` identity) never raises the on-screen keyboard.
  useNoSoftKeyboard(!!KIOSK_DEVICE_ID);
  usePianoScreensaver({
    deviceId: isThisDevice ? configDeviceId : null,
    activeNotes,
    noteHistory,
    timeoutMinutes: config.screensaver?.timeoutMinutes,
    quietHours: config.screensaver?.quietHours,
    // Household clock, not the tablet's (2026-10-09 Chicago-zone incident).
    timeZone: config.timezone,
    offCooldownMinutes: config.screensaver?.offCooldownMinutes,
    keepAlive: playing,
  });
  return null;
}

/**
 * The piano's place in the house's games: somebody waiting to play takes the front of this screen, whatever it shows,
 * and Play opens the game here on the exercise nobody has to pay for (it was asked for, not picked).
 */
export function PianoInvitations() {
  const { basePath, config } = usePianoKioskConfig();
  // The unmasked feed: while the invitation shows, games and the launcher read the stream without C7 and G6.
  const activeNotes = usePianoAnswerKeys();
  const { users, currentUser } = usePianoUser();
  const navigate = useNavigate();
  const testing = useTestMode();
  const me = users?.find((u) => u.id === currentUser) ?? null;
  const player = useMemo(
    () => (currentUser && currentUser !== 'guest' ? { id: currentUser, name: me?.name || currentUser } : null),
    [currentUser, me?.name],
  );
  const school = useSchoolGameAccess(currentUser ?? null, { schoolLearner: me?.schoolLearner });
  // The same gate the games run under (an early pass counts on the tablet, which consumes it), asked per title.
  const gateFor = useCallback((invitation) => {
    const verdict = mayStartGame({ playerId: currentUser ?? null, gameAccess: testing ? undefined : config.gameAccess, school, allowPass: true, gameId: invitation?.title });
    return { blocked: testing ? null : verdict.reason, checking: !testing && verdict.checking };
  }, [config.gameAccess, currentUser, school, testing]);
  const onPlay = useCallback(() => {
    navigate(`${basePath}/games/chess-live`, { state: { paidMatch: { gameId: 'chess-live', learnerId: currentUser ?? null } } });
  }, [basePath, currentUser, navigate]);
  // A screen is known to the house by its device id; a page that has none cannot be invited.
  const screenId = useMemo(() => readKioskDeviceId(), []);
  return screenId ? <TogetherInvites screenId={screenId} soloKeyTap={useSoloKeyTap} player={player} activeNotes={activeNotes} onPlay={onPlay} gateFor={gateFor} /> : null;
}

function PianoShell() {
  const { config, pianoId, basePath } = usePianoKioskConfig();
  const { subscribe } = usePianoMidi();
  const { activeNotes, noteHistory } = usePianoMidiNotes();
  const navigate = useNavigate();
  const location = useLocation();
  const logger = useMemo(() => getLogger().child({ component: 'piano-app' }), []);
  const { playing, videoActive, playerLocks = [] } = usePianoPlayback();
  const { users, currentUser, currentProfile, setCurrentUser } = usePianoUser();
  // Who is at the piano, on the tablet's fleet heartbeat (a mounted game
  // declares over this as 'game').
  useDeviceAudience(pianoAudience(currentProfile, 'lesson'));
  const [whoOpen, setWhoOpen] = useState(false);
  // A live event run from a phone: its commands win over whatever is open, and while it
  // has the screen the shell's own prompts and returns wait.
  const { onStage, held: showHeld, commandSeq: stageSeq } = useStage();
  // A teacher on the line holds the screen the same way.
  const { active: inLesson } = useLessonCall();
  const stageHeld = showHeld || inLesson;
  useEffect(() => { if (stageSeq) setWhoOpen(false); }, [stageSeq]);
  // An approver pressed Lock: everything approver-locked closed again; leave
  // whatever is on screen (a game; board games save as they go) for home.
  const { lockSeq = 0 } = useApproverUnlock() ?? {};
  useOnApproverLock(lockSeq, () => {
    logger.info('piano.parent-unlock.locked-home', { pianoId, from: location.pathname });
    navigate(basePath);
  });
  const { fullscreen } = usePianoFullscreen();
  const curfewActive = usePianoCurfew(config.curfew);

  // Who's-Playing "Turn off screen": for someone who just wants to play in peace.
  // The shared screen-off action (usePianoScreenOff) turns the backlight off,
  // suppresses MIDI-wake for the cooldown window, and drops to guest; here we
  // also close the prompt. The chrome chip's manual switcher runs the very same
  // action, so both entry points behave identically.
  const screenOff = usePianoScreenOff();
  const handleScreenOff = useCallback(async () => {
    await screenOff();
    setWhoOpen(false);
  }, [screenOff]);

  // Re-prompt "who's playing?" after an idle gap so the next player is credited.
  // Suppressed while a video lecture is open: the open player is already earning
  // watch credit for the current user, so a mid-lesson re-prompt would mis-credit.
  useIdleGap(activeNotes, noteHistory.length, config.whoIsPlayingMinutes, () => {
    // Suppress mid-performance too: Listen mode performs via timestamped MIDI
    // with no activeNotes churn, so the idle-gap could otherwise fire mid-piece.
    //
    // And suppress it while any activity holds the player lock. A game credits
    // its result to whoever started it, and a child thinking for two minutes
    // about a move is EXACTLY the idle gap this prompt watches for — so without
    // this, the one moment the prompt is most likely to fire is the middle of a
    // game, and answering it hands the game to somebody else. The chrome chip
    // was already locked; this was the other door into the same picker.
    if (videoActive || playing || playerLocks.length > 0 || stageHeld) return;
    logger.info('piano.who-is-playing.prompt', { pianoId });
    setWhoOpen(true);
  });

  // Silent auto-close (keeps the current player): the qualifying tap above can
  // itself launch playback or open the chip's picker, and the prompt's 30s
  // timeout would then dismiss to Guest over an active lesson / a fresh pick.
  const closeWhoPrompt = useCallback(() => {
    setWhoOpen((was) => {
      if (was) logger.info('piano.who-is-playing.auto-close', { pianoId });
      return false;
    });
  }, [logger, pianoId]);
  useWhoPromptAutoClose({ open: whoOpen, close: closeWhoPrompt, videoActive, playing, currentUser });

  // Always-on MIDI history: capture/segment/flush .mid files under the player.
  const subscribePlayer = useCallback(listener => subscribe(event => {
    if (!event.source || event.source === 'student') listener(event);
  }), [subscribe]);
  useAutoMidiHistory(subscribePlayer, currentUser, config.autoRecord);

  const idleReturnRef = useRef(false);

  // After idle, return to this piano's menu (unless already there, or on a thoughtful route).
  // keepAlive=playing suppresses the timer while audio/video is actively playing.
  useInactivityReturn(activeNotes, noteHistory.length, config.inactivityMinutes, () => {
    const home = basePath;
    if (location.pathname !== home) {
      if (stageHeld) {
        logger.info('piano.inactivity-preserved', { route: location.pathname, pianoId, reason: 'stage' });
        return;
      }
      if (shouldPreserveCurfewRoute(location.pathname, basePath, curfewActive)) {
        logger.info('piano.inactivity-preserved', { route: 'sheetmusic', pianoId, reason: 'curfew' });
        return;
      }
      // Reading a score, weighing a move, working a drill: quiet is the activity, not absence.
      if (isThoughtfulRoute(location.pathname, basePath)) {
        logger.info('piano.inactivity-preserved', { route: location.pathname, pianoId, reason: 'thoughtful' });
        return;
      }
      logger.info('piano.inactivity-reset', { from: location.pathname, pianoId });
      // Mark idle-driven ONLY when the idle return is actually leaving Studio —
      // useAutoStudioEntry only consumes this flag on a Studio→menu transition.
      // An idle return from any other route (e.g. /videos) must NOT leave a
      // stale true sitting here for a later, unrelated manual Studio exit to
      // misread as idle-driven (which would re-arm auto-entry and defeat the
      // manual disarm).
      idleReturnRef.current = location.pathname.startsWith(`${basePath}/studio`);
      navigate(home);
    }
  }, playing);

  // Auto-enter Studio when someone sits down and plays on the menu
  // (spec 2026-07-28-piano-auto-studio-design.md).
  useAutoStudioEntry({
    pathname: location.pathname,
    basePath,
    noteHistory,
    autoStudio: config.autoStudio,
    inactivityMinutes: config.inactivityMinutes,
    consumeIdleReturn: () => { const v = idleReturnRef.current; idleReturnRef.current = false; return v; },
    onEnter: () => navigate(`${basePath}/studio`),
  });

  const MODE_LABELS = { videos: 'Courses', playalong: 'Playalong', singalong: 'Karaoke', music: 'Music', sheetmusic: 'Sheet Music', games: 'Games', exercises: 'Exercises', placement: 'PianoChallenge', studio: 'Studio', composer: 'Composer', producer: 'Producer' };
  const modeKey = Object.keys(MODE_LABELS).find((k) => location.pathname.includes(`/${k}`));
  const { deviceVoice } = usePianoSound();
  const modeLabel = modeKey ? MODE_LABELS[modeKey] : '';
  useStudentView('screen', { title: onStage ? 'Stage' : modeLabel || 'Piano menu' });
  useRenderWatchdog();
  // Anywhere but the menu, something is open: a score, a course, a game thought over.
  const inUse = inLesson ? 'lesson-call' : onStage || stageHeld ? 'stage' : modeKey ? `piano:${modeKey}` : playing || videoActive ? 'playing'
    : playerLocks.length > 0 ? 'locked' : whoOpen ? 'prompt' : activeNotes?.size > 0 ? 'notes' : null;
  // Video stalls on this kiosk log the tablet's Wi-Fi link (the app's `wifi` page tool).
  useEffect(() => installBridgeWifiProbe(), []);

  return (
      <PianoActivity mode={onStage ? 'stage' : (modeKey ?? 'menu')} profile={currentProfile} voice={deviceVoice?.name}>
      <ScreenRefresh enabled={config.refreshWhenIdle && !!KIOSK_DEVICE_ID} deviceId={KIOSK_DEVICE_ID} home="piano"
        busy={inUse} lastTouch={activitySignal.lastActivityAt} />
      <PianoBreadcrumbProvider>
        <div className="piano-app" data-fullscreen={fullscreen ? 'true' : undefined}>
          <PianoRewardCeremonies interrupted={playing || videoActive || stageHeld || onStage || whoOpen
            || playerLocks.length > 0 || activeNotes?.size > 0} />
          <ProfilePicker
            open={whoOpen && playerLocks.length === 0}
            users={users}
            onPick={(id) => { setCurrentUser(id); setWhoOpen(false); }}
            onDismiss={() => { setCurrentUser('guest'); setWhoOpen(false); }}
            onScreenOff={handleScreenOff}
          />
          {/* The stage draws its own way out. Keyed by stage command: one that opens a score
              also closes any sheet or picker the header had open. */}
          {!onStage && <PianoChrome key={stageSeq} modeLabel={modeLabel} modeKey={modeKey} />}
          <PianoInvitations />
          <Routes>
            <Route index element={<PianoMenu />} />
            <Route path="videos/*" element={<Videos />} />
            <Route path="playalong/*" element={<Playalong />} />
            <Route path="singalong/*" element={<Singalong />} />
            <Route path="music/*" element={<Music />} />
            <Route path="sheetmusic/*" element={<StageScore />} />
            <Route path="stage" element={<PianoStage />} />
            <Route path="games/*" element={<ApproverAreaGate area="games"><Games /></ApproverAreaGate>} />
            <Route path="exercises/*" element={<Exercises />} />
            <Route path="placement" element={<PianoChallengePlacement />} />
            {/* The old Training route kept working: bookmarks and the kiosk's
                own history point at it, and a dead link on a wall-mounted
                tablet is not something anyone goes and fixes. */}
            <Route path="lessons/*" element={<Navigate to="../exercises" replace />} />
            <Route path="studio/*" element={<Studio />} />
            <Route path="composer/*" element={<Composer />} />
            <Route path="producer/*" element={<Producer />} />
            <Route path="test/*" element={<PianoTest />} />
            <Route path="*" element={<PianoMenu />} />
          </Routes>
        </div>
      </PianoBreadcrumbProvider>
      </PianoActivity>
  );
}

function PianoShutdownGate({ children }) {
  const { sendPanic } = usePianoMidi();
  const shutdown = useShutdownLock(KIOSK_DEVICE_ID ? `piano:${KIOSK_DEVICE_ID}` : '');
  useEffect(() => { if (shutdown.locked) sendPanic?.(); }, [shutdown.locked, sendPanic]);
  return shutdown.locked ? <ShutdownBlackout /> : children;
}

// Only the station owns a device mix. Sheet-music and embedded surfaces
// can use the local balance without loading station services.
export function PianoStationMix({ children }) {
  const { gain } = useAudioChannel('master');
  return <PianoMixProvider masterGain={gain}>{children}</PianoMixProvider>;
}

/** Resolves the active piano from the route + roster, then wires MIDI + shell. */
function ActivePiano({ pianoId: pianoIdProp, basePath: basePathProp }) {
  const params = useParams();
  const pianoId = pianoIdProp ?? params.pianoId;
  const basePath = basePathProp ?? `/piano/${pianoId}`;
  const { raw, timezone } = usePianoRoster();
  // The household zone rides along so curfew/quiet hours read the house clock,
  // not the tablet's (2026-10-09: tablet switched to Chicago, curfew at 17:00 PT).
  const config = useMemo(
    () => resolvePianoConfig(raw, pianoId, { timezone }),
    [raw, pianoId, timezone],
  );
  // The station takes a lesson result only from the paired tablet under its own name. Named before any child asks for anything.
  const station = kioskStationName(config.screensaver?.deviceId);
  useFleetDeviceIdentity(station);
  useResendPractice(station);

  return (
    <ActivePianoProvider pianoId={pianoId} basePath={basePath} config={config}>
      <StationApp config={{ kind: 'piano', publishState: true, browserActivity: true, deviceId: pianoDevice(config), input: null, deviceMix: PIANO_MIX }}>
      {/* Always-on keep-alive video — fixes the WebView frame-clock stall on the
          SM-T590 kiosk. It runs on every piano screen, including while the
          connection is unavailable. See KeepAliveVideo.jsx. */}
      <KeepAliveVideo />
      {/* Fixed design canvas: every screen inside lays out at the tablet's
          resolution and scales to fit whatever browser is looking. */}
      <PianoDesignScale width={config.display?.designWidth} height={config.display?.designHeight}>
      <PianoUserProvider pianoId={pianoId}>
      <ApproverUnlockProvider>
      <PianoMidiProvider preferredInputName={config.midi.preferredInputName}>
        <PianoShutdownGate>
        <PianoWakeLockProvider>
          {/* Screensaver runs above the route shell so an idle tablet sleeps
              even with no piano connected; the wake-lock provider is hoisted
              with it so a playing video (a hold set by the modes below) still
              keeps the screen awake. PianoScreenControlProvider wraps both the
              screensaver and the shell so the Who's-Playing "Turn off screen"
              button (in the shell) can arm the screensaver's MIDI-wake mute.
              PianoPlaybackProvider is hoisted above ScreensaverDriver too so the
              screensaver can read the global `playing` flag (keepAlive): Listen
              mode performs via timestamped MIDI with no activeNotes churn, so
              that flag is the only signal keeping the screen awake mid-piece. */}
          <PianoScreenControlProvider>
            <PianoPlaybackProvider>
              {/* Above the receiver and the routes: it runs the phone's stage commands. */}
              <StageProvider>
              <ScreensaverDriver />
              <KioskLaunchListener />
              {/* Key-mash watch: shell level, every screen (config `mashing:`; off when absent). */}
              <MashWatch />
              <PianoStationMix>
                <PianoFleetPublisher />
                <PianoSoundProvider>
                  <PianoConnectionProvider>
                    <PianoPresetProvider>
                      <PianoFullscreenProvider><PianoLessonCall deviceId={pianoDevice(config)}><PianoShell /></PianoLessonCall></PianoFullscreenProvider>
                    </PianoPresetProvider>
                  </PianoConnectionProvider>
                </PianoSoundProvider>
              </PianoStationMix>
              </StageProvider>
            </PianoPlaybackProvider>
          </PianoScreenControlProvider>
        </PianoWakeLockProvider>
        </PianoShutdownGate>
      </PianoMidiProvider>
      </ApproverUnlockProvider>
      </PianoUserProvider>
      </PianoDesignScale>
      </StationApp>
    </ActivePianoProvider>
  );
}

/**
 * Branches on roster size (must run inside PianoConfigProvider so usePianoRoster
 * works). A single/default piano serves directly under /piano (no :pianoId URL
 * segment). 2+ pianos keep the chooser at /piano and a per-piano /piano/:pianoId.
 */
function PianoRoutes() {
  const { loading, pianos } = usePianoRoster();
  if (loading) return <SkeletonStage />;
  const single = pianos.length === 1;
  return single ? (
    <Routes>
      <Route path="/*" element={<ActivePiano pianoId={pianos[0].id} basePath="/piano" />} />
    </Routes>
  ) : (
    <Routes>
      <Route index element={
        <StationApp config={{ kind: 'piano', deviceId: null, input: null, deviceMix: PIANO_MIX }}>
          <PianoPicker />
        </StationApp>
      } />
      <Route path=":pianoId/*" element={<ActivePiano />} />
    </Routes>
  );
}

/**
 * PianoApp — dedicated always-on kiosk app for piano-mounted tablets. A single
 * (default) piano serves at /piano; multi-piano households use /piano/:pianoId
 * (one kiosk each). Sibling of FitnessApp; NOT a screen-framework screen.
 */
export default function PianoApp() {
  useActivityStop(suspendChessSounds);
  useDocumentTitle('Piano');

  // Tag every event this kiosk emits so it reaches disk. The backend's
  // sessionFile transport drops any event whose context lacks BOTH `app` and
  // `sessionLog`, and nothing here used to set either — so on 2026-08-16 the
  // whole video remount storm existed only in container stdout, which Docker
  // truncated on the next restart about 90 minutes later.
  //
  // The slug is `piano-kiosk`, NOT `piano`: `piano` already belongs to
  // PianoVisualizer, the wall-screen widget registered in screen-framework's
  // builtins, which is the only other surface setting `app: 'piano'`. Reusing
  // it would interleave two unrelated surfaces into one session file, which is
  // precisely the confusion that made `media/logs/piano/` look like kiosk
  // evidence when it was nothing of the kind.
  //
  // Configured during render rather than in an effect: descendants build their
  // loggers with getLogger().child({ component }) while THEY render, and a
  // child snapshots the root context at creation. An effect runs after those
  // children have already rendered, so their loggers would be created untagged
  // and stay that way for the life of the page.
  useMemo(() => {
    // Session logging runs at 'info'. Per-component debug can be turned on at
    // runtime with window.DAYSIDE_LOG_LEVEL='debug' when investigating.
    configureLogger({ level: 'info', context: { app: PIANO_KIOSK_LOG_APP, sessionLog: true } });
  }, []);
  // Leaving the kiosk must not leave the rest of the SPA claiming to be it.
  useEffect(() => () => { configureLogger({ context: { sessionLog: false } }); }, []);

  // Record the document's own suspend/resume transitions. The tablet WebView can
  // pause media and throttle timers without the app ever hearing about it; when
  // that happens these lines are the only evidence that the cause was external.
  useEffect(() => attachPageLifecycleLogging({ app: PIANO_KIOSK_LOG_APP }), []);

  // Carries app + sessionLog explicitly (not just by inheritance) so this child
  // emits the session-log.start that opens a fresh file on the backend.
  const logger = useMemo(() => getLogger().child({ component: 'piano-app', app: PIANO_KIOSK_LOG_APP, sessionLog: true }), []);
  useEffect(() => { logger.info('piano-app.mount', {}); }, [logger]);
  useEffect(() => applyPianoBodyTheme(), []);
  // Always-on frame telemetry (1/min): the 2026-07-01 jank hunt stalled because
  // fps was only measured inside the side-scroller or via probes that reloaded
  // the page (fresh pages read 60 while aged pages had decayed to ~10). This
  // gives a continuous aged-page fps record in prod logs; the side-scroller
  // temporarily re-arms it to 5s while PLAYING.
  useEffect(() => {
    getLogger().startDiagnostics({ intervalMs: 60000 });
    return () => getLogger().stopDiagnostics();
  }, []);

  return (
    <PianoConfigProvider>
      {/* The piano tablet is a touch screen (held card: tap targets). */}
      <PlaybackSurfaceProvider input="touch">
        <PianoRoutes />
      </PlaybackSurfaceProvider>
    </PianoConfigProvider>
  );
}
