/**
 * A screen keeps the page it loaded, so after a deploy it runs the old one until something reloads it.
 * This reloads it onto the live build once nobody is using the screen.
 *
 * It holds no opinion about what "in use" means: `inUse()` answers with the reason, or null.
 * A build is tried once. A page that comes back still on the old one waits for the next deploy.
 */
export const LOOK_MS = 10 * 60_000;
export const RETRY_MS = 15_000;
/** Screens hear of a deploy in the same second. Each waits its own time, so they do not all reload in it. */
export const SPREAD_MS = 2 * 60_000;
const TRIED_KEY = 'dayside.refresh.tried';

/** The build id in the station's page, null when it cannot be told. */
export function buildOf(html) {
  return /<meta name="dayside-build" content="([\w.-]+)"/.exec(html ?? '')?.[1] ?? null;
}

export async function readLiveBuild(fetchPage = globalThis.fetch) {
  try {
    const answer = await fetchPage('/', { cache: 'no-store' });
    return answer.ok ? buildOf(await answer.text()) : null;
  } catch { return null; }
}

export function createRefresher({ running, readLive = readLiveBuild, inUse, reload, log,
  storage = globalThis.sessionStorage, now = Date.now, random = Math.random }) {
  let waiting = null; // { build, due }
  let said = null;
  let busy = false;
  let stopped = false;
  const say = (event, data) => {
    const line = JSON.stringify([event, data]);
    if (line !== said) log.info(event, { running, ...data });
    said = line;
  };
  /** Kept in the tab, so it outlives the reload. A tab that cannot keep it could reload for ever. */
  const tried = () => storage.getItem(TRIED_KEY);

  async function look() {
    if (busy || stopped) return;
    busy = true;
    try {
      const live = await readLive();
      if (stopped) return;
      if (!live) { waiting = null; say('screen.refresh.unknown', {}); return; }
      if (live === running) { waiting = null; return; }
      if (tried() === live) { waiting = null; say('screen.refresh.still-old', { live }); return; }
      if (waiting?.build !== live) waiting = { build: live, due: now() + Math.floor(random() * SPREAD_MS) };
      const reason = inUse();
      if (reason) { say('screen.refresh.waiting', { live, reason }); return; }
      if (now() < waiting.due) { say('screen.refresh.waiting', { live, reason: 'its-turn' }); return; }
      storage.setItem(TRIED_KEY, live);
      if (tried() !== live) throw new Error('the tab keeps nothing');
      stopped = true;
      log.info('screen.refresh.reloading', { running, live });
      await reload();
    } catch (error) {
      waiting = null;
      say('screen.refresh.failed', { error: String(error?.message ?? error) });
    } finally { busy = false; }
  }

  return { look, isWaiting: () => waiting !== null, stop: () => { stopped = true; } };
}
