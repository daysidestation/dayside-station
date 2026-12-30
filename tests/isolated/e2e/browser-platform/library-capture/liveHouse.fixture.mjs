/**
 * Devices that answer. The sample household's devices only ever say what they
 * were told to say at the start; these take a command, acknowledge it, change,
 * and tell every open page. One house can serve several pages at once: pass it
 * as `conditions.house` to each page's `serveHousehold`.
 *
 * The times follow the real ones: an acknowledgement in well under a second, a
 * changed state published after the device's 500 ms wait, and a report every
 * 5 s without one. Nothing here is a real device, and nothing leaves the test.
 */
import { randomUUID } from 'node:crypto';
import { DeviceStartStatusService } from '../../../../../__backend/src/3_applications/devices/services/DeviceStartStatusService.mjs';
import { createDefaultSessionControls } from '../../../../../shared/contracts/media/sessionControls.mjs';

const ENDS = 0.2;
const PUT_BACK_MS = 60_000;
const VERBS = { paused: 'Paused', stopped: 'Stopped', moved: 'Moved', replaced: 'Replaced' };
/** A name a person gave; a browser nobody named is "another device", as a real screen says it. */
const whoOf = (origin) => (origin?.name && !/^Browser [0-9a-f]{8}$/i.test(origin.name) ? origin.name : 'another device');

/** @typedef {{ state?: 'playing'|'paused'|'idle', items?: object[], index?: number, position?: number, volume?: number }} Start */

/**
 * @param {Record<string, Start>} devices  what each device is doing to begin with
 * @param {{ ackMs?: number, publishMs?: number, reportMs?: number, startMs?: number, lists?: Record<string, { items: object[], startIndex?: number }> }} [options]
 *   the times; and `lists`, what is in a container that is sent whole, and where its queue starts
 */
export function createLiveHouse(devices, { ackMs = 80, publishMs = 500, reportMs = 5000, startMs = 1500, lists = {} } = {}) {
  const pages = new Set();
  const timers = new Set();
  const changed = new Set();
  /** Every command as it arrived: { at, method, deviceId, path, body }. */
  const commands = [];
  /** What a device does wrong: 'no-ack' (never answers), 'offline' (the server refuses), 'busy' or 'never-plays'. */
  const faults = new Map();
  let closed = false;
  let revision = 1;
  let queueIds = 0;

  const after = (ms, run) => {
    const timer = setTimeout(() => { timers.delete(timer); if (!closed) run(); }, ms);
    timers.add(timer);
    return timer;
  };
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const queued = (item) => ({
    queueItemId: `q${++queueIds}`, contentId: item.contentId, title: item.title ?? null, format: item.format ?? 'video',
    duration: item.duration ?? 5400, ...(item.thumbnail && { thumbnail: item.thumbnail }), ...(item.art && { art: item.art }), ...(item.type && { type: item.type }),
  });
  const screens = new Map(Object.entries(devices).map(([id, { state = 'idle', items = [], index = 0, position = 0, volume = 50 }]) => [id, {
    state, items: items.map(queued), index: items.length ? index : -1, position, at: Date.now(), volume, shuffle: false, repeat: 'off', rate: 1,
    sessionId: items.length ? randomUUID() : null, playbackRevision: 1, queueRevision: 1,
    notes: [], restore: null,
  }]));

  /** The one playing: in the queue, or the one that plays on after the queue was cleared. */
  const currentOf = (screen) => screen.items[screen.index] ?? screen.loose ?? null;
  const positionOf = (screen) => (screen.state === 'playing' ? screen.position + ((Date.now() - screen.at) / 1000) * screen.rate : screen.position);
  const frameOf = (id) => {
    const screen = screens.get(id);
    const ts = new Date().toISOString();
    const current = currentOf(screen);
    return {
      topic: `device-state:${id}`, deviceId: id, ts,
      snapshot: {
        sessionId: screen.sessionId, state: screen.state, ...(screen.link && { link: screen.link }), position: positionOf(screen), currentItem: current,
        queue: { items: screen.items, currentIndex: screen.index, upNextCount: 0 },
        config: { shader: null, shuffle: screen.shuffle, repeat: screen.repeat, volume: screen.volume, playbackRate: screen.rate },
        controls: { ...createDefaultSessionControls(), notes: screen.notes.map((note) => ({ ...note, putBack: screen.restore?.noteId === note.id ? { availableUntil: screen.restore.until } : null })) },
        meta: { ownerId: id, updatedAt: ts, playbackOwner: {
          ownerInstanceId: id, playbackRevision: screen.playbackRevision, queueRevision: screen.queueRevision, sessionId: screen.sessionId,
          contentId: current?.contentId ?? null, queueItemId: current?.queueItemId ?? null,
        } },
      },
    };
  };
  const tell = (message) => { for (const send of pages) send(message); };
  // The server's own reading of a start's steps, for the pages that did not send it.
  let hearStep = () => {};
  const starts = new DeviceStartStatusService({
    logger: {},
    progressGateway: {
      subscribeWakeProgress: (listener) => { hearStep = listener; return () => {}; },
      publishStartStatus: (id, status) => tell({ ...status, topic: `device-start:${id}` }),
    },
  });
  starts.start();
  const publish = (id) => {
    revision += 1;
    for (const done of [...changed]) done();
    tell(frameOf(id));
  };

  const hold = (screen) => { screen.position = positionOf(screen); screen.at = Date.now(); };
  const show = (screen, index, position = 0) => {
    screen.index = index;
    screen.loose = null;
    screen.position = position;
    screen.at = Date.now();
    screen.playbackRevision += 1;
  };
  const stop = (screen) => {
    Object.assign(screen, { state: 'idle', items: [], index: -1, loose: null, position: 0, sessionId: null });
    screen.playbackRevision += 1;
  };
  const begin = (screen, items, { index = 0, position = 0, state = 'playing' } = {}) => {
    Object.assign(screen, { items: items.map(queued), state, sessionId: randomUUID() });
    show(screen, index, position);
  };
  const next = (screen) => (screen.index + 1 < screen.items.length ? show(screen, screen.index + 1) : stop(screen));

  // Each device reports every 5 s, and goes on by itself at the end of an item.
  const report = () => { for (const id of screens.keys()) if (faults.get(id) !== 'gone') tell(frameOf(id)); after(reportMs, report); };
  after(reportMs, report);
  const watch = () => {
    for (const [id, screen] of screens) {
      const item = currentOf(screen);
      if (screen.state === 'playing' && item && positionOf(screen) >= item.duration - ENDS) { next(screen); publish(id); }
    }
    after(200, watch);
  };
  after(200, watch);

  const TRANSPORT = {
    play: (screen) => { hold(screen); screen.state = 'playing'; },
    pause: (screen) => { hold(screen); screen.state = 'paused'; },
    stop,
    skipNext: next,
    skipPrev: (screen) => show(screen, Math.max(0, screen.index - 1)),
    seekAbs: (screen, value) => { screen.position = value; screen.at = Date.now(); },
    seekRel: (screen, value) => { screen.position = Math.max(0, positionOf(screen) + value); screen.at = Date.now(); },
    rate: (screen, value) => { hold(screen); screen.rate = value; },
  };
  const takeItem = (screen, { kind, item, collectionItems }) => {
    const items = collectionItems?.length ? collectionItems : [item];
    if (kind === 'playNow' || kind === 'shuffle' || !currentOf(screen)) begin(screen, items, { position: item?.seconds ?? 0 });
    else {
      const at = kind === 'add' ? screen.items.length : screen.index + 1;
      screen.items = screen.items.toSpliced(at, 0, ...items.map(queued));
      screen.queueRevision += 1;
    }
  };
  const QUEUE = {
    'play-now': (screen, body) => begin(screen, [body]),
    'play-next': (screen, body) => takeItem(screen, { kind: 'playNext', item: body }),
    'add-up-next': (screen, body) => takeItem(screen, { kind: 'playNext', item: body }),
    add: (screen, body) => takeItem(screen, { kind: 'add', item: body }),
    jump: (screen, body) => show(screen, screen.items.findIndex((entry) => entry.queueItemId === body.queueItemId)),
    remove: (screen, body) => {
      const at = screen.items.findIndex((entry) => entry.queueItemId === body.queueItemId);
      screen.items = screen.items.filter((entry) => entry.queueItemId !== body.queueItemId);
      if (at < screen.index) screen.index -= 1;
      screen.queueRevision += 1;
    },
    clear: (screen) => { Object.assign(screen, { loose: currentOf(screen), items: [], index: -1 }); screen.queueRevision += 1; },
    'item-action': (screen, body) => (['remove', 'clear'].includes(body.kind) ? QUEUE[body.kind](screen, body) : takeItem(screen, body)),
  };
  const SETTINGS = { volume: (screen, body) => { screen.volume = body.level; }, shuffle: (screen, body) => { screen.shuffle = body.enabled; }, repeat: (screen, body) => { screen.repeat = body.mode; } };

  /** What a command did to what somebody was playing, kept on the device for its pages to say, as a real screen keeps it. */
  function noteOf(screen, kind, origin) {
    if (!kind || !currentOf(screen) || (kind === 'paused' && screen.state === 'paused')) return;
    const at = new Date().toISOString();
    const note = { id: `note-${randomUUID().slice(0, 8)}`, kind, origin: origin ?? null, count: 1, at, label: `${VERBS[kind]} by ${whoOf(origin)}` };
    screen.notes = [note, ...screen.notes].slice(0, 5);
    const { items, index, state } = screen;
    screen.restore = { noteId: note.id, until: new Date(Date.now() + PUT_BACK_MS).toISOString(), items, index, state, position: positionOf(screen) };
  }
  const putBack = (screen) => {
    if (!screen.restore) return;
    const { items, index, position } = screen.restore;
    Object.assign(screen, { items, state: 'playing', sessionId: randomUUID(), restore: null });
    show(screen, index, position);
  };

  /** One command to the device: it changes, acknowledges on the socket, answers the request, then publishes. */
  async function take(id, body, change, kind = null) {
    const screen = screens.get(id);
    const { commandId, origin } = body;
    const refuse = (status, code, error) => ({ status, json: { ok: false, commandId, code, error } });
    await wait(ackMs);
    const fault = faults.get(id);
    if (fault === 'offline') return refuse(409, 'DEVICE_OFFLINE', 'Device is offline');
    if (fault === 'busy') return refuse(409, 'DEVICE_BUSY', 'Device is busy');
    if (fault === 'no-ack') { await wait(5000); return refuse(504, 'DEVICE_REFUSED', 'Device did not acknowledge'); }
    noteOf(screen, kind, origin);
    const answer = change(screen);
    const appliedAt = new Date().toISOString();
    tell({ topic: `device-ack:${id}`, deviceId: id, commandId, ok: true, appliedAt });
    after(publishMs, () => publish(id));
    return { status: 200, json: { ok: true, commandId, appliedAt, ...answer } };
  }

  /**
   * A speaker takes a play at once and sounds it later: until then it goes on with what it played, or is
   * still being connected (`HubSpeakerLoad.mjs`). It plays a list from the part it was told to start at, or else from where the list's own queue starts.
   */
  async function sound(id, query, action) {
    const screen = screens.get(id);
    await wait(ackMs);
    const fault = faults.get(id);
    if (fault === 'busy') return { status: 200, json: { ok: false, failedStep: 'load', refusal: 'contention', error: 'contention' } };
    const step = (name, status) => tell({ topic: `homeline:${id}`, type: 'wake-progress', deviceId: id, dispatchId: query.get('dispatchId'), step: name, status });
    if (!currentOf(screen)) { screen.link = { code: 'absent', detail: 'reconnecting' }; publish(id); }
    if (fault !== 'never-plays') {
      after(startMs, () => {
        const { items: parts, startIndex = 0 } = lists[action.item.contentId] ?? { items: [action.item] };
        const asked = parts.findIndex(({ contentId }) => contentId === query.get('start'));
        const index = asked < 0 ? startIndex : asked;
        screen.link = null;
        begin(screen, parts, { index, position: Number(query.get('startSeconds')) || 0 });
        publish(id);
        step('playback', 'confirmed');
      });
    }
    return { status: 200, json: { ok: true, dispatchId: query.get('dispatchId'), delivery: 'playback-hub', hubAck: 'applied' } };
  }

  /** A start: its steps on the socket, the change once it is ready, and the word that it plays. */
  async function start(id, dispatchId, contentId, change, kind = 'replaced') {
    const screen = screens.get(id);
    const step = (name, status, extra) => {
      const said = { type: 'wake-progress', deviceId: id, dispatchId, contentId, step: name, status, ...extra };
      tell({ topic: `homeline:${id}`, ...said });
      hearStep(id, said);
    };
    step('power', 'running');
    await wait(startMs / 2);
    if (faults.get(id) === 'offline') {
      step('verify', 'failed');
      return { status: 200, json: { ok: false, failedStep: 'verify', error: 'Display did not turn on' } };
    }
    step('verify', 'done');
    step('load', 'running');
    await wait(startMs / 2);
    if (faults.get(id) !== 'never-plays') { noteOf(screen, kind, null); change(screen); }
    step('load', 'done');
    after(publishMs, () => {
      publish(id);
      if (faults.get(id) !== 'never-plays') step('playback', 'confirmed', { ownerId: id, sessionId: screen.sessionId, playbackRevision: screen.playbackRevision });
    });
    return { status: 200, json: { ok: true, dispatchId, totalElapsedMs: startMs } };
  }

  /**
   * The devices' answer to one request, or null when it is none of theirs.
   * @returns {Promise<{ status: number, json: object }>|null}
   */
  function answer(method, path, query, body) {
    const [, id, rest] = /^device\/([^/]+)\/(session\/.+|load)$/.exec(path) ?? [];
    if (!id || !screens.has(id) || (method === 'GET' && rest !== 'load')) return null;
    commands.push({ at: Date.now(), method, deviceId: id, path: rest, body: body ?? Object.fromEntries(query) });
    if (rest === 'load' && method === 'GET') {
      const action = JSON.parse(query.get('itemAction') ?? 'null') ?? { kind: query.get('queue') ? 'add' : 'playNow', item: { contentId: query.get('play') ?? query.get('queue') } };
      if (id.startsWith('speaker-')) return sound(id, query, action);
      return start(id, query.get('dispatchId'), action.item?.contentId, (screen) => takeItem(screen, action), ['playNow', 'shuffle'].includes(action.kind) ? 'replaced' : null);
    }
    if (rest === 'load') {
      const { snapshot, dispatchId } = body;
      return start(id, dispatchId, snapshot.currentItem?.contentId, (screen) => begin(screen, snapshot.queue.items, { index: snapshot.queue.currentIndex, position: snapshot.position, state: snapshot.state === 'paused' ? 'paused' : 'playing' }));
    }
    if (rest === 'session/transport') return take(id, body, (screen) => { TRANSPORT[body.action](screen, body.value); }, { pause: 'paused', stop: 'stopped' }[body.action]);
    if (rest === 'session/put-back') return take(id, body, putBack);
    if (rest === 'session/claim') return take(id, body, (screen) => { const { snapshot } = frameOf(id); stop(screen); return { snapshot, stoppedAt: new Date().toISOString() }; }, 'moved');
    // These devices take a session over by the ordinary load: they hold no player to hand one to.
    if (rest === 'session/handoff') {
      return wait(ackMs).then(() => ({ status: 200, json: { ok: false, commandId: body.commandId, code: 'INVALID_CAPTURE', error: 'No player to hand over to', handoff: { version: 1, transferId: body.params.transferId, op: body.params.op, phase: 'failed', code: 'INVALID_CAPTURE' } } }));
    }
    const queue = /^session\/queue\/([\w-]+)$/.exec(rest)?.[1];
    if (QUEUE[queue]) return take(id, body, (screen) => { QUEUE[queue](screen, body); }, queue === 'play-now' || ['playNow', 'shuffle'].includes(body.kind) ? 'replaced' : null);
    const setting = method === 'PUT' && /^session\/(\w+)$/.exec(rest)?.[1];
    return SETTINGS[setting] ? take(id, body, (screen) => { SETTINGS[setting](screen, body); }) : null;
  }

  return {
    commands, faults, answer,
    startStatus: (id) => starts.get(id),
    ids: () => [...screens.keys()],
    frame: (id) => (screens.has(id) ? frameOf(id) : null),
    get revision() { return revision; },
    /** Resolves when anything changes, or after `ms`. */
    nextChange: (ms) => new Promise((resolve) => {
      const done = () => { clearTimeout(timer); changed.delete(done); resolve(); };
      const timer = setTimeout(done, ms);
      changed.add(done);
    }),
    join(send) { pages.add(send); return () => pages.delete(send); },
    close() { closed = true; timers.forEach(clearTimeout); for (const done of [...changed]) done(); pages.clear(); },
  };
}
