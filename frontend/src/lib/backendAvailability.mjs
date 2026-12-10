/**
 * The one shared answer to "is the server restarting?".
 *
 * During a restart every screen's requests fail at once. Callers report those
 * failures here instead of warning about each one: the first opens an episode,
 * the next success closes it, and the episode is logged once at each end.
 */
import getLogger from './logging/Logger.js';

const RESTART_STATUSES = new Set([502, 503, 504]);
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
const MAX_BACKOFF_MS = 15000;
const JITTER = 0.2;
const OUTAGE_ESCALATE_MS = 300_000;
const TOP_PATHS = 5;

const DEFAULTS = { clock: () => Date.now(), logger: null, random: () => Math.random() };

let deps = { ...DEFAULTS };
let episode = null; // { startedAt, failedRequests, paths: Map, attempt, escalated }
const subscribers = new Set();

// Resolved at log time, not at import: a child logger copies the configured
// context when it is made, and the app configures the logger after imports.
function log(level, event, data) {
    const logger = deps.logger || getLogger().child({ component: 'backend-availability' });
    logger[level](event, data);
}

function notify() {
    const state = { unavailable: isUnavailable() };
    for (const fn of [...subscribers]) {
        // A broken listener must not turn the request that reported into a second failure.
        try { fn(state); }
        catch (error) { log('warn', 'api.backend.subscriber.failed', { error: error?.message }); }
    }
}

const topPaths = (paths) => [...paths]
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_PATHS)
    .map(([path, count]) => ({ path, count }));

const summary = (downMs) => ({
    downMs,
    failedRequests: episode.failedRequests,
    paths: topPaths(episode.paths),
});

/**
 * True for a failure a restarting backend produces. An error that carries its
 * own `restart` verdict (DaylightAPI's do) is believed: an app that answers 503
 * for a failed upstream is not restarting. Otherwise 502/503/504 or `transient`.
 */
export function isRestartFailure(errOrStatus) {
    if (typeof errOrStatus === 'number') return RESTART_STATUSES.has(errOrStatus);
    if (typeof errOrStatus?.restart === 'boolean') return errOrStatus.restart;
  return errOrStatus?.transient === true || RESTART_STATUSES.has(errOrStatus?.status);
}

export function isUnavailable() {
    return episode !== null;
}

export function noteFailure({ path, status, network } = {}) {
    const now = deps.clock();
    const opened = episode === null;
    if (opened) {
        episode = { startedAt: now, failedRequests: 0, paths: new Map(), attempt: 0, escalated: false };
    }
    episode.failedRequests += 1;
    episode.paths.set(path, (episode.paths.get(path) || 0) + 1);

    if (opened) {
        log('info', 'api.backend.unavailable', { firstPath: path, status: status ?? (network ? 'network' : null) });
        notify();
    } else if (!episode.escalated && now - episode.startedAt >= OUTAGE_ESCALATE_MS) {
        episode.escalated = true;
        log('warn', 'api.backend.outage', summary(now - episode.startedAt));
    }
}

export function noteSuccess() {
    if (!episode) return;
    const recovered = summary(deps.clock() - episode.startedAt);
    episode = null;
    log('info', 'api.backend.recovered', recovered);
    notify();
}

/**
 * How long a poller should wait before its next request. Healthy: `baseMs`.
 * During an episode: the shared backoff step (jittered, at most `maxMs`), never
 * shorter than `baseMs`. Each call during an episode advances the step.
 */
export function pollDelayMs(baseMs, { maxMs } = {}) {
    if (!episode) return baseMs;
    const step = BACKOFF_MS[Math.min(episode.attempt, BACKOFF_MS.length - 1)];
    episode.attempt += 1;
    const jittered = Math.round(step * (1 + (deps.random() * 2 - 1) * JITTER));
    return Math.max(baseMs, Math.min(jittered, maxMs ?? MAX_BACKOFF_MS));
}

/** Called with `{ unavailable }` when an episode opens or closes. Returns the unsubscribe. */
export function subscribe(fn) {
    subscribers.add(fn);
    return () => { subscribers.delete(fn); };
}

export function configureBackendAvailability({ clock, logger, random } = {}) {
    if (clock) deps.clock = clock;
    if (logger) deps.logger = logger;
    if (random) deps.random = random;
}

export function __resetForTests() {
    deps = { ...DEFAULTS };
    episode = null;
    subscribers.clear();
}
