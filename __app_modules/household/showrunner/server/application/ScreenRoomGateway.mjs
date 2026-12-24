import { sameContent } from '../domain/itemEnd.mjs';
import { cancelled, commandFailure, failed, on, screenName, sent, unanswered } from './outcomes.mjs';
import { follow, waitFor } from './waits.mjs';

const POWER_MS = 4000;
const HOME_MS = 10_000;
const HOME_UNKNOWN_MS = 1500;
const LOOK_MS = 15_000;
// A TV that is off can take over a minute. The proxy and the page give up at 90 s.
const COMMAND_MS = 75_000;
// A load this old is taken for lost, so it cannot hold up the room for good.
const LOAD_LOST_MS = 180_000;
// The screen drops the same item sent twice within 3 s, and answers as if it had played it.
const REPEAT_MS = 3500;
const PAUSE_MS = 3000;
const VOLUME_TTL_MS = 10_000;
const PRESSES = {
  up: { action: 'navigate', direction: 'up' }, down: { action: 'navigate', direction: 'down' },
  left: { action: 'navigate', direction: 'left' }, right: { action: 'navigate', direction: 'right' },
  select: { action: 'select' }, back: { action: 'escape' },
};
const ORIGIN = { kind: 'routine', name: 'Showrunner' };

/** A TV as a show uses it. Everything goes through the household's own device services. */
export class ScreenRoomGateway {
  #sessions; #sendDisplay; #tracker; #wakeAndLoad; #fleet; #receivers; #hasActiveCall; #clock; #scheduler; #newId; #logger;
  #volumes = new Map(); #loads = new Map(); #lastPlayed = new Map();

  constructor({ sessions, sendDisplay, tracker, wakeAndLoad, fleet, receivers, hasActiveCall, clock, scheduler, newId, logger }) {
    this.#sessions = sessions; this.#sendDisplay = sendDisplay; this.#tracker = tracker; this.#wakeAndLoad = wakeAndLoad;
    this.#fleet = fleet; this.#receivers = receivers; this.#hasActiveCall = hasActiveCall;
    this.#clock = clock; this.#scheduler = scheduler; this.#newId = newId; this.#logger = logger;
  }

  /**
   * The resting look, or the TV's own home when the room has none.
   * `until`: when the answer has to be there, by the clock.
   */
  async rest(room, { look = room.rest, signal, until } = {}) {
    const end = this.#end(until);
    if (look) return this.#showLook(room, look, signal, end);
    const busy = await this.#clearLoads(room, signal, end);
    if (busy) return busy;
    if (await this.#power(room) === 'off') return on();
    return await this.#goHome(room, signal, end) ?? on();
  }

  /** The same for a room the show has left, or whose item ended. A TV somebody switched off stays off. */
  async settle(room, { look = room.rest, signal, until } = {}) {
    const end = this.#end(until);
    const busy = await this.#clearLoads(room, signal, end);
    if (busy) return busy;
    if (await this.#power(room) === 'off') return on();
    return this.rest(room, { look, signal, until: end });
  }

  async run(room, trigger, { signal, until } = {}) {
    const end = this.#end(until);
    if (trigger.kind === 'look') return this.#showLook(room, trigger.content, signal, end);
    if (trigger.kind === 'play') return this.#play(room, trigger.content, signal, end);
    if (trigger.kind === 'start') return this.#open(room, trigger.content, signal, end);
    return failed('UNSUPPORTED', 'This room cannot show that.');
  }

  /** One of the show's own cards: its title card, its background, or a black screen. */
  card(room, { ref }, { signal, until } = {}) { return this.#showLook(room, ref, signal, this.#end(until)); }

  async control(room, action, value) {
    if (action === 'volume') return this.#setVolume(room, value);
    if (PRESSES[action]) return this.#answer(room, await this.#sessions.input(room.device, { ...PRESSES[action], commandId: this.#newId() }));
    if (action !== 'pause' && action !== 'play') return failed('UNSUPPORTED', 'This TV does not have that control.');
    const result = await this.#sessions.transport(room.device, { action, commandId: this.#newId() });
    if (result?.ok) return on();
    // Art with music runs the word itself but does not answer it: the scene then says whether it is paused.
    if (result?.code === 'ART_SCENE_ACTIVE') {
      const wanted = action === 'pause';
      if (await waitFor(this.#clock, () => this.#scene(room)?.scene?.paused === wanted, PAUSE_MS)) return on();
    }
    return commandFailure(room, result);
  }

  observe(room) {
    const record = this.#sessions.getSnapshot(room.device);
    const snapshot = record?.snapshot;
    return {
      online: record?.online === true, state: snapshot?.state ?? null, content: snapshot?.currentItem?.contentId ?? null,
      position: snapshot?.position ?? null, duration: snapshot?.currentItem?.duration ?? null, seenAt: Date.parse(record?.lastSeenAt) || 0,
    };
  }

  status(room) {
    const screen = this.observe(room), scene = this.#scene(room)?.scene;
    let media = null;
    if (scene?.ref && typeof scene.paused === 'boolean') media = { state: scene.paused ? 'paused' : 'playing', position: null, duration: null };
    else if (screen.online && screen.content) media = { state: screen.state, position: screen.position, duration: screen.duration };
    return {
      online: this.#receivers.isFresh(room.device) || screen.online || Boolean(this.#scene(room)),
      message: null, volume: this.#volume(room), media,
    };
  }

  #scene(room) { return this.#tracker.current(room.device); }
  #answer(room, result) { return result?.ok ? on() : commandFailure(room, result); }
  #busy(room) { return this.#hasActiveCall(room.device) ? failed('IN_CALL', `${screenName(room)} is in a call.`) : null; }

  #end(until = Infinity) { return Math.min(this.#clock.now() + COMMAND_MS, until); }
  #left(end) { return Math.max(0, end - this.#clock.now()); }

  /**
   * Starts a load. The loader takes one at a time per TV and answers a second one with
   * the first one's result, or not at all, so every command here clears the last load first.
   */
  #load(room, query, options, signal) {
    const id = this.#newId();
    const load = follow(this.#wakeAndLoad.execute(room.device, query, {
      ...options, dispatchId: id, deferredRetry: false, origin: ORIGIN, isCancelled: () => signal?.cancelled === true,
    }), this.#clock);
    Object.assign(load, { id, startedAt: this.#clock.now() });
    this.#loads.set(room.device, load);
    return load;
  }

  /** Waits for the last load to be over. Null when the way is clear; otherwise the failure. */
  async #clearLoads(room, signal, end) {
    const last = this.#loads.get(room.device);
    const clear = () => !last || last.settled || this.#clock.now() - last.startedAt > LOAD_LOST_MS;
    await waitFor(this.#clock, clear, this.#left(end), signal);
    if (signal?.cancelled) return cancelled();
    return clear() ? null : failed('TV_BUSY', `${screenName(room)} is still busy with the last tap. Tap to try again.`);
  }

  async #power(room) {
    try {
      const answer = await this.#scheduler.withDeadline(this.#fleet.state(room.device), { milliseconds: POWER_MS });
      return answer?.state?.power?.displays?.tv ?? null;
    } catch (error) {
      this.#logger.warn?.('showrunner.screen.power-unknown', { deviceId: room.device, error: error.message });
      return null;
    }
  }

  /** Back to the TV's own root view, closing what is on it. Null when it is there; otherwise the failure. */
  async #goHome(room, signal, end) {
    const before = this.#scene(room)?.scene;
    if (before?.kind === 'home') return null;
    const pressedAt = this.#clock.now();
    const pressed = await this.#sessions.input(room.device, { action: 'home', commandId: this.#newId() });
    if (!pressed?.ok) return commandFailure(room, pressed);
    // A TV that is already home says nothing about itself, and says nothing new when it is sent home again.
    const home = await waitFor(this.#clock, () => {
      const now = this.#scene(room);
      return now?.scene?.kind === 'home' && now.lastSeen >= pressedAt;
    }, Math.min(before ? HOME_MS : HOME_UNKNOWN_MS, this.#left(end)), signal);
    if (signal?.cancelled) return cancelled();
    return home || !before ? null : failed('HOME_TIMEOUT', `${screenName(room)} did not close what was on. Tap to try again.`);
  }

  async #showLook(room, look, signal, end) {
    const showing = (since) => {
      const now = this.#scene(room);
      return now?.scene?.ready === true && now.scene.ref === look && now.lastSeen >= since;
    };
    const busy = await this.#clearLoads(room, signal, end);
    if (busy) return busy;
    const power = await this.#power(room);
    if (signal?.cancelled) return cancelled();
    if (power !== 'off' && showing(0)) return on();
    const call = this.#busy(room);
    if (call) return call;
    const startedAt = this.#clock.now();
    let refusal = null;
    if (power !== 'off' && this.#receivers.isFresh(room.device)) {
      const stuck = await this.#goHome(room, signal, end);
      if (stuck) return stuck;
      const result = await this.#sendDisplay(room.device, look, this.#newId());
      if (!result?.ok) refusal = commandFailure(room, result);
      if (refusal && !unanswered(result)) return refusal;
    } else {
      const load = this.#load(room, { display: look }, {
        guardAmbience: () => signal?.cancelled !== true && !this.#hasActiveCall(room.device),
      }, signal);
      // A page that is alive behind a dark panel reports the look too: only the loader knows that the TV came on.
      await waitFor(this.#clock, () => load.settled, this.#left(end), signal);
      if (signal?.cancelled) return cancelled();
      if (!load.settled) return failed('NOT_CONFIRMED', `${screenName(room)} is still starting. Tap to try again.`);
      const problem = this.#loadProblem(room, load) ?? this.#notOurs(room, load);
      if (problem) return problem;
    }
    if (await waitFor(this.#clock, () => showing(startedAt), Math.min(LOOK_MS, this.#left(end)), signal)) return on();
    if (signal?.cancelled) return cancelled();
    return refusal ?? failed('NOT_CONFIRMED', `${screenName(room)} has not said that the picture is up. Tap to try again.`);
  }

  /**
   * On when the TV was turned on, took the film and says it plays. When the time is up: sent if the TV took
   * it; otherwise failed with `late`, since the film can still come on.
   */
  async #play(room, content, signal, end) {
    const busy = await this.#clearLoads(room, signal, end) ?? this.#busy(room);
    if (busy) return busy;
    // What plays now is closed first: the rest of its queue would follow the film.
    if (this.#scene(room)?.scene?.kind === 'media' && this.#receivers.isFresh(room.device)) {
      const stuck = await this.#goHome(room, signal, end);
      if (stuck && !signal?.cancelled) this.#logger.warn?.('showrunner.screen.not-closed', { deviceId: room.device, code: stuck.code });
    }
    const last = this.#lastPlayed.get(room.device);
    if (last && sameContent(last.content, content)) {
      await waitFor(this.#clock, () => this.#clock.now() >= last.load.settledAt + REPEAT_MS, REPEAT_MS, signal);
    }
    if (signal?.cancelled) return cancelled();
    const load = this.#load(room, { play: content, endOfQueue: 'stop', startSeconds: 0 }, {}, signal);
    this.#lastPlayed.set(room.device, { content, load });
    const outcome = await waitFor(this.#clock, () => {
      if (!load.settled) return null;
      const problem = this.#loadProblem(room, load);
      if (problem) return problem;
      const screen = this.observe(room);
      return screen.online && screen.seenAt >= load.startedAt && screen.state === 'playing' && sameContent(screen.content, content) ? on() : null;
    }, this.#left(end), signal);
    if (signal?.cancelled) return cancelled();
    if (outcome) return outcome;
    if (load.settled) return sent();
    return { ...failed('NOT_CONFIRMED', `${screenName(room)} is still starting. If the film comes on, it shows here. If not, tap again.`), late: true };
  }

  /** An app does not say by name that it is open, so this is never more than sent. */
  async #open(room, app, signal, end) {
    const busy = await this.#clearLoads(room, signal, end) ?? this.#busy(room);
    if (busy) return busy;
    const load = this.#load(room, { open: app }, {}, signal);
    await waitFor(this.#clock, () => load.settled, this.#left(end), signal);
    if (signal?.cancelled) return cancelled();
    if (!load.settled) return failed('NOT_CONFIRMED', `${screenName(room)} is not answering. Is it on?`);
    return this.#loadProblem(room, load) ?? this.#notOurs(room, load) ?? sent();
  }

  /** Somebody else's load was under way, and the loader answered with its result. */
  #notOurs(room, load) {
    const id = load.value?.dispatchId;
    return id && id !== load.id ? failed('TV_BUSY', `Something else was being sent to ${screenName(room).replace(/^The/, 'the')}. Tap to try again.`) : null;
  }

  #loadProblem(room, load) {
    if (!load.settled || load.value?.ok) return null;
    this.#logger.warn?.('showrunner.screen.load-failed', {
      deviceId: room.device, step: load.value?.failedStep ?? null, error: load.error?.message ?? load.value?.error ?? null,
    });
    if (load.value?.superseded) return failed('SUPERSEDED', `Something else was sent to ${screenName(room).replace(/^The/, 'the')}.`);
    if (load.value?.failedStep === 'power' || load.value?.failedStep === 'verify') return failed('TV_NOT_ON', `${screenName(room)} did not turn on.`);
    return failed('LOAD_FAILED', `${screenName(room)} did not open it. Tap to try again.`);
  }

  async #setVolume(room, level) {
    const answer = await this.#fleet.volume(room.device, level, { viaLegacyRoute: false });
    if (answer?.kind !== 'ok' || answer.result?.ok === false) return failed('VOLUME_FAILED', `${screenName(room)} did not change its volume.`);
    this.#volumes.set(room.device, { level: answer.level ?? level, at: this.#clock.now(), reading: false });
    return on();
  }

  /** The last level read. A stale one is read again behind the answer, so the page never waits for a TV. */
  #volume(room) {
    const known = this.#volumes.get(room.device) ?? { level: null, at: -Infinity, reading: false };
    if (!known.reading && this.#clock.now() - known.at > VOLUME_TTL_MS) {
      const entry = { ...known, reading: true };
      this.#volumes.set(room.device, entry);
      const finish = (level) => {
        if (this.#volumes.get(room.device) === entry) this.#volumes.set(room.device, { level, at: this.#clock.now(), reading: false });
      };
      Promise.resolve().then(() => this.#fleet.volumeState(room.device)).then(
        (answer) => finish(answer?.kind === 'ok' && answer.result?.ok !== false && Number.isFinite(answer.result?.level) ? answer.result.level : null),
        () => finish(null),
      );
    }
    return known.level;
  }
}
