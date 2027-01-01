import React from 'react';
import { useFitnessContext } from "../../context/FitnessContext.jsx";
import { TouchVolumeButtons } from "../../../../../../__capabilities/playback/browser/volume/TouchVolumeButtons.jsx";
import { touchLevelOfLoudness } from "../../../../../../__capabilities/playback/browser/volume/touchVolumeModel.js";
import { useContentLevel, MixerButton } from "../../../../../../__capabilities/audio-mix/browser/public.js";
import { FIT_MODES, getPlaybackFit, setPlaybackFit, subscribePlaybackFit } from "../../../../../../__capabilities/playback/browser/playback-fit.mjs";
import FeedbackOverlay from '@/modules/Feedback/FeedbackOverlay.jsx';
import { HardwareWidget, useHardware } from '../../hardware/HardwareManager.jsx';
import ControllersOverlay from "./ControllersOverlay.jsx";
import EquipmentSheet from "../overlays/EquipmentSheet.jsx";
import GuestPicker from "./GuestPicker.jsx";
import hardReload from "../../lib/hardReload.js";
import "../FitnessSidebar.scss";
import { menuFocusStops, nextFocusStop, rowNeighbour } from "./sidebarMenuFocus.js";
import { useGamepadKeys } from "../../lib/useGamepadKeys.js";
import RingIcon from '@/lib/icons/RingIcon.jsx';
/**
 * Past the top of the show's strip: louder than full, for a show mastered too
 * quiet. Each puts the show that many dB above full (2x is +6 dB). 5x is the
 * most a saved level can carry: a level tops out at +20 dB and Plex video
 * starts 4.9 dB down, which leaves about +15. (The old Boost's "10x" was a
 * +20 dB level, so it played at this same 5x.)
 */
const SHOW_BOOSTS = [{ times: 2, db: 6 }, { times: 3, db: 9.5 }, { times: 5, db: 14 }];
/** The boost step nearest a level past full, or null inside the strip. */
const boostOfOver = (over) => (over > 0
  ? SHOW_BOOSTS.reduce((best, b) => (Math.abs(b.db - over) < Math.abs(best.db - over) ? b : best)).times
  : null);
/** The screen's picture fit, as the menu words it. The phone's remote sets the same value. */
const FIT_LABELS = { fit: 'Fit', zoom: 'Zoom', fill: 'Fill' };
const FIT_HINTS = { fit: 'whole picture, with bars', zoom: 'fills the screen, edges cropped', fill: 'stretched to the screen' };

const Glyph = ({ d }) => (
  <svg className="menu-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {d.map((path) => <path key={path} d={path} />)}
  </svg>
);
const GLYPHS = {
  stop: ['M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z'],
  bike: ['M9 16a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z', 'M22 16a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z', 'M5.5 16L9 9h6l3.5 7M9 9l3.5 7L15 9M15 9l-1-3h2.5M7.5 6.5h3'],
  pad: ['M7 7h10a5 5 0 0 1 0 10H7A5 5 0 0 1 7 7z', 'M7 10v4M5 12h4M16 11h.01M18 13h.01'],
  chat: ['M4 5h16v11H9l-5 4z'],
  reload: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 4v5h-5'],
  frame: ['M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4'],
  cam: ['M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z', 'M16 10l6-3v10l-6-3z'],
  film: ['M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M10 9l5 3-5 3z'],
  note: ['M9 18V5l11-2v13', 'M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', 'M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
};

// Auto-close behavior for quick-action settings: flash the selected control
// briefly so the user sees their tap was registered, then dismiss the menu.
const ACK_FLASH_MS = 300;
const MENU_IDLE_CLOSE_MS = 5000;

// Note: slugifyId has been removed - we now use explicit IDs from config

const FitnessSidebarMenu = ({
  onClose,
  visibility,
  onToggleVisibility,
  mode = 'settings',
  appMode = 'player',
  targetDeviceId,
  targetDefaultName,
  assignGuestToDevice,
  guestCandidates = [],
  playerRef,
  activeSessionId = null,
  endingSession = false,
  endSessionError = null,
  onEndSession = null
}) => {
  const fitnessContext = useFitnessContext();
  const pauseMusicPlayer = fitnessContext?.pauseMusicPlayer;
  const resumeMusicPlayer = fitnessContext?.resumeMusicPlayer;
  const setFeedbackRecordingActive = fitnessContext?.setFeedbackRecordingActive;
  // pauseMusicPlayer only reaches the in-session FitnessMusicPlayer (unmounted
  // on plain browse/menu screens); the ambient MENU music is a separate player
  // (useMenuMusic via MenuMusicController) ducked instead via the context flag.
  const onFeedbackPauseMusic = React.useCallback(() => {
    pauseMusicPlayer?.();
    setFeedbackRecordingActive?.(true);
  }, [pauseMusicPlayer, setFeedbackRecordingActive]);
  const onFeedbackResumeMusic = React.useCallback(() => {
    resumeMusicPlayer?.();
    setFeedbackRecordingActive?.(false);
  }, [resumeMusicPlayer, setFeedbackRecordingActive]);
  const [feedbackOpen, setFeedbackOpen] = React.useState(false);
  const feedbackOpenRef = React.useRef(false);
  feedbackOpenRef.current = feedbackOpen;
  const { open: hardwareOpen } = useHardware();
  const hardwareOpenRef = React.useRef(hardwareOpen);
  hardwareOpenRef.current = hardwareOpen;
  const [controllersOpen, setControllersOpen] = React.useState(false);
  const controllersOpenRef = React.useRef(false);
  controllersOpenRef.current = controllersOpen;
  const [equipmentOpen, setEquipmentOpen] = React.useState(false);
  const equipmentOpenRef = React.useRef(false);
  equipmentOpenRef.current = equipmentOpen;
  const equipmentButtonRef = React.useRef(null);
  const controllersButtonRef = React.useRef(null);
  const [confirmEndSession, setConfirmEndSession] = React.useState(false);
    const [mediaElement, setMediaElement] = React.useState(() => playerRef?.current?.getMediaElement?.() || null);

  
  const videoMediaAvailable = Boolean(mediaElement);

  // Track media element replacements (the video row is disabled with no video)
  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let cancelled = false;
    const updateElement = () => {
      const next = playerRef?.current?.getMediaElement?.() || null;
      setMediaElement((prev) => (prev === next ? prev : next));
    };
    updateElement();
    const intervalId = window.setInterval(() => {
      if (!cancelled) updateElement();
    }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [playerRef]);

  // The loudness of the video playing (Video channel × its trims): moving it
  // sets the show's trim first, so a too-quiet show is fixed from here.
  const videoVolume = useContentLevel('video');
  const videoDisplayLevel = touchLevelOfLoudness(videoVolume);

  // Tracks which control is mid-ack-flash. The menu auto-closes after
  // MENU_IDLE_CLOSE_MS of no pointer/key/change activity inside its root.
  const [flashingId, setFlashingId] = React.useState(null);
  const ackTimerRef = React.useRef(null);
  const closeTimerRef = React.useRef(null);
  const focusWithinRef = React.useRef(false);
  React.useEffect(() => () => {
    if (ackTimerRef.current) clearTimeout(ackTimerRef.current);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }, []);

  // The All channels row opens the mixer; the menu stays open under it.
  const mixerOpenRef = React.useRef(false);
  const scheduleIdleClose = React.useCallback(() => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (!focusWithinRef.current && !feedbackOpenRef.current && !controllersOpenRef.current && !equipmentOpenRef.current && !mixerOpenRef.current && !hardwareOpenRef.current) onClose?.();
    }, MENU_IDLE_CLOSE_MS);
  }, [onClose]);

  const ackSelection = React.useCallback((id) => {
    setFlashingId(id);
    if (ackTimerRef.current) clearTimeout(ackTimerRef.current);
    ackTimerRef.current = setTimeout(() => {
      setFlashingId(null);
      ackTimerRef.current = null;
    }, ACK_FLASH_MS);
    scheduleIdleClose();
  }, [scheduleIdleClose]);

  const rootRef = React.useRef(null);
  const closeRef = React.useRef(null);
  const programmaticFocusRef = React.useRef(false);
  // Keyboard focus inside the menu holds it open. A tap also focuses the
  // button or checkbox it lands on; that focus must not cancel the idle close.
  const pointerOriginRef = React.useRef(false);
  const rootInteractionHandlers = React.useMemo(() => {
    const onPointer = () => { pointerOriginRef.current = true; scheduleIdleClose(); };
    return {
      onPointerDown: onPointer,
      onTouchStart: onPointer,
      onKeyDown: () => { pointerOriginRef.current = false; scheduleIdleClose(); },
      onChange: scheduleIdleClose,
      onWheel: scheduleIdleClose,
      onTouchMove: scheduleIdleClose,
      onScrollCapture: scheduleIdleClose,
      onFocusCapture: (event) => {
        // Focusing Close on open is not a user's keyboard focus: no hold, no timer.
        if (programmaticFocusRef.current) return;
        // Body-portalled dialogs (Feedback, Controllers) bubble focus through the
        // React tree, but focus there is not focus in the menu.
        if (!event.currentTarget.contains(event.target)) return;
        focusWithinRef.current = !pointerOriginRef.current; scheduleIdleClose();
      },
      onBlurCapture: (event) => {
        if (!event.currentTarget.contains(event.target)) return;
        focusWithinRef.current = !pointerOriginRef.current && event.currentTarget.contains(event.relatedTarget);
        scheduleIdleClose();
      },
    };
  }, [scheduleIdleClose]);

  const handleVideoLevelSelect = React.useCallback((level) => {
    void videoVolume.set(level);
    ackSelection('video-volume');
  }, [videoVolume, ackSelection]);

  // Past the strip's top: the show's saved level above full (useContentLevel.setOver).
  const boostSelectable = videoMediaAvailable && Boolean(videoVolume.content?.selector);
  const activeBoost = boostOfOver(videoVolume.over);
  const handleBoostSelect = React.useCallback((boost) => {
    void videoVolume.setOver?.(boost.db);
    ackSelection(`boost-${boost.times}`);
  }, [videoVolume, ackSelection]);
  const showName = videoVolume.content?.label || null;

  // Music: its switch and its loudness (the playlist's saved level first) in one row.
  const musicVolume = useContentLevel('music');
  const musicDisplayLevel = touchLevelOfLoudness(musicVolume);
  const handleMusicLevelSelect = React.useCallback((level) => {
    void musicVolume.set(level);
    ackSelection('music-volume');
  }, [musicVolume, ackSelection]);

  // One value per screen (playbackFit.js), shared with the phone's remote.
  const pictureFit = React.useSyncExternalStore(subscribePlaybackFit, getPlaybackFit, getPlaybackFit);
  const handleFitSelect = React.useCallback((fitMode) => {
    if (setPlaybackFit(fitMode)) ackSelection(`fit-${fitMode}`);
  }, [ackSelection]);

  const handleMixerOpenChange = React.useCallback((open) => {
    mixerOpenRef.current = open;
    if (!open) scheduleIdleClose();
  }, [scheduleIdleClose]);

  const handleReloadPage = () => {
    hardReload('settings-menu');
  };

  
  const handleToggle = (component) => {
    onToggleVisibility(component);
    ackSelection(component);
  };


  // Music plays by default on a video tagged NoMusic; on any other video the
  // rider can force it on for that video. Off = setMusicOverride(false); on =
  // clear the silence (null) on a tagged video, or force it (true) on an
  // untagged one (FitnessContext.setMusicOverrideState).
  const musicAllowed = Boolean(fitnessContext?.musicAllowed);
  const musicOverride = fitnessContext?.musicOverride;
  const musicOn = musicOverride === true || (musicAllowed && musicOverride !== false);
  const handleMusicToggle = () => {
    fitnessContext?.setMusicOverride?.(musicOn ? false : (musicAllowed ? null : true));
    ackSelection('music');
  };

  // Three groups, bottom-anchored with Close as the footer below them: Sound
  // sits nearest Close (the controls reached for mid-workout), Screen above
  // it, Session and its tools at the top. DOM order = visual order, so
  // Up/Down walk it top to bottom.
  const renderSettings = () => (
    <div className="settings-stack">
      <section className="menu-section menu-group" aria-label="Session">
        <div className="menu-group-label" aria-hidden="true">Session</div>
        {endSessionError && <div className="menu-item-subtext fitness-sidebar-end-session-error" role="alert">{endSessionError}</div>}
        {/* One row for both: the menu has to fit the kiosk without scrolling. */}
        <div className="settings-tools">
          {activeSessionId && onEndSession && (
            <button type="button" className="menu-item action-item danger"
              onClick={() => { setConfirmEndSession(true); ackSelection('end-session'); }}
              disabled={endingSession} aria-label="End current fitness session"
              title="End the current session so it won't auto-merge with the next workout">
              <Glyph d={GLYPHS.stop} /><span className="tool-label">{endingSession ? 'Ending…' : 'End Session'}</span>
            </button>
          )}
          <button type="button" ref={equipmentButtonRef} className="menu-item" aria-label="Equipment"
            title="Who is on each machine today" onClick={() => setEquipmentOpen(true)}>
            <Glyph d={GLYPHS.bike} /><span className="tool-label">Equipment</span>
          </button>
        </div>
        <HardwareWidget />
        <div className="settings-tools">
          <button type="button" ref={controllersButtonRef} className="menu-item" aria-label="Controllers" onClick={() => setControllersOpen(true)}>
            <Glyph d={GLYPHS.pad} /><span className="tool-label">Controllers</span>
          </button>
          <button type="button" className="menu-item" aria-label="Send feedback" onClick={() => setFeedbackOpen(true)}>
            <Glyph d={GLYPHS.chat} /><span className="tool-label">Feedback</span>
          </button>
          <button type="button" className="menu-item" onClick={handleReloadPage}
            aria-label="Hard-reload the app (bypasses cache)" title="Hard-reload the app — picks up new versions">
            <Glyph d={GLYPHS.reload} /><span className="tool-label">Reload</span>
          </button>
        </div>
      </section>
      <section className="menu-section menu-group" aria-label="Screen">
        <div className="menu-group-label" aria-hidden="true">Screen</div>
        {appMode === 'player' && (
          <div className="menu-item segment-item" role="group" aria-labelledby="settings-picture-fit-label">
            <span className="mix-label" id="settings-picture-fit-label"><Glyph d={GLYPHS.frame} />Picture</span>
            <div className="volume-boost-controls">
              {FIT_MODES.map((fitMode) => (
                <button key={fitMode} type="button"
                  className={`boost-btn${pictureFit === fitMode ? ' active' : ''}${flashingId === `fit-${fitMode}` ? ' is-ack-flash' : ''}`}
                  onClick={() => handleFitSelect(fitMode)}
                  aria-label={`Picture ${FIT_LABELS[fitMode]}: ${FIT_HINTS[fitMode]}`} aria-pressed={pictureFit === fitMode}>
                  {FIT_LABELS[fitMode]}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className={`menu-item toggle-item${flashingId === 'sidebarCam' ? ' is-ack-flash' : ''}`}>
          <span className="toggle-label"><Glyph d={GLYPHS.cam} />Webcam</span>
          <span className="toggle-switch">
            <input type="checkbox" aria-label="Sidebar Webcam" checked={Boolean(visibility.sidebarCam)}
              onChange={() => handleToggle('sidebarCam')} />
            <span className="toggle-slider" />
          </span>
        </label>
        <label className={`menu-item toggle-item${flashingId === 'treasureBox' ? ' is-ack-flash' : ''}`}>
          <span className="toggle-label"><RingIcon />Treasure Box</span>
          <span className="toggle-switch">
            <input type="checkbox" aria-label="Treasure Box" checked={Boolean(visibility.treasureBox)}
              onChange={() => handleToggle('treasureBox')} />
            <span className="toggle-slider" />
          </span>
        </label>
      </section>
      {appMode === 'player' && (
        <section className="menu-section menu-group" aria-label="Sound">
          <div className="menu-group-label" aria-hidden="true">Sound</div>
          <div className="menu-item touch-volume-item">
            <div className="mix-label-row">
              <div className="mix-label" id="settings-video-volume-label"><Glyph d={GLYPHS.film} />This show</div>
              {/* The level is the show's own, kept for next time: name the show. */}
              <div className="mix-hint" title={showName ? `This level is saved for ${showName}` : undefined}>
                {!videoMediaAvailable ? 'nothing playing' : (showName || 'saved for this show')}
              </div>
            </div>
            <TouchVolumeButtons controlId="settings-video-volume" currentLevel={videoDisplayLevel}
              disabled={!videoMediaAvailable} onSelect={handleVideoLevelSelect} />
            {/* Past the strip's top: offered once the show is at full and still too quiet. */}
            {boostSelectable && (videoDisplayLevel >= 100 || activeBoost !== null) && (
              <div className="show-boost-row" role="group" aria-labelledby="settings-video-boost-label">
                <span className="mix-hint" id="settings-video-boost-label">Louder</span>
                <div className="volume-boost-controls">
                  {SHOW_BOOSTS.map((boost) => (
                    <button key={boost.times} type="button"
                      className={`boost-btn${activeBoost === boost.times ? ' active' : ''}${flashingId === `boost-${boost.times}` ? ' is-ack-flash' : ''}`}
                      onClick={() => handleBoostSelect(boost)}
                      aria-label={`This show ${boost.times} times louder than full`} aria-pressed={activeBoost === boost.times}>
                      {boost.times}x
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className={`menu-item touch-volume-item${flashingId === 'music' ? ' is-ack-flash' : ''}`}>
            <label className="mix-label-row">
              <span className="mix-label" id="settings-music-volume-label"><Glyph d={GLYPHS.note} />Music</span>
              <span className="toggle-switch">
                <input type="checkbox" aria-label="Background music" checked={musicOn} onChange={handleMusicToggle} />
                <span className="toggle-slider" />
              </span>
            </label>
            <TouchVolumeButtons controlId="settings-music-volume" name="Music" currentLevel={musicOn ? musicDisplayLevel : 0}
              disabled={!musicOn} onSelect={handleMusicLevelSelect} />
          </div>
          <MixerButton channel="video" label="All channels" title="All channels" className="menu-item mixer-row"
            onOpenChange={handleMixerOpenChange} />
        </section>
      )}
      <FeedbackOverlay open={feedbackOpen} app="fitness" onClose={() => { setFeedbackOpen(false); scheduleIdleClose(); }}
        onPauseMusic={onFeedbackPauseMusic} onResumeMusic={onFeedbackResumeMusic} />
      <ControllersOverlay open={controllersOpen} onClose={closeControllers} />
      {equipmentOpen && <EquipmentSheet onClose={closeEquipment} />}
    </div>
  );

  const isGuestMode = mode === 'guest';

  // Closing the controllers overlay hands focus back to its opener, so the
  // menu's keyboard and gamepad paths resume where they left off. Like the
  // focus on open, it is programmatic: the menu then idles closed as it does
  // after Feedback, unless the user touches it again.
  const closeControllers = () => {
    setControllersOpen(false);
    returnFocusTo(controllersButtonRef);
  };
  const closeEquipment = () => {
    setEquipmentOpen(false);
    returnFocusTo(equipmentButtonRef);
  };
  const returnFocusTo = (opener) => {
    programmaticFocusRef.current = true;
    opener.current?.focus?.({ preventScroll: true });
    programmaticFocusRef.current = false;
    focusWithinRef.current = false;
    scheduleIdleClose();
  };

  // Close is focused on open, so a keyboard or gamepad user starts on the
  // most important control and presses Up to reach volume. Programmatic focus
  // is not "keyboard focus": it must not hold the menu open past idle.
  React.useEffect(() => {
    programmaticFocusRef.current = true;
    closeRef.current?.focus?.({ preventScroll: true });
    programmaticFocusRef.current = false;
  }, []);

  // A tap on the menu's own empty background (above the bottom-anchored
  // stack) closes it, like a tap outside the sidebar does (SidebarMenuScrim).
  const handleBackgroundTap = (event) => {
    if (event.target === event.currentTarget) onClose?.();
  };

  const handleRootKeyDown = (event) => {
    rootInteractionHandlers.onKeyDown(event);
    if (feedbackOpenRef.current) return; // the feedback dialog owns its keys
    if (controllersOpenRef.current) return; // the controllers overlay owns its keys
    if (equipmentOpenRef.current) return; // and so does the equipment list
    if (event.key === 'Escape') {
      event.preventDefault();
      if (confirmEndSession) setConfirmEndSession(false);
      else onClose?.();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const neighbour = rowNeighbour(document.activeElement, event.key === 'ArrowLeft' ? -1 : 1);
      if (neighbour) {
        event.preventDefault();
        neighbour.focus();
        // The volume strip steps on Left/Right; boost waits for Enter.
        if (neighbour.closest('.touch-volume')) neighbour.click();
      }
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const stops = menuFocusStops(rootRef.current);
    const target = nextFocusStop(stops, document.activeElement, event.key === 'ArrowUp' ? -1 : 1);
    if (target) {
      event.preventDefault();
      target.focus();
    }
  };
  useGamepadKeys(!controllersOpen && !equipmentOpen && !hardwareOpen, (key) => {
    const root = rootRef.current;
    if (!root) return;
    const active = root.contains(document.activeElement) ? document.activeElement : closeRef.current;
    if (key === 'Enter') { active?.click?.(); return; }
    active?.dispatchEvent?.(new KeyboardEvent('keydown', { key, bubbles: true }));
  });


  return (
    <div
      ref={rootRef}
      className={`fitness-sidebar-menu ${isGuestMode ? 'guest-mode' : 'settings-mode'}`}
      {...rootInteractionHandlers}
      onKeyDown={handleRootKeyDown}
    >
      {isGuestMode && (
        <div className="sidebar-menu-header">
          <h3>Assign Guest</h3>
        </div>
      )}
      <div className="sidebar-menu-content" onClick={handleBackgroundTap}>
        {isGuestMode
          ? <GuestPicker targetDeviceId={targetDeviceId} targetDefaultName={targetDefaultName}
              assignGuestToDevice={assignGuestToDevice} guestCandidates={guestCandidates} onClose={onClose} />
          : renderSettings()}
      </div>
      <div className="sidebar-menu-footer">
        <button ref={closeRef} type="button" className="close-btn"
          aria-label={isGuestMode ? 'Close guest assignment' : 'Close settings'} onClick={onClose}>
          <span>Close</span><span className="close-glyph" aria-hidden="true">✕</span>
        </button>
      </div>
      {confirmEndSession && (
        <div
          className="end-session-confirm-overlay"
          onClick={() => setConfirmEndSession(false)}
        >
          <div
            className="end-session-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="end-session-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="end-session-confirm-title">End this fitness session?</h3>
            <p>
              Subsequent heart-rate readings will start a new session.
            </p>
            <div className="end-session-confirm-actions">
              <button
                type="button"
                className="end-session-confirm-cancel"
                onClick={() => setConfirmEndSession(false)}
                disabled={endingSession}
              >
                Cancel
              </button>
              <button
                type="button"
                className="end-session-confirm-accept"
                onClick={(event) => {
                  setConfirmEndSession(false);
                  if (typeof onEndSession === 'function') {
                    onEndSession(event);
                  }
                }}
                disabled={endingSession}
              >
                {endingSession ? 'Ending…' : 'End Session'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FitnessSidebarMenu;
