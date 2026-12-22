import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getLogger } from '../../../../../frontend/src/lib/logging/Logger.js';
import { createObservationLog } from '../../../../../frontend/src/lib/logging/observationLog.js';
import { buildFpsStatsPayload } from '../lib/fpsStatsPayload.js';

function useFpsTelemetry(event, mediaKey, enabled) {
  const log = useMemo(() => createObservationLog(data => getLogger().info(event, data)), [event]);
  useEffect(() => log.reset, [log, mediaKey, enabled]);
  return log;
}

export function useFpsStatsTelemetry(mediaKey, enabled) {
  const log = useFpsTelemetry('playback.fps_stats', mediaKey, enabled);
  return useCallback((snapshot, options) => {
    const payload = buildFpsStatsPayload(snapshot, options);
    log.observe(payload, payload.estimatedFps);
  }, [log]);
}

/**
 * useRenderFpsMonitor - Monitors actual render frame rate using requestAnimationFrame
 *
 * Uses requestAnimationFrame to measure the browser's actual rendering frame rate,
 * enabling diagnosis of blur overlay performance issues by comparing render FPS
 * against decoder FPS.
 *
 * @param {Object} options
 * @param {boolean} options.enabled - Whether to run monitoring (default: true)
 * @param {function} options.onFpsUpdate - Optional callback invoked with current FPS value
 * @param {number} options.telemetryIntervalMs - How often to emit telemetry (default: 5000ms)
 * @param {Object} options.mediaContext - Optional context for telemetry (title, show, etc.)
 * @param {Function} [options.getMediaEl] - Returns the media element. When it is paused or
 *   ended no telemetry is emitted: the player's own paused flag can read false while the
 *   element sits at 0:00 behind "Tap to Retry", and the deploy gate reads every
 *   `playback.render_fps` line as somebody watching (office screen, 2026-11-20, hours).
 * @returns {number|null} Current render FPS (null if not yet measured or disabled)
 */
export function useRenderFpsMonitor({
  enabled = true,
  onFpsUpdate,
  telemetryIntervalMs = 5000,
  mediaContext = {},
  getMediaEl = null
} = {}) {
  const [currentFps, setCurrentFps] = useState(null);

  const telemetry = useFpsTelemetry('playback.render_fps', mediaContext?.mediaKey, enabled);

  // Refs for tracking frame timestamps
  const frameTimestampsRef = useRef([]);
  const rafIdRef = useRef(null);
  const lastTelemetryRef = useRef(0);
  const lastPublishedRef = useRef(0);
  const enabledRef = useRef(enabled);
  const onFpsUpdateRef = useRef(onFpsUpdate);
  const mediaContextRef = useRef(mediaContext);
  const getMediaElRef = useRef(getMediaEl);
  getMediaElRef.current = getMediaEl;

  // Keep refs in sync with props
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    onFpsUpdateRef.current = onFpsUpdate;
  }, [onFpsUpdate]);

  useEffect(() => {
    mediaContextRef.current = mediaContext;
  }, [mediaContext]);

  /**
   * Calculate FPS from timestamps within the last 1-second window
   */
  const calculateFps = useCallback((timestamps) => {
    if (timestamps.length < 2) return null;

    const now = timestamps[timestamps.length - 1];
    const windowStart = now - 1000; // 1-second window

    // Filter to timestamps within the window
    const windowTimestamps = timestamps.filter(ts => ts >= windowStart);

    if (windowTimestamps.length < 2) return null;

    // FPS = (frame count - 1) / time span
    // We subtract 1 because N timestamps represent N-1 frame intervals
    const frameCount = windowTimestamps.length - 1;
    const timeSpanMs = windowTimestamps[windowTimestamps.length - 1] - windowTimestamps[0];

    if (timeSpanMs <= 0) return null;

    return Math.round((frameCount / timeSpanMs) * 1000);
  }, []);

  /**
   * Emit telemetry with current render FPS
   */
  const emitTelemetry = useCallback((fps) => {
    const el = typeof getMediaElRef.current === 'function' ? getMediaElRef.current() : null;
    if (el && (el.paused || el.ended)) return;
    const context = mediaContextRef.current || {};

    telemetry.observe({
      renderFps: fps,
      title: context.title,
      grandparentTitle: context.grandparentTitle,
      parentTitle: context.parentTitle,
      mediaKey: context.mediaKey,
      shader: context.shader,
      timestamp: Date.now()
    }, fps);
  }, [telemetry]);

  useEffect(() => {
    if (!enabled) {
      // Clean up if disabled
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      frameTimestampsRef.current = [];
      setCurrentFps(null);
      return;
    }

    let destroyed = false;
    frameTimestampsRef.current = [];
    lastTelemetryRef.current = performance.now();
    lastPublishedRef.current = 0;

    const frameCallback = (timestamp) => {
      if (destroyed || !enabledRef.current) return;

      const timestamps = frameTimestampsRef.current;
      timestamps.push(timestamp);

      // Keep only timestamps from the last 2 seconds to limit memory usage
      const cutoff = timestamp - 2000;
      while (timestamps.length > 0 && timestamps[0] < cutoff) {
        timestamps.shift();
      }

      // Calculate current FPS
      const fps = calculateFps(timestamps);

      if (fps !== null) {
        // The monitor's return value is diagnostic-only, and VideoPlayer does
        // not consume it. Publishing React state on every animation frame
        // makes the monitor itself compete with video composition on WebView
        // devices. Keep the sample loop at rAF cadence, but publish at 4 Hz.
        if (timestamp - lastPublishedRef.current >= 250) {
          lastPublishedRef.current = timestamp;
          setCurrentFps(fps);

          // Invoke callback at the same bounded cadence.
          if (typeof onFpsUpdateRef.current === 'function') {
            onFpsUpdateRef.current(fps);
          }
        }

        // Emit telemetry at configured interval
        if (timestamp - lastTelemetryRef.current >= telemetryIntervalMs) {
          lastTelemetryRef.current = timestamp;
          emitTelemetry(fps);
        }
      }

      // Schedule next frame
      rafIdRef.current = requestAnimationFrame(frameCallback);
    };

    // Start the animation frame loop
    rafIdRef.current = requestAnimationFrame(frameCallback);

    return () => {
      destroyed = true;
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      frameTimestampsRef.current = [];
    };
  }, [enabled, telemetryIntervalMs, calculateFps, emitTelemetry]);

  return currentFps;
}

export default useRenderFpsMonitor;
