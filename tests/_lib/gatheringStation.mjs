import { GatheringService } from '../../__capabilities/gathering/server/application/GatheringService.mjs';
import { gatheringAsHome } from './gatheringAsHome.mjs';

const silent = { info() {}, warn() {}, error() {} };
const STATUS = { invalid: 400, missing: 404, conflict: 409 };
const ON_ACTIVITY = { pause: 'pauseActivity', resume: 'resumeActivity', close: 'closeActivity', part: 'takePart', act: 'act' };

/**
 * The gatherings of a station for the page tests: the real service behind its routes, asked from home, with a store in
 * memory. `fetch` answers null for an address that is not one of its own. `down` makes every request fail, and `hold`
 * is a promise that keeps back the answers to reads, each with what was true when it was asked. While it is `deaf`, no page
 * hears of a change.
 */
export function gatheringStation({ activities }) {
  const kept = new Map();
  const listeners = new Set();
  const requests = [];
  let next = 0;
  const station = {
    requests, kept, down: false, deaf: false, hold: null,
    onMessage(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    writes: () => requests.filter(({ method }) => method !== 'GET'),
  };
  station.service = gatheringAsHome(new GatheringService({
    activities, clock: () => Date.now(), newId: () => `n${next += 1}`, logger: silent,
    store: {
      readAll: () => [...kept].map(([id, record]) => ({ id, record })),
      save: record => kept.set(record.id, structuredClone(record)), remove: id => kept.delete(id),
    },
    announcer: { changed: (id, number) => { if (!station.deaf) for (const listener of listeners) listener({ topic: 'gathering', event: 'changed', id, number }); } },
  }));
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const run = async (method, id, rest, activityId, visit, body) => {
    const { service } = station;
    if (id === 'open' && method === 'GET') return { gatherings: service.listOpen() };
    if (!id) return service.start(body);
    if (!rest) return { gathering: service.viewFor(id, visit) };
    if (rest === 'join') return service.join(id, body);
    if (rest === 'activities' && !activityId) return { gathering: await service.openActivity(id, body) };
    const name = activityId ? ON_ACTIVITY[rest] : rest;
    return { gathering: await service[name](id, { ...body, activityId }) };
  };
  station.fetch = async (url, { method = 'GET', body } = {}) => {
    const { pathname, searchParams } = new URL(String(url), 'http://station');
    const at = pathname.match(/^\/api\/v1\/gatherings(?:\/([^/]+))?(?:\/(join|seen|end|activities))?(?:\/([^/]+)\/(\w+))?$/);
    if (!at) return null;
    const [, id, what, activityId, on] = at;
    const sent = body ? JSON.parse(body) : undefined;
    requests.push({ method, path: pathname, body: sent ?? null });
    if (station.down) throw new TypeError('Failed to fetch');
    let said;
    try {
      said = answer(200, await run(method, id, on ?? what, activityId, searchParams.get('visit'), sent));
    } catch (error) {
      if (error?.name !== 'GatheringError') throw error;
      said = answer(STATUS[error.kind], { error: error.code, message: error.message });
    }
    if (method === 'GET') await station.hold;
    return said;
  };
  return station;
}
