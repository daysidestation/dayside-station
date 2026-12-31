import { useMemo, useState, useRef, useCallback, useEffect } from 'react';
import PropTypes from 'prop-types';
import { Player as Player } from "../../../../../media/media-library/browser/playback.mjs";
import { ContentDisplayUrl } from '@/lib/api.mjs';
import { useFitnessContext } from "../../context/FitnessContext.jsx";
import { resolveDancePlaylists, resolveAmbience } from "./resolveDancePlaylists.js";
import { muteVideosIn } from "./muteVideosIn.js";
import { useDanceLighting } from "./useDanceLighting.js";
import { useAmbienceLighting } from "./useAmbienceLighting.js";
import { resolveEffects, useAmbienceEffects, EffectOverlay, EffectsBoard, ArmedIndicator } from "./AmbienceEffects.jsx";
import { useDanceStrobe } from "./useDanceStrobe.js";
import { useDanceBpm } from "./useDanceBpm.js";
import { useBpmPublisher } from "./useBpmPublisher.js";
import DanceNowPlayingBar from "./DanceNowPlayingBar.jsx";
import { touchLevelOfLoudness } from "../../../../../../__capabilities/playback/browser/volume/touchVolumeModel.js";
import { useContentLevel } from "../../../../../../__capabilities/audio-mix/browser/public.js";
import { UNSEEN_PLAYLIST_SELECTOR } from "../../audio/fitnessMixDeclaration.js";
import { usePlayerElementBinding } from "../../audio/usePlayerElementBinding.js";
import { useFullscreenView } from "../../call/callPlaces.js";
import getLogger from '@/lib/logging/Logger.js';
import "./DancePartyWidget.scss";

/**
 * DancePartyWidget — fullscreen "Party Mode": a looping muted disco video
 * (or animated CSS backdrop when no video is configured) + a shuffled music
 * playlist, with the garage Hue strips driven by useDanceLighting (start on
 * mount, stop on unmount, accent on each track change).
 *
 * The two <Player> instances mirror the real call site in
 * FitnessMusicPlayer.jsx: a memoized `queue` object, the forwardRef `ref`,
 * track detection via the `onProgress` callback's `progressData.media`, and
 * the imperative API (`toggle`, `advance`, `getMediaElement`). The video is
 * looped via `queue.continuous` and muted by forcing `<video>.muted = true`
 * directly (via muteVideosIn — `play={{ volume: 0 }}` is a no-op because
 * useQueueController resolves `play?.volume || ... || 1` and 0 is falsy).
 *
 * Ambience mode (`config.ambience`, from an `ambience` nav item such as the
 * Halloween tab): the item's own single video loops and its playlist plays,
 * its HA script runs the lights/heat (useAmbienceLighting), and the party
 * extras (strobe, BPM, accents, video-advance-per-song) are off.
 */
export default function DancePartyWidget({ onClose, config, onMount }) {
  const logger = useMemo(() => getLogger().child({ component: 'dance-party' }), []);
  const fitnessContext = useFitnessContext();
  // Single source of truth: the dance_party block from FitnessContext. The
  // host's `config` prop is only honored when it explicitly carries its own
  // dance_party block (e.g. unit tests) — never merged, never substituted.
  const ambience = config?.ambience ?? null;
  const isAmbience = ambience != null;
  const dancePartyConfig = isAmbience ? ambience : (config?.dance_party ?? fitnessContext?.dancePartyConfig ?? null);
  const { configured, audioPlaylistId, videoPlaylistId, shuffle, hasVideo, videoShader, strobeBpm, videoAudio = false } =
    useMemo(() => (isAmbience ? resolveAmbience(ambience) : resolveDancePlaylists(dancePartyConfig)), [isAmbience, ambience, dancePartyConfig]);

  const party = useDanceLighting({ enabled: !isAmbience });
  const ambienceLights = useAmbienceLighting({ ambienceId: isAmbience ? (ambience.id ?? null) : null });
  const { lightsOn, toggleLights } = isAmbience ? ambienceLights : party;
  const noAccent = useCallback(() => {}, []);
  const accent = isAmbience ? noAccent : party.accent;

  const audioRef = useRef(null);
  const videoRef = useRef(null);
  const videoContainerRef = useRef(null);
  const [track, setTrack] = useState(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const trackKeyRef = useRef(null);

  // Strobe clock: live-detected BPM from the music wins; the configured
  // strobe_bpm is the fallback until the analyzer locks (or if Web Audio is
  // unavailable). trackKey resets the analyzer's votes on song change.
  const { detectedBpm } = useDanceBpm({ playerRef: audioRef, trackKey: track?.key ?? null, enabled: !isAmbience });
  const effectiveBpm = detectedBpm ?? strobeBpm ?? 60;
  const strobe = useDanceStrobe({ bpm: effectiveBpm });
  const strobeStyle = isAmbience ? null : strobe.strobeStyle;
  // Mirror the tempo to HA (input_number via backend) so the physical party
  // strobe follows the music; throttled here AND rate-capped server-side.
  useBpmPublisher({ bpm: effectiveBpm, enabled: !isAmbience });

  // Notify the host container we've mounted (parity with other widgets).
  useEffect(() => {
    onMount?.();
  }, [onMount]);

  // Make the resolved config visible in session logs; an unconfigured or
  // id-less dance_party is a config/plumbing failure, not a fallback case.
  useEffect(() => {
    if (!configured) {
      logger.error('fitness.dance.config_missing', {
        hint: 'dance_party block not found in fitness config (check FitnessContext.dancePartyConfig plumbing)'
      });
      return;
    }
    logger.info('fitness.dance.config_resolved', { audioPlaylistId, videoPlaylistId, shuffle, hasVideo, ambienceId: ambience?.id ?? null });
    if (!audioPlaylistId) {
      logger.error('fitness.dance.audio_unconfigured', { dancePartyConfig });
    }
  }, [configured, audioPlaylistId, videoPlaylistId, shuffle, hasVideo, dancePartyConfig, ambience, logger]);

  // Mirror FitnessMusicPlayer: the queue prop is a memoized object so the inner
  // Player's queue controller does not re-init every render.
  // resume: false + seconds: 0 ride the queue object into every generated item
  // (useQueueController itemOverrides): party content always starts from 0:00,
  // never from a saved watch position. An explicit `seconds` key wins over any
  // resume_position the backend attaches (Player.jsx explicitStartProvided).
  const audioQueue = useMemo(
    () => (audioPlaylistId ? { contentId: `plex:${audioPlaylistId}`, plex: audioPlaylistId, shuffle, resume: false, seconds: 0 } : null),
    [audioPlaylistId, shuffle]
  );
  // continuous: true loops the playlist (see useQueueController reset-continuous).
  // shader rides the queue object — Player resolves play?.shader || queue?.shader.
  const videoQueue = useMemo(
    () => (videoPlaylistId ? { contentId: `plex:${videoPlaylistId}`, plex: videoPlaylistId, shuffle, continuous: true, shader: videoShader, resume: false, seconds: 0 } : null),
    [videoPlaylistId, shuffle, videoShader]
  );
  // Mute the video layer at the element level. Player has no `muted` prop and
  // `play={{ volume: 0 }}` is a no-op (useQueueController: `play?.volume || 1`).
  // The MutationObserver in muteVideosIn keeps the <video> muted as the
  // `continuous` playlist swaps the source/element on each advance.
  // An ambience with video_audio keeps the video's sound; its level comes
  // from the video volume channel below instead.
  useEffect(() => {
    if (!(hasVideo && videoQueue) || videoAudio) return undefined;
    const cleanup = muteVideosIn(videoContainerRef.current);
    return cleanup;
  }, [hasVideo, videoQueue, videoAudio]);

  // Track changes arrive via Player's onProgress callback (progressData.media),
  // exactly as FitnessMusicPlayer derives its current track. Fire a lighting
  // accent + update the now-playing bar only when the track key actually changes.
  const handleAudioProgress = useCallback((progressData) => {
    const media = progressData?.media;
    if (!media) return;
    const newKey = media.contentId || media.key || media.plex || media.assetId || media.ratingKey || null;
    if (newKey && newKey !== trackKeyRef.current) {
      const isFirstTrack = trackKeyRef.current == null;
      trackKeyRef.current = newKey;
      setTrack({
        key: newKey,
        title: media.title || media.label || media.parentTitle || null,
        artist: media.artist || media.albumArtist || media.grandparentTitle || media.parentTitle || null,
        coverUrl: newKey ? ContentDisplayUrl(newKey) : null
      });
      accent();
      logger.info('fitness.dance.track_change', { title: media.title || null });
      // New song → new visual: advance the video layer in step with the music.
      // Skip the initial track so the video doesn't jump right at mount.
      if (!isFirstTrack && !isAmbience && videoRef.current?.advance) {
        videoRef.current.advance(1);
        logger.debug('fitness.dance.video_advance_on_track_change', {});
      }
    }
  }, [accent, isAmbience, logger]);

  const handleAudioError = useCallback((err) => {
    logger.warn('fitness.dance.audio_error', { kind: err?.kind ?? null, message: err?.message ?? null });
  }, [logger]);

  // Video-layer observability: log the first frame source and any errors so
  // a silent video layer is diagnosable from session logs.
  const videoKeyRef = useRef(null);
  const [videoKey, setVideoKey] = useState(null);
  const handleVideoProgress = useCallback((progressData) => {
    const media = progressData?.media;
    if (!media) return;
    const key = media.contentId || media.key || media.plex || media.ratingKey || null;
    if (key && key !== videoKeyRef.current) {
      videoKeyRef.current = key;
      setVideoKey(key);
      logger.info('fitness.dance.video_started', { title: media.title || null, contentId: key });
    }
  }, [logger]);

  const handleVideoError = useCallback((err) => {
    logger.warn('fitness.dance.video_error', { kind: err?.kind ?? null, message: err?.message ?? null });
  }, [logger]);

  const togglePlay = useCallback(() => {
    const api = audioRef.current;
    if (!api || typeof api.toggle !== 'function') return;
    api.toggle();
    setIsPlaying((prev) => !prev);
  }, []);

  const next = useCallback(() => {
    audioRef.current?.advance?.(1);
  }, []);

  // The party's sound is the audio mix's: its music on the Music channel
  // (playlist:<id>), an ambience video's soundtrack on Video under its own
  // id (ambience_video:<id>), so it never takes an episode's plex:* trim.
  // The bindings follow each track's element and are its one volume writer.
  // A playlist with no trim of its own takes the unseen-playlist trim, as in
  // the workout music player. Each strip shows and moves the loudness of what
  // it plays: the playlist's (or the ambience video's) own trim first.
  const musicAsset = audioPlaylistId != null ? `playlist:${audioPlaylistId}` : null;
  const musicBinding = usePlayerElementBinding(audioRef, musicAsset, {
    contentSelectors: musicAsset ? [musicAsset, UNSEEN_PLAYLIST_SELECTOR] : [],
    trimSelector: musicAsset,
  });
  // Each new element is bound as it mounts and the Player starts at the mixed
  // gain, so no frame plays above the mix.
  const audioPlay = useMemo(() => ({ volume: musicBinding.startVolume }), [musicBinding.startVolume]);
  const videoAsset = videoAudio && videoPlaylistId != null ? `ambience_video:${videoPlaylistId}` : null;
  const videoBinding = usePlayerElementBinding(videoRef, videoAsset, { contentSelectors: videoAsset ? [videoAsset] : [], trimSelector: videoAsset });
  const videoPlay = useMemo(() => (videoAsset ? { volume: videoBinding.startVolume } : undefined), [videoAsset, videoBinding.startVolume]);
  const musicVolume = useContentLevel('music');
  const videoVolume = useContentLevel('video');
  const volumeLevel = touchLevelOfLoudness(musicVolume);
  const handleVolumeSelect = useCallback((level) => {
    void musicVolume.set(level);
    logger.info('fitness.dance.volume_select', { level });
  }, [musicVolume, logger]);
  const videoVolumeLevel = touchLevelOfLoudness(videoVolume);
  const handleVideoVolumeSelect = useCallback((level) => {
    void videoVolume.set(level);
    logger.info('fitness.dance.video_volume_select', { level });
  }, [videoVolume, logger]);
  const volumeChannels = useMemo(() => [
    { id: 'music', label: 'Music', level: volumeLevel, onSelect: handleVolumeSelect },
    ...(videoAudio ? [{ id: 'video', label: 'Video sound', level: videoVolumeLevel, onSelect: handleVideoVolumeSelect }] : [])
  ], [volumeLevel, handleVolumeSelect, videoAudio, videoVolumeLevel, handleVideoVolumeSelect]);

  // Press the video → fullscreen party: the widget root escapes the app frame
  // (fixed overlay over the fitness sidebar/chrome); press again to restore.
  // The now-playing bar stays visible in both states.
  // Soundboard (ambience `effects`): sound + overlay + a light burst.
  const effects = useMemo(() => (isAmbience ? resolveEffects(ambience.effects) : []), [isAmbience, ambience]);
  const effectDelayS = isAmbience && Number(ambience.effect_delay_seconds) > 0 ? Number(ambience.effect_delay_seconds) : 15;
  const { active: activeEffect, trigger: fireEffect, armed, armedRemainingS, arm, cancelArm } = useAmbienceEffects({
    ambienceId: isAmbience ? (ambience.id ?? null) : null, effects,
  });
  const [effectsOpen, setEffectsOpen] = useState(false);

  const [isFullscreen, setIsFullscreen] = useState(false);
  useFullscreenView(isFullscreen);
  // Immersive: fullscreen with the bar hidden except a faint Next; a tap on
  // the video comes back out to the normal (windowed) view.
  const [immersive, setImmersive] = useState(false);
  const toggleFullscreen = useCallback(() => {
    if (immersive) {
      setImmersive(false);
      setIsFullscreen(false);
      logger.info('fitness.dance.immersive_toggle', { immersive: false });
      return;
    }
    setIsFullscreen((prev) => {
      logger.info('fitness.dance.fullscreen_toggle', { fullscreen: !prev });
      return !prev;
    });
  }, [immersive, logger]);
  const enterImmersive = useCallback(() => {
    setImmersive(true);
    setIsFullscreen(true);
    logger.info('fitness.dance.immersive_toggle', { immersive: true });
  }, [logger]);

  return (
    <div className={`dance-party${isFullscreen ? ' is-fullscreen' : ''}${immersive ? ' is-immersive' : ''}`}>
      {/* strobeStyle flips opacity bright/dim and walks hue-rotate per beat;
          scoped to the video layer so the bar/controls never flash. */}
      <div className="dance-video" ref={videoContainerRef} style={strobeStyle || undefined}>
        {hasVideo && videoQueue ? (
          // Auxiliary: the looping backdrop is decoration, the songs are what was
          // played. A second reporting Player on this screen would make the play
          // ledger open a row on every heartbeat, alternating song and backdrop.
          <Player auxiliary ref={videoRef} queue={videoQueue} play={videoPlay} onMediaRef={videoAsset ? videoBinding.onMediaRef : undefined} playerType="video" onProgress={handleVideoProgress} onError={handleVideoError} />
        ) : (
          <div className="dance-backdrop" aria-hidden="true" />
        )}
      </div>

      <EffectOverlay effect={activeEffect} />
      <ArmedIndicator armed={armed} remainingS={armedRemainingS} onCancel={cancelArm} />

      <button
        type="button"
        className="dance-tapzone"
        aria-label={immersive ? 'Exit immersive mode' : isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        onClick={toggleFullscreen}
      />

      {audioQueue && (
        <div className="dance-audio-host">
          <Player
            ref={audioRef}
            queue={audioQueue}
            play={audioPlay}
            onMediaRef={musicBinding.onMediaRef}
            onProgress={handleAudioProgress}
            onError={handleAudioError}
            playerType="audio"
          />
        </div>
      )}

      {effectsOpen && !immersive && (
        <EffectsBoard effects={effects} active={activeEffect} delaySeconds={effectDelayS}
          onFire={fireEffect} onArm={(e) => arm(e, effectDelayS * 1000)} onClose={() => setEffectsOpen(false)} />
      )}

      <DanceNowPlayingBar
        track={track}
        isPlaying={isPlaying}
        onPlayPause={togglePlay}
        onNext={next}
        onExit={onClose}
        volumeChannels={volumeChannels}
        immersive={immersive}
        onToggleImmersive={enterImmersive}
        onOpenEffects={effects.length > 0 ? () => setEffectsOpen((v) => !v) : undefined}
        lightsOn={lightsOn}
        onToggleLights={toggleLights}
        strobeOn={isAmbience ? false : strobe.strobeOn}
        onToggleStrobe={isAmbience ? undefined : strobe.toggleStrobe}
      />
    </div>
  );
}

DancePartyWidget.propTypes = {
  onClose: PropTypes.func,
  config: PropTypes.object,
  onMount: PropTypes.func
};
