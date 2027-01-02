// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isChunkLoadError,
  recoverFromChunkError,
  importWithReload,
  onChunkReload,
  clearChunkReloadGuard,
  RELOAD_GUARD_TTL_MS,
  SERVER_POLL_MS,
} from './chunkReload.js';

// Silence the logger (it tries to reach a websocket otherwise)
vi.mock('./logging/singleton.js', () => ({
  getChildLogger: () => ({ warn() {}, error() {}, info() {}, debug() {} }),
}));

const flushLogs = vi.hoisted(() => vi.fn(async () => true));
vi.mock('./logging/Logger.js', () => ({ flushLogs }));
/** The page leaves once its last log lines are sent. */
const left = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

// The custom happy-dom test env doesn't expose sessionStorage; provide an
// in-memory stand-in and a reload stub so the guard logic is exercised.
function installTestEnv() {
  const store = new Map();
  Object.defineProperty(window, 'sessionStorage', {
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
    writable: true,
    configurable: true,
  });
  const reload = vi.fn();
  window.location.reload = reload;
  // The server answers unless a test says otherwise, so no test leaves a wait running.
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true })));
  return reload;
}

describe('isChunkLoadError', () => {
  it('matches Chrome/Edge dynamic import failure', () => {
    expect(
      isChunkLoadError(new Error('Failed to fetch dynamically imported module: https://x/assets/Foo-abc.js')),
    ).toBe(true);
  });

  it('matches Firefox phrasing', () => {
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true);
  });

  it('matches Safari phrasing', () => {
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
  });

  it("detects Vite's stale stylesheet preload error", () => {
    // What the piano tablet threw after the 2026-10-20 deploy renamed the hashed CSS.
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/playback-qvQKrX9c-mvh6iatu.css'))).toBe(true);
  });

  it('matches legacy webpack ChunkLoadError', () => {
    expect(isChunkLoadError(new Error('Loading chunk 42 failed'))).toBe(true);
  });

  it('reads .reason (unhandledrejection event)', () => {
    expect(isChunkLoadError({ reason: { message: 'Failed to fetch dynamically imported module' } })).toBe(true);
  });

  it('reads .payload (vite:preloadError event)', () => {
    expect(isChunkLoadError({ payload: { message: 'Failed to fetch dynamically imported module' } })).toBe(true);
  });

  it('accepts a bare string', () => {
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(true);
  });

  it('ignores unrelated errors', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe('recoverFromChunkError', () => {
  let reload;
  beforeEach(() => {
    reload = installTestEnv();
    clearChunkReloadGuard();
  });

  it('reloads once on a chunk error, after its log line is sent', async () => {
    const triggered = recoverFromChunkError(new Error('Failed to fetch dynamically imported module'));
    expect(triggered).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    await left();
    expect(flushLogs).toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does NOT reload twice in the same session (no loop)', async () => {
    recoverFromChunkError(new Error('Failed to fetch dynamically imported module'));
    await left();
    const second = recoverFromChunkError(new Error('Failed to fetch dynamically imported module'));
    expect(second).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload for non-chunk errors', () => {
    const triggered = recoverFromChunkError(new Error('some other failure'));
    expect(triggered).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('clearing the guard re-arms recovery (future deploy)', async () => {
    recoverFromChunkError(new Error('Failed to fetch dynamically imported module'));
    await left();
    clearChunkReloadGuard();
    const again = recoverFromChunkError(new Error('Failed to fetch dynamically imported module'));
    expect(again).toBe(true);
    await left();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('lets the page keep something first, and a failure there does not stop the reload', async () => {
    const keep = vi.fn();
    const stop = [onChunkReload(() => { throw new Error('full'); }), onChunkReload(keep)];
    recoverFromChunkError(new Error('Failed to fetch dynamically imported module'));
    // A second file of the same game fails in the same moment: the page is already leaving.
    expect(recoverFromChunkError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true);
    await left();
    expect(keep).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    stop.forEach(fn => fn());
  });
});

describe('importWithReload', () => {
  let reload;
  beforeEach(() => {
    reload = installTestEnv();
    clearChunkReloadGuard();
  });

  it('returns the module on success and clears the guard', async () => {
    const mod = { default: 'ok' };
    const result = await importWithReload(() => Promise.resolve(mod));
    expect(result).toBe(mod);
  });

  it('hangs pending (never resolves/rejects) while it reloads on a stale chunk', async () => {
    const p = importWithReload(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module')),
    );
    const settled = await Promise.race([
      p.then(() => 'resolved', () => 'rejected'),
      new Promise((r) => setTimeout(() => r('pending'), 30)),
    ]);
    expect(settled).toBe('pending');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('hangs too when Vite hands back nothing for a claimed preload error', async () => {
    const p = importWithReload(() => Promise.resolve(undefined));
    expect(await Promise.race([p.then(() => 'resolved'), new Promise((r) => setTimeout(() => r('pending'), 30))])).toBe('pending');
  });

  it('rethrows a non-chunk error', async () => {
    await expect(
      importWithReload(() => Promise.reject(new Error('real bug'))),
    ).rejects.toThrow('real bug');
    expect(reload).not.toHaveBeenCalled();
  });
});

/**
 * THE KIOSK REGRESSION.
 *
 * The guard used to be a one-shot for the life of the tab: set on the first
 * recovery, cleared only by a later dynamic import SUCCEEDING. A piano tablet
 * whose tab never closes and which rarely lazy-loads anything therefore stayed
 * latched shut permanently, and every deploy afterwards left a dead chunk with
 * no recovery. On 2026-09-11 that shipped `chunk-reload.exhausted` for
 * connect-four and checkers at 16:50 and then for chess at 20:52, where a child
 * who had just passed his practice gate three times running was told the game
 * he had earned was broken.
 *
 * What the guard is actually for is "we reloaded and it STILL fails" — which
 * resolves within seconds. So it expires, and these are the two halves of that.
 */
describe('reload guard expiry (a cooldown, not a one-shot)', () => {
  let reload;
  beforeEach(() => {
    reload = installTestEnv();
    clearChunkReloadGuard();
    vi.useRealTimers();
  });

  const stale = () => new Error('Failed to fetch dynamically imported module: /assets/PianoChessGame-B0J4XdeD.js');

  it('a failure LONG after the last reload is a new deploy, and recovers', async () => {
    vi.useFakeTimers();
    try {
      expect(recoverFromChunkError(stale())).toBe(true);
    await left();
      expect(reload).toHaveBeenCalledTimes(1);

      // Hours later — a new build rotates the hashes again.
      vi.advanceTimersByTime(4 * 60 * 60 * 1000);

      expect(recoverFromChunkError(stale())).toBe(true);
    await left();
      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failure moments after a reload is a REAL fault, and does not loop', async () => {
    vi.useFakeTimers();
    try {
      expect(recoverFromChunkError(stale())).toBe(true);
    await left();
      vi.advanceTimersByTime(RELOAD_GUARD_TTL_MS - 1000);
      expect(recoverFromChunkError(stale())).toBe(false);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a stamp from the future (clock stepped back) expires rather than latching', async () => {
    window.sessionStorage.setItem('dayside.chunkReload.attempted', String(Date.now() + 60 * 60 * 1000));
    expect(recoverFromChunkError(stale())).toBe(true);
    await left();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('an unparseable stamp fails toward recovery, not toward a dead kiosk', async () => {
    window.sessionStorage.setItem('dayside.chunkReload.attempted', 'true');
    expect(recoverFromChunkError(stale())).toBe(true);
    await left();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * A kiosk starts faster than its Wi-Fi. The cached shell opens, its chunk fails,
 * the recovery reload fails the same way within the second, and the guard used
 * to end it there: the School Portal stayed black after a restart (2026-12-24).
 */
describe('a second failure while the server cannot be reached', () => {
  let reload;
  const failed = () => new Error('Failed to fetch dynamically imported module: /assets/index-RZmpIzFa.js');
  beforeEach(() => {
    reload = installTestEnv();
    clearChunkReloadGuard();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits for the server, then reloads once', async () => {
    let up = false;
    vi.stubGlobal('fetch', vi.fn(() => (up ? Promise.resolve({ ok: true }) : Promise.reject(new TypeError('Failed to fetch')))));
    recoverFromChunkError(failed());
    await left();
    // The preload and the route's own import both report the same failure.
    recoverFromChunkError(failed());
    recoverFromChunkError(failed());
    await vi.advanceTimersByTimeAsync(SERVER_POLL_MS * 5);
    expect(reload).toHaveBeenCalledTimes(1);

    up = true;
    await vi.advanceTimersByTimeAsync(SERVER_POLL_MS * 5);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('leaves a chunk alone when the server answers, even with an error', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 502 })));
    recoverFromChunkError(failed());
    await left();
    recoverFromChunkError(failed());
    await vi.advanceTimersByTimeAsync(SERVER_POLL_MS * 10);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

it('distinguishes unrelated preload failures from a late preview rejection after abort', async () => {
  const { importWithLocalRecovery, installChunkReloadHandler } = await import('./chunkReload.js');
  const reload = installTestEnv();
  const controller = new AbortController();
  const pending = Promise.withResolvers();
  const failure = () => new Error('Failed to fetch dynamically imported module: /assets/example.js');
  const emit = payload => window.dispatchEvent(Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload }));
  try {
    vi.useFakeTimers();
    clearChunkReloadGuard();
    installChunkReloadHandler();
    const preview = importWithLocalRecovery(() => pending.promise).catch(error => {
      if (!controller.signal.aborted) throw error;
    });
    // An unrelated failure with the same message must not wait for the preview.
    emit(failure());
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(1);
    clearChunkReloadGuard();
    controller.abort();
    const late = failure();
    emit(late);
    pending.reject(late);
    await preview;
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(emit(failure())).toBe(false);
    await left();
    expect(reload).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    clearChunkReloadGuard();
  }
});
