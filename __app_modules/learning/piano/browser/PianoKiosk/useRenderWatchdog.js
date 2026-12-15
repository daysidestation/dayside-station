import { useEffect } from 'react';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { autoReport } from '../../../../../frontend/src/lib/diagnostics/autoReport.js';
import { canRestartApp, restartApp } from '../../../../../frontend/src/lib/kioskBridge.js';

/**
 * Self-heal watchdog for the kiosk WebView.
 *
 * On the piano tablet (SM-T590, Android 10, aging Adreno GPU) the renderer's
 * compositor can get stuck after certain navigations — the renderer pegs a CPU
 * core and the page drops to a few fps (JS keeps running, frames stop
 * presenting). A page reload does NOT clear it; only a renderer-process restart
 * does. The kiosk bridge exposes `restartApp()` (lib/kioskBridge.js:
 * `dayside.restartApp()` on the Android kiosk app), which respawns the WebView
 * cleanly — on-device, no network, survives reboots.
 *
 * This hook watches frame-presentation rate via requestAnimationFrame. When the
 * effective fps stays below `minFps` for `sustainSeconds` consecutive seconds
 * (after a startup grace period), it restarts once and latches — the restart
 * reloads the SPA, remounting this fresh. The decision logic lives in the pure
 * `tickWatchdog` so it is unit-testable without a DOM or real frames.
 */

export const WATCHDOG_DEFAULTS = { minFps: 12, sustainSeconds: 4, graceMs: 8000 };

/**
 * Self-heal restart is DISABLED pending root-cause of the SM-T590 frame-clock
 * stall. Field evidence (2026-06): restarting the WebView did NOT recover fps —
 * it stayed ~10fps across restarts, even on a near-empty screen with hardware
 * acceleration on and ~1.5GB RAM free. The restart loop only thrashed the UI
 * (full app remount every ~40s) and polluted telemetry. So the watchdog now
 * runs purely as a passive jank *sensor*: it measures fps and logs episodes
 * (`piano.watchdog.jank-start` / `jank-end`) without touching the WebView.
 * Re-enable — with a restart cap + backoff, and only after a restart is proven
 * to actually recover frame presentation — by flipping this flag.
 */
export const SELF_HEAL_RESTART = false;

/**
 * Pure decision step. Given prior state and the fps observed over the last
 * second, return the next state and whether to fire the self-heal restart.
 * @param {{jankSeconds:number, fired:boolean}} state
 * @param {number} fps - frames presented in the last ~1s
 * @param {{minFps:number, sustainSeconds:number}} opts
 * @returns {{jankSeconds:number, fired:boolean, shouldFire:boolean}}
 */
export function tickWatchdog(state, fps, { minFps, sustainSeconds }) {
  if (state.fired) return { jankSeconds: state.jankSeconds, fired: true, shouldFire: false };
  const jankSeconds = fps < minFps ? state.jankSeconds + 1 : 0;
  const shouldFire = jankSeconds >= sustainSeconds;
  return { jankSeconds, fired: shouldFire, shouldFire };
}

/**
 * @param {object} [opts]
 * @param {number} [opts.minFps=12]
 * @param {number} [opts.sustainSeconds=4]
 * @param {number} [opts.graceMs=8000] - ignore jank during initial load
 * @param {() => void} [opts.onRestart] - override the restart action (tests)
 */
export function useRenderWatchdog({
  minFps = WATCHDOG_DEFAULTS.minFps,
  sustainSeconds = WATCHDOG_DEFAULTS.sustainSeconds,
  graceMs = WATCHDOG_DEFAULTS.graceMs,
  onRestart,
} = {}) {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return undefined;
    // The self-heal restart is gated (see SELF_HEAL_RESTART). When enabled it
    // uses the kiosk bridge (the Android kiosk app, via lib/kioskBridge.js) or
    // an injected action (tests). When disabled the
    // loop still runs as a passive fps sensor — measuring is cheap and the
    // episode telemetry is how we diagnose the stall.
    const restart = onRestart
      || (SELF_HEAL_RESTART && canRestartApp()
        ? () => { restartApp(); } // never throws; logs its own outcome
        : null);

    const logger = getLogger().child({ component: 'piano-watchdog' });
    const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    const startedAt = now();
    let frames = 0;
    let windowStart = startedAt;
    let jankSeconds = 0;
    let inEpisode = false;
    let worstFps = Infinity;
    let rafId;

    const loop = () => {
      frames += 1;
      const t = now();
      if (t - windowStart >= 1000) {
        const fps = (frames * 1000) / (t - windowStart);
        frames = 0;
        windowStart = t;
        if (t - startedAt >= graceMs) {
          if (fps < minFps) {
            jankSeconds += 1;
            worstFps = Math.min(worstFps, fps);
            // Episode begins once jank is sustained — log once, optionally self-heal.
            if (!inEpisode && jankSeconds >= sustainSeconds) {
              inEpisode = true;
              // visibility distinguishes real jank from the ~1fps rAF throttle
              // that applies while the backlight/page is off (screen-off events
              // polluted the 2026-07-01 investigation).
              logger.warn('piano.watchdog.jank-start', {
                fps: Math.round(fps), minFps, sustainSeconds,
                visibility: typeof document !== 'undefined' ? document.visibilityState : 'unknown',
              });
              // Paper trail: one rich snapshot at onset (loopLag vs fps, longTasks,
              // slowEvents, per-component renders, heap, DOM) so we can tell a JS
              // storm from a compositor stall — then densify the perf.diagnostics
              // cadence so the whole episode is captured, not just its start.
              try {
                const root = getLogger();
                logger.warn('piano.jank.snapshot', root.perfSnapshot ? root.perfSnapshot() : {});
                if (root.startDiagnostics) root.startDiagnostics({ intervalMs: 2000 });
              } catch { /* telemetry must never break the render loop */ }
              // File the episode as a feedback item too. The perf snapshot above
              // goes to the log transports, which is where the 2026-08-16
              // evidence was lost when the container restarted; the feedback item
              // is stored verbatim and indefinitely, and it takes the last 150
              // client events with it. autoReport caps itself, so a screen that
              // janks all evening still files once.
              autoReport({
                app: 'piano',
                reason: 'render-watchdog',
                dedupeKey: 'jank-episode',
                detail: {
                  fps: Math.round(fps),
                  minFps,
                  sustainSeconds,
                  selfHealEnabled: !!restart,
                  visibility: typeof document !== 'undefined' ? document.visibilityState : 'unknown',
                  sinceLoadMs: Math.round(t - startedAt),
                },
              });
              if (restart) {
                logger.warn('piano.watchdog.restart', { fps: Math.round(fps), minFps, sustainSeconds });
                restart();
              }
            }
          } else {
            if (inEpisode) {
              logger.info('piano.watchdog.jank-end', { fps: Math.round(fps), worstFps: Math.round(worstFps) });
              // Episode over — hand the perf.diagnostics cadence back to the
              // always-on coarse rate (a live side-scroller re-arms its own 5s on
              // the next phase change).
              try {
                const root = getLogger();
                if (root.startDiagnostics) root.startDiagnostics({ intervalMs: 60000 });
              } catch { /* ignore */ }
            }
            jankSeconds = 0;
            inEpisode = false;
            worstFps = Infinity;
          }
        }
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [minFps, sustainSeconds, graceMs, onRestart]);
}

export default useRenderWatchdog;
