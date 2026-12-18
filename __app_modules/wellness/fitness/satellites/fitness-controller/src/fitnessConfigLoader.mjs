// The DaysideStation fitness config (BLE devices to monitor, BLE HR users),
// fetched from the app. A failed answer (a 502 page while the server
// restarts, a timeout) is never taken as "no devices": the loader keeps
// asking, backing off to once a minute, until a real config arrives.
//
// 2026-12-18: the bridge restarted during a server outage, read no config,
// fell back to its local file (jump rope only) and never asked again; the
// punching ball went unwatched for 10 hours.

const RETRY_MS = Object.freeze([5_000, 10_000, 20_000, 40_000, 60_000]);

export function createFitnessConfigLoader({
  url,
  fetchImpl = fetch,
  timers = { setTimeout, clearTimeout },
  log = () => {},
  timeoutMs = 10_000,
} = {}) {
  let timer = null;
  let stopped = false;
  let pending = false; // retrying, no config handed over yet

  /** One attempt: the config, or null (logged) when the answer is not one. */
  async function loadOnce() {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const config = await res.json();
      if (!config || typeof config !== 'object') throw new Error('not a config object');
      return config;
    } catch (error) {
      log('warn', `Could not fetch fitness config (${error.message})`);
      return null;
    }
  }

  /** Keep asking until a config arrives, then call `onLoaded(config)` once. */
  function retryUntilLoaded(onLoaded, attempt = 0) {
    if (stopped) return;
    pending = true;
    const delay = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
    timer = timers.setTimeout(async () => {
      timer = null;
      const config = await loadOnce();
      if (stopped) return;
      if (config) {
        log('info', `Fitness config loaded after ${attempt + 1} retr${attempt ? 'ies' : 'y'}`);
        pending = false;
        onLoaded(config);
      } else retryUntilLoaded(onLoaded, attempt + 1);
    }, delay);
  }

  function stop() {
    stopped = true;
    pending = false;
    if (timer) timers.clearTimeout(timer);
    timer = null;
  }

  /** True while retryUntilLoaded is still asking for the config. */
  function isPending() {
    return pending;
  }

  return { loadOnce, retryUntilLoaded, stop, isPending };
}
