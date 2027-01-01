/**
 * Looking at, loading and watching a screen for `dscli device`: see, measure, load and watch.
 *
 * `send(id, action, options)` gives a screen a command through the station, and `read(path)` asks the station.
 */
import { readFileSync } from 'node:fs';

const pause = ms => new Promise(done => setTimeout(done, ms));

const newest = async (read, fits) => {
  const { sessions = [] } = await read('/api/v1/fitness/sessions?since=90d&limit=200');
  const found = sessions.filter(fits).sort((a, b) => b.startTime - a.startTime)[0];
  if (!found) throw new Error('There is no such workout among the newest 200');
  return `/fitness/home/session-${found.sessionId}`;
};

/** Names for pages whose address nobody remembers, or that changes. Any address works as well. */
export const VIEWS = Object.freeze({
  'fitness:home': () => '/fitness/home',
  'fitness:people': () => '/fitness/users',
  'fitness:workout': read => newest(read, () => true),
  'fitness:joined-workout': read => newest(read, ({ sessionId }) => String(sessionId).startsWith('group:')),
});

export async function addressOf(given, read) {
  if (given.startsWith('/')) return given;
  if (!Object.hasOwn(VIEWS, given)) throw new Error(`There is no view "${given}". Give an address that starts with /, or one of: ${Object.keys(VIEWS).join(', ')}`);
  return VIEWS[given](read);
}

/** Made-up answers from a file: `{ "/api/v1/…": body }`. */
export const answersFrom = file => JSON.parse(readFileSync(file, 'utf8'));

/** Waits for a selector, and says so when it never comes. */
async function shows(send, id, has, { within = 15_000, wait = pause } = {}) {
  for (const end = Date.now() + within; ;) {
    const page = await send(id, 'page', { params: { has } });
    if (page.has?.length) return;
    if (Date.now() > end) throw new Error(`"${has}" did not appear within ${within / 1000} s`);
    await wait(500);
  }
}

/** Opens a page as a rehearsal, works it, takes its picture, and puts the screen back whatever happened. */
export async function see({ id, path, send, answers, wait, touch = [], keep = false, interrupt = false, picture }) {
  let seen;
  try {
    const opened = await send(id, 'open', { params: { path, rehearse: true, ...(answers && { answers }) }, interrupt });
    if (wait) await shows(send, id, wait);
    for (const name of touch) { await send(id, 'touch', { params: { name }, interrupt }); await pause(800); }
    const { type, data } = await send(id, 'screenshot', {});
    const { text, controls } = await send(id, 'page', { params: {} });
    seen = { ...opened, ...picture(type, data), text, controls: controls.length };
  } catch (error) {
    await send(id, 'home', {}).catch(() => {});
    throw error;
  }
  if (!keep) await send(id, 'home', {});
  return { id, ...seen, kept: keep };
}

/** Opens pages one after the other, `times` over, and says how the screen bears it: how long each takes, how smooth it is, what it keeps. */
export async function load({ id, paths, times, seconds, send, interrupt = false, say = () => {} }) {
  const rounds = [];
  try {
    for (let round = 1; round <= times; round++) {
      for (const path of paths) {
        const from = Date.now();
        try {
          await send(id, 'open', { params: { path, rehearse: true }, interrupt });
          const openedMs = Date.now() - from;
          const row = { round, path, ok: true, openedMs, ...await send(id, 'measure', { params: { seconds } }) };
          rounds.push(row);
          say(`${round}/${times}  ${path}  ${openedMs} ms  ${row.fps} fps  ${row.heapMb ?? '?'} MB`);
        } catch (error) {
          // Somebody has the screen now, or it does not answer: more of the same helps nobody.
          rounds.push({ round, path, ok: false, error: error.message });
          say(`${round}/${times}  ${path}  FAIL  ${error.message}`);
          throw Object.assign(error, { stop: true });
        }
      }
    }
  } catch (error) { if (!error.stop) throw error; } finally { await send(id, 'home', {}).catch(() => {}); }
  const good = rounds.filter(row => row.ok), of = key => good.map(row => row[key]).filter(Number.isFinite);
  const grown = paths.map(path => good.filter(row => row.path === path)).filter(rows => rows.length > 1 && Number.isFinite(rows[0].heapMb))
    .map(rows => ({ path: rows[0].path, heapMb: Number((rows.at(-1).heapMb - rows[0].heapMb).toFixed(1)) }));
  return { id, ok: good.length === times * paths.length, opened: good.length, slowestOpenMs: Math.max(...of('openedMs'), 0), lowestFps: of('fps').length ? Math.min(...of('fps')) : null,
    longestFrameMs: Math.max(...of('longestFrameMs'), 0), grown, rounds };
}

const told = device => ({ connection: device.connection, build: device.build, software: device.software, startedAt: device.startedAt, now: device.now?.title ?? null,
  ...Object.fromEntries((device.problems ?? []).map(({ id, state, detail }) => [`problem ${id}`, [state, detail].filter(Boolean).join(': ')])) });

/** Follows a screen and says each change. Ends after `minutes`, and is ok when it stayed in touch without a problem. */
export async function watch({ id, minutes, status, every = 10_000, say = () => {}, clock = Date.now, wait = pause }) {
  const changes = [], end = clock() + minutes * 60_000;
  let before = null, ok = true;
  for (;;) {
    const now = await status().then(told, error => ({ connection: `cannot ask: ${error.message}` }));
    if (now.connection !== 'connected' || Object.keys(now).some(key => key.startsWith('problem '))) ok = false;
    for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(now)])) {
      if ((before?.[key] ?? null) === (now[key] ?? null)) continue;
      const change = { at: new Date(clock()).toISOString(), what: key, from: before ? before[key] ?? null : undefined, to: now[key] ?? null };
      if (before) changes.push(change);
      say(`${change.at}  ${key}: ${change.to ?? 'gone'}`);
    }
    before = now;
    if (clock() + every > end) return { id, ok, minutes, now, changes };
    await wait(every);
  }
}
