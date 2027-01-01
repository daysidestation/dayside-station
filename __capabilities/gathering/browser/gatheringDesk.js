import getLogger from '#frontend/lib/logging/Logger.js';
import { mintToken } from '#frontend/lib/deviceIdentity.js';

const BASE = '/api/v1/gatherings';
/** An answer that takes longer than this is a lost connection. */
const ANSWER_MS = 8_000;
const logger = () => getLogger().child({ component: 'gathering' });
const keyOf = id => `gathering:${id}`;

/** `{ visit, attendeeId, attendee }`, kept for this browser tab so that a reload is the same screen of the same person. */
function readPlace(id) {
  try { return JSON.parse(sessionStorage.getItem(keyOf(id))); } catch { return null; }
}
function keepPlace(id, place) {
  try {
    if (place) sessionStorage.setItem(keyOf(id), JSON.stringify(place));
    else sessionStorage.removeItem(keyOf(id));
  } catch { /* the place then lasts until a reload */ }
}

/** Never throws: what the station answered, with `error` and its `message` after a refusal, and `status` 0 without an answer. */
async function ask(path, body) {
  try {
    const response = await fetch(`${BASE}${path}`, {
      signal: AbortSignal.timeout(ANSWER_MS),
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const said = await response.json().catch(() => ({}));
    return { ...said, status: response.status, ...(!response.ok && { error: said.error ?? 'failed' }) };
  } catch {
    return { status: 0, error: 'no_connection' };
  }
}

/**
 * Before the first answer. `status`: 'looking', 'new' for a screen that has not joined, 'here', or 'over'. `refused` is what
 * the station said when this screen could not come in.
 */
export const START = Object.freeze({ gathering: null, status: 'looking', connected: true, refused: null });

/** True when the station did not answer, or could not. Asking again later may help. */
export const isLost = ({ status }) => status === 0 || status >= 500;

/** A page that loses its visit comes back as another screen, or two windows with one visit would put each other out. */
const newScreen = () => `page-${mintToken()}`;

/**
 * One screen's place in one gathering: what it last read, and what it asks for.
 *
 * @param {Object} options
 * @param {string} options.id
 * @param {{person?: string, name?: string}|null} [options.as]  joins at once as this person, and keeps nothing for a reload
 * @param {string|null} [options.screenId]  a screen that is always the same one
 * @param {(state: Object) => void} options.tell  hears `{ gathering, status, connected, refused }` whenever it changes
 */
export function createGatheringDesk({ id, as = null, screenId = null, place = as ? null : readPlace(id), tell = () => {} }) {
  const path = `/${encodeURIComponent(id)}`;
  let state = START;
  let joining = null, reading = null, again = false;

  const set = patch => {
    if (Object.keys(patch).every(key => state[key] === patch[key])) return;
    state = { ...state, ...patch };
    tell(state);
  };
  function settle(next) {
    place = next;
    if (!as) keepPlace(id, next);
  }
  function over() {
    settle(null);
    set({ gathering: null, status: 'over' });
  }
  function take(gathering) {
    if (state.status === 'over') return;
    if (gathering.state === 'ended') { over(); return; }
    if (!(gathering.number < state.gathering?.number)) set({ gathering, status: 'here' });
  }
  async function send(tail, body) {
    const answer = await ask(tail, body);
    set({ connected: !isLost(answer) });
    if (answer.error === 'no_such_gathering') over();
    return answer;
  }

  async function enter(attendee) {
    const answer = await send(`${path}/join`, { attendee, screen: { id: screenId ?? newScreen() } });
    if (answer.error) {
      if (!isLost(answer) && answer.error !== 'no_such_attendee') set({ refused: answer.message ?? 'You cannot come in now.' });
      return answer;
    }
    set({ refused: null });
    settle({ visit: answer.visit, attendeeId: answer.gathering.you.attendeeId, attendee: place?.attendee ?? attendee });
    take(answer.gathering);
    return answer;
  }
  /** One at a time, so a double press joins once. */
  const join = attendee => (joining ??= enter(attendee).finally(() => { joining = null; }));
  /** As the same person, or by the same name when the station does not know that person any more. */
  async function rejoin() {
    const { attendeeId, attendee } = place;
    const answer = await join({ id: attendeeId });
    logger().info('gathering.rejoined', { gatheringId: id, error: answer.error ?? null });
    return answer.error === 'no_such_attendee' ? join(attendee) : answer;
  }

  async function change(tail, body = {}) {
    const attempt = () => send(`${path}${tail}`, { ...body, visit: place?.visit });
    let answer = await attempt();
    if (answer.error === 'no_such_visit' && place) {
      const back = await rejoin();
      answer = back.error ? back : await attempt();
    }
    if (answer.gathering) take(answer.gathering);
    if (answer.error) {
      logger().info('gathering.refused', { gatheringId: id, asked: tail.split('/').at(-1), error: answer.error });
      // The others may have been faster. What this screen shows is then old.
      if (answer.status === 409) void read();
    }
    return answer;
  }

  async function readOnce() {
    if (place) {
      const answer = await send(`${path}?visit=${encodeURIComponent(place.visit)}`);
      if (answer.gathering) take(answer.gathering);
      if (answer.error === 'no_such_visit') await rejoin();
    } else if (as) {
      await join(as);
    } else {
      const { gatherings } = await send('/open');
      if (!gatherings || place) return;
      if (gatherings.some(row => row.id === id)) set({ status: 'new' });
      else over();
    }
  }
  /** One read at a time. A change that is announced during one is read after it. */
  function read() {
    if (state.status === 'over') return Promise.resolve();
    if (reading) { again = true; return reading; }
    reading = readOnce().finally(() => {
      reading = null;
      if (!again) return;
      again = false;
      void read();
    });
    return reading;
  }

  const on = activityId => `/activities/${encodeURIComponent(activityId)}`;
  return {
    id, join, read,
    act: action => (state.gathering?.activity
      ? change(`${on(state.gathering.activity.id)}/act`, { action }) : Promise.resolve({ status: 0, error: 'nothing_open' })),
    openActivity: (kind, setup) => change('/activities', { kind, setup }),
    pauseActivity: activityId => change(`${on(activityId)}/pause`),
    resumeActivity: activityId => change(`${on(activityId)}/resume`),
    closeActivity: activityId => change(`${on(activityId)}/close`),
    takePart: (activityId, part, attendeeId) => change(`${on(activityId)}/part`, { part, attendeeId }),
    seen: ({ input, ready }) => change('/seen', { input, ready }),
    end: () => change('/end'),
    /** Brings somebody else in on a screen of theirs. Their own page or piano takes that screen over when it comes. */
    bring: (attendee, screen) => send(`${path}/join`, { attendee, screen: { id: screen } }),
  };
}

/** Starts one with this person in it, on this page. Answers its desk with the first snapshot, or `{ error, message }`. */
export async function startGathering(attendee) {
  const { error, message, gathering, visit } = await ask('', { attendee, screen: { id: newScreen() } });
  if (error) return { error, message };
  const place = { visit, attendeeId: gathering.you.attendeeId, attendee };
  keepPlace(gathering.id, place);
  return { ...createGatheringDesk({ id: gathering.id, place }), gathering };
}

/** The ids of every open gathering, the newest first, or null without an answer. */
export async function openGatherings() {
  const { gatherings } = await ask('/open');
  return gatherings?.map(({ id }) => id) ?? null;
}

/** Ends one that came to nothing. It is asked again for some minutes when the station does not answer, and then left to run out. */
export async function dissolveGathering(desk) {
  for (let wait = 1_000; isLost(await desk.end()); wait *= 2) {
    if (wait > 120_000) { logger().warn('gathering.not-dissolved', { gatheringId: desk.id }); return; }
    await new Promise(resolve => { setTimeout(resolve, wait); });
  }
}

/** What a screen without a person sees of a gathering. It comes in once, and then reads with the `visit` it got. */
export async function lookInto(id, { visit, screenId }) {
  const path = `/${encodeURIComponent(id)}`;
  const answer = visit ? await ask(`${path}?visit=${encodeURIComponent(visit)}`) : { error: 'no_such_visit' };
  if (answer.error !== 'no_such_visit') return { gathering: answer.gathering, visit };
  return ask(`${path}/join`, { attendee: null, screen: { id: screenId } });
}
