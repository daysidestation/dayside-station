import PausedCredits from './PausedCredits.jsx';
import { ChapterRail } from '../../chapters.mjs';
import React, { useMemo, useCallback, useRef, useEffect } from 'react';
import PropTypes from 'prop-types';
import { formatTime } from '../lib/helpers.js';
import { useCommonMediaController } from '../hooks/useCommonMediaController.js';
import { ProgressBar } from '../components/ProgressBar.jsx';
import { getLogger } from '../../../../../frontend/src/lib/logging/Logger.js';
import { useImageUpscaleBlur } from '../hooks/useImageUpscaleBlur.js';
import { useShaderDiagnostics } from '../hooks/useShaderDiagnostics.js';
import { audioPlayLogType } from '../lib/playLogItem.js';
import { isRemoteTimeline } from '../lib/remoteTimeline.js';
import { useRemoteMediaController } from '../hooks/useRemoteMediaController.js';

const logger = getLogger().child({ component: 'AudioPlayer' });

/**
 * Audio player component for playing audio tracks.
 *
 * One look for every audio item. A remote-timeline item (a phone streaming to
 * the playback hub, `metadata.timeline === 'remote'`) renders the same surface
 * as a Plex track or audiobook, but its controller is useRemoteMediaController:
 * position, duration and transport come from the phone, never from the live
 * stream element. Distinct component types, so a queue moving between the two
 * remounts the renderer instead of swapping hooks.
 */
export function AudioPlayer(props) {
  return isRemoteTimeline(props.media)
    ? <RemoteTimelineAudioPlayer {...props} />
    : <LocalAudioPlayer {...props} />;
}

function LocalAudioPlayer(props) {
  const { media, advance, manualAdvance = advance, clear, shader, setShader, volume, playbackRate,
    cycleThroughClasses, classes, playbackKeys, queuePosition, ignoreKeys, onProgress, onMediaRef,
    onController, resilienceBridge } = props;
  const controller = useCommonMediaController({
    start: media.seconds,
    playbackRate: playbackRate || media.playbackRate || 1,
    onEnd: advance,
    onManualEnd: manualAdvance,
    onClear: clear,
    isAudio: true,
    isVideo: false,
    meta: media,
    // The play/log source: a Plex play response has no top-level `type`, so the
    // item's own id decides (see playLogItem.js).
    type: audioPlayLogType(media),
    shader,
    setShader,
    cycleThroughClasses,
    classes,
    volume,
    playbackKeys,
    queuePosition,
    ignoreKeys,
    onProgress,
    onMediaRef,
    onController,
    onPlaybackMetrics: resilienceBridge?.onPlaybackMetrics,
    recoverySessionKey: resilienceBridge?.playbackSessionKey || null,
    recoveryIdentity: resilienceBridge?.recoveryIdentity || null,
    // Threaded from Player.jsx's forceSinglePlayerRemount diagnostics via
    // resilienceBridge (SinglePlayer.jsx) — not previously forwarded into this
    // call, so a resilience remount always armed autoplay regardless of pause
    // intent. See shouldArmAutoplay.
    remountDiagnostics: resilienceBridge?.remountDiagnostics ?? null
  });
  return (
    <AudioPlayerSurface
      {...props}
      controller={controller}
      autoPlay={resilienceBridge?.remountDiagnostics?.remountClass !== 'owner-operation'}
    />
  );
}

function RemoteTimelineAudioPlayer(props) {
  const { media, advance, manualAdvance = advance, clear, volume, cycleThroughClasses,
    playbackKeys, queuePosition, ignoreKeys, onProgress, onMediaRef, onController } = props;
  const controller = useRemoteMediaController({
    meta: media,
    volume,
    onClear: clear,
    onManualEnd: manualAdvance,
    cycleThroughClasses,
    playbackKeys,
    queuePosition,
    ignoreKeys,
    onProgress,
    onMediaRef,
    onController,
  });
  // The phone names the track; a changed session renames it on screen.
  const { track } = controller;
  const shown = useMemo(() => ({
    ...media,
    title: track?.title || media.title,
    artist: track?.artist || media.artist,
    album: track?.album || media.album,
  }), [media, track?.title, track?.artist, track?.album]);
  return <AudioPlayerSurface {...props} media={shown} playbackRate={1} controller={controller} autoPlay remoteTimeline />;
}

function AudioPlayerSurface({
  media,
  shader,
  volume,
  playbackRate,
  classes,
  queuePosition,
  fetchVideoInfo,
  ignoreKeys,
  resilienceBridge,
  controller,
  autoPlay,
  remoteTimeline = false
}) {
  const { mediaUrl, title, artist, albumArtist, album, image, thumbnail, type } = media || {};
  const effectiveImage = image || thumbnail || null;

  // Fallback for artist/album from metadata if not directly available
  // (Plex track metadata uses canonical hierarchy: grandparentTitle=artist, parentTitle=album)
  const effectiveArtist = artist || media?.metadata?.artist || media?.grandparentTitle || media?.metadata?.grandparentTitle || null;
  const effectiveAlbum = album || media?.metadata?.album || media?.parentTitle || media?.metadata?.parentTitle || null;
  const effectiveAlbumArtist = albumArtist || media?.metadata?.albumArtist || null;

  const baseMediaKey = useMemo(
    () => `${mediaUrl || ''}:${media?.assetId || media?.key || media?.id || ''}`,
    [mediaUrl, media?.assetId, media?.key, media?.id]
  );
  const {
    seconds,
    duration,
    isPaused,
    isStalled,
    containerRef,
    handleProgressClick,
    getMediaEl,
    getContainerEl,
    beginMountedPlaybackOperation,
    cancelMountedPlaybackOperation
  } = controller;

  // Register accessors with resilience bridge
  useEffect(() => {
    if (resilienceBridge?.registerAccessors) {
      resilienceBridge.registerAccessors({ getMediaEl, getContainerEl });
    }
    if (typeof resilienceBridge?.onRegisterMediaAccess === 'function') {
      resilienceBridge.onRegisterMediaAccess({
        getMediaEl,
        fetchVideoInfo: fetchVideoInfo || null,
        beginMountedPlaybackOperation,
        cancelMountedPlaybackOperation
      });
    }
    return () => {
      if (typeof resilienceBridge?.onRegisterMediaAccess === 'function') {
        resilienceBridge.onRegisterMediaAccess({});
      }
    };
  }, [resilienceBridge, getMediaEl, getContainerEl, fetchVideoInfo, beginMountedPlaybackOperation, cancelMountedPlaybackOperation]);

  const percent = duration ? ((seconds / duration) * 100).toFixed(1) : 0;
  const header = !!effectiveArtist && !!effectiveAlbum ? `${effectiveArtist} - ${effectiveAlbum}` : effectiveArtist ? effectiveArtist : effectiveAlbum ? effectiveAlbum : title || 'Audio Track';
  // A remote timeline (a phone on the hub) keeps the curtain off: its start
  // and end are the phone's, and an unknown length must not read as "the end".
  const shaderState = remoteTimeline ? 'off' : (percent < 0.1 || seconds > duration - 2 ? 'on' : 'off');
  const chapters = controller.chapters ?? [];
  const knownDuration = Number.isFinite(duration) && duration > 0;
  const timing = remoteTimeline && !knownDuration
    ? formatTime(seconds)
    : `${formatTime(seconds)} / ${formatTime(duration)}`;
  const footer = `${title}${effectiveAlbumArtist && effectiveAlbumArtist !== effectiveArtist ? ` (${effectiveAlbumArtist})` : ''}`;

  // Image upscale blur for album art
  const { imageRef: coverImageRef, blurStyle: coverBlurStyle } = useImageUpscaleBlur(effectiveImage);

  // Shader diagnostics - track dimensions for debugging coverage issues
  const shaderRef = useRef(null);
  const audioPlayerRef = useRef(null);
  useShaderDiagnostics({
    shaderRef,
    containerRef: audioPlayerRef,
    label: 'audio-shader',
    shaderState
  });

  // Enhanced blackout diagnostics - log all layer dimensions for prod debugging
  useEffect(() => {
    if (shader !== 'blackout') return;

    const logBlackoutDimensions = (trigger = 'mount') => {
      const audioPlayer = audioPlayerRef.current;
      const playerParent = audioPlayer?.closest('.player');
      const tvApp = audioPlayer?.closest('.tv-app');
      const shaderEl = shaderRef.current;

      // Viewport and document dimensions
      const viewport = {
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        clientW: document.documentElement.clientWidth,
        clientH: document.documentElement.clientHeight,
        scrollY: window.scrollY,
        scrollX: window.scrollX,
        dpr: window.devicePixelRatio || 1
      };

      const body = {
        scrollH: document.body.scrollHeight,
        clientH: document.body.clientHeight,
        offsetH: document.body.offsetHeight
      };

      const getRect = (el, _label) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return {
          x: Math.round(r.x * 100) / 100,
          y: Math.round(r.y * 100) / 100,
          w: Math.round(r.width * 100) / 100,
          h: Math.round(r.height * 100) / 100,
          bottom: Math.round(r.bottom * 100) / 100,
          right: Math.round(r.right * 100) / 100,
          position: style.position,
          overflow: style.overflow
        };
      };

      const tvAppRect = getRect(tvApp, 'tvApp');
      const playerRect = getRect(playerParent, 'player');
      const audioRect = getRect(audioPlayer, 'audioPlayer');
      const shaderRect = getRect(shaderEl, 'shader');

      // Calculate gaps from each layer to viewport edge
      const calcGaps = (rect) => rect ? {
        top: Math.round(rect.y * 100) / 100,
        left: Math.round(rect.x * 100) / 100,
        bottom: Math.round((viewport.innerH - rect.bottom) * 100) / 100,
        right: Math.round((viewport.innerW - rect.right) * 100) / 100
      } : null;

      logger.warn('blackout.dimensions', {
        trigger,
        env: process.env.NODE_ENV || 'unknown',
        viewport,
        body,
        layers: {
          tvApp: tvAppRect,
          player: playerRect,
          audioPlayer: audioRect,
          shader: shaderRect
        },
        gaps: {
          tvApp: calcGaps(tvAppRect),
          player: calcGaps(playerRect),
          audioPlayer: calcGaps(audioRect),
          shader: calcGaps(shaderRect)
        },
        ts: Date.now()
      });
    };

    // Log on mount, resize, and orientation change
    const timeoutId = setTimeout(() => logBlackoutDimensions('mount'), 200);
    const handleResize = () => logBlackoutDimensions('resize');
    const handleOrientation = () => logBlackoutDimensions('orientation');

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleOrientation);

    return () => {
      clearTimeout(timeoutId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleOrientation);
    };
  }, [shader]);

  // Distinguishes THIS component instance from its replacement. `mounted` below
  // re-fires per track, so two `mounted` events alone cannot tell a new track
  // apart from a remount of the same one — and a remount is what tears the media
  // element out of the document mid-play(). Pair it with `unmounted` and the
  // difference is on the face of the log instead of inferred (2026-08-16).
  const instanceIdRef = useRef(null);
  if (instanceIdRef.current === null) {
    instanceIdRef.current = Math.random().toString(36).slice(2, 10);
  }

  useEffect(() => {
    const instanceId = instanceIdRef.current;
    return () => { logger.info('unmounted', { instanceId }); };
  }, []);  

  // Mount-time launch params: which shader, volume, queue position, media id, etc.
  // Re-fires only when the underlying media key changes (i.e. a new track loads),
  // so this captures the "what did this play start with" snapshot.
  useEffect(() => {
    logger.info('mounted', {
      instanceId: instanceIdRef.current,
      shader,
      classes,
      volume,
      playbackRate,
      queuePosition,
      ignoreKeys,
      mediaKey: media?.contentId || media?.assetId || media?.key || media?.plex || null,
      title,
      artist: effectiveArtist,
      album: effectiveAlbum,
      type,
      hasMediaUrl: !!mediaUrl,
      startSeconds: media?.seconds ?? 0,
    });
  }, [baseMediaKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track shader transitions independently of mount, since shader can change
  // mid-playback via cycleThroughClasses or external setShader calls.
  useEffect(() => {
    logger.info('shader.applied', { shader, mediaKey: media?.contentId || media?.assetId || null });
  }, [shader, media?.contentId, media?.assetId]);

  // Prod telemetry: cover image loaded
  const handleCoverLoad = useCallback(() => {
    logger.info('playback.cover-loaded', {
      title,
      artist,
      album,
      mediaKey: media?.contentId || media?.assetId || media?.key || media?.plex,
      loadedTs: Date.now()
    });
  }, [title, artist, album, media?.contentId, media?.assetId, media?.key, media?.plex]);

  return (
    <div ref={audioPlayerRef} className={`audio-player ${shader}`}>
      <div ref={shaderRef} className={`shader ${shaderState}`} />
      <ProgressBar
        percent={percent}
        onClick={handleProgressClick}
        durationSeconds={Number.isFinite(duration) ? duration : 0}
        offsetSeconds={Number.isFinite(seconds) ? seconds : null}
        paused={isPaused || isStalled}
        playbackRate={playbackRate || media.playbackRate || 1}
      />
      <div className="audio-content">
        <div className="image-container">
          {effectiveImage && (
            <>
              <img
                ref={coverImageRef}
                src={effectiveImage}
                alt={title}
                className="cover"
                style={coverBlurStyle}
                onLoad={handleCoverLoad}
              />
              <div className="image-backdrop" />
            </>
          )}
        </div>
        <div className="audio-info">
          <p className="audio-header">{header}</p>
          <p className="audio-timing">{timing}</p>
          <p className="audio-footer">{footer}</p>
        </div>
      </div>
      {!remoteTimeline && <ChapterRail key={media.contentId} chapters={chapters} seconds={seconds ?? 0} seek={controller.seekAbsolute} />}
      {shader !== 'blackout' && [media?.id, media?.contentId, media?.assetId].some(id => typeof id === 'string' && id.startsWith('starter:'))
        && <PausedCredits className="audio-player-credits" records={media?.metadata?.credits} />}
      <audio
        ref={containerRef}
        src={mediaUrl}
        autoPlay={autoPlay}
        style={{ display: 'none' }}
      />
    </div>
  );
}

AudioPlayer.propTypes = {
  media: PropTypes.object.isRequired,
  advance: PropTypes.func.isRequired,
  manualAdvance: PropTypes.func,
  clear: PropTypes.func.isRequired,
  shader: PropTypes.string,
  setShader: PropTypes.func,
  volume: PropTypes.number,
  playbackRate: PropTypes.number,
  cycleThroughClasses: PropTypes.func,
  classes: PropTypes.arrayOf(PropTypes.string),
  playbackKeys: PropTypes.oneOfType([
    PropTypes.arrayOf(PropTypes.string),
    PropTypes.objectOf(PropTypes.arrayOf(PropTypes.string))
  ]),
  queuePosition: PropTypes.number,
  fetchVideoInfo: PropTypes.func,
  ignoreKeys: PropTypes.bool,
  onProgress: PropTypes.func,
  onMediaRef: PropTypes.func,
  onController: PropTypes.func,
  resilienceBridge: PropTypes.shape({
    onPlaybackMetrics: PropTypes.func,
    onRegisterMediaAccess: PropTypes.func,
    seekToIntentSeconds: PropTypes.number,
    onSeekRequestConsumed: PropTypes.func,
    playbackSessionKey: PropTypes.string,
    remountDiagnostics: PropTypes.shape({
      wasPaused: PropTypes.bool
    })
  })
};
