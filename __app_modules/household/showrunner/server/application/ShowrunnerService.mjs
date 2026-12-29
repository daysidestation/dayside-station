import { BLACK, nextTrigger, parseShow } from '../domain/parseShow.mjs';
import { observeItem, sameContent } from '../domain/itemEnd.mjs';
import { RoomLane } from './RoomLane.mjs';
import { cancelled, failed, screenName } from './outcomes.mjs';
import { appIdOf } from './ScreenRoomGateway.mjs';

const WATCH_MS = 1000;
const TAPS_KEPT = 200;
// From the tap to the end of its command. Reading the show again for the answer comes after it, and the phone gives up at 90 s.
const ANSWER_MS = 78_000;
// How long a film that was still starting when its tap was answered is looked out for.
const LATE_MS = 5 * 60_000;
// How long the TV must say that the game is gone before it is: a page that reloads says nothing for a moment.
const GAME_GONE_MS = 6000;
const PRESSES = ['up', 'down', 'left', 'right', 'select', 'back'];
const REST_TITLE = 'Background';
const CARDS = {
  title: (show) => ({ kind: 'title', title: 'Title card', ...show.titleCard }),
  background: (show) => ({ kind: 'background', title: REST_TITLE, ...show.background }),
  black: () => ({ kind: 'black', title: 'Black screen', ref: BLACK }),
};
/** What the phone needs to know of the show. */
const showWords = ({ id, title, date, titleCard }) => ({ id, title, date, hasTitleCard: Boolean(titleCard) });
/** What a resting card needs of the show. */
const facts = (plan) => ({ title: plan?.show.title, image: plan?.show.background?.image ?? undefined, music: plan?.show.background?.music ?? undefined });
/** What a room needs to rest in this scene. Only the scene's own `room` has the sound. */
const restIn = (plan, scene, room) => ({
  ...facts(plan), look: scene.look ?? undefined, picture: scene.picture ?? undefined, ambient: scene.type === 'ambient', silent: silentIn(scene, room),
});
const silentIn = (scene, room) => scene.rooms.length > 1 && room.id !== scene.room;
/** Every picture this show can have put up in a room. */
const looksOf = (plan, room) => [BLACK, room.rest, plan.show.titleCard?.ref, plan.show.background?.ref, ...plan.scenes.flatMap((scene) => [scene.look, scene.after])].filter(Boolean);
const NO_ROOM = '';

const emptyState = (showId = null) => ({ showId, sceneId: null, done: {}, onNow: {}, chosen: {} });

/** Asked for a show or a scene that is not there. */
/** The API layer recognizes this by `code`, so it need not import the application layer. */
export class ShowrunnerNotFound extends Error {
  code = 'showrunner_not_found';
}

/**
 * Runs a show from an admin's phone. It keeps where the show is, sends each tap to
 * the room's gateway, and marks a tap done only once a screen has taken it. The one
 * thing it does by itself is put the resting look up when an item has ended.
 */
export class ShowrunnerService {
  #store; #content; #gateways; #people; #deviceKnown; #clock; #scheduler; #publish; #logger;
  #state; #revision; #lanes = new Map(); #taps = new Map(); #watches = new Map(); #messages = new Map(); #plan = null; #stopWatching = null;
  #presentation; #generation = 0;
  #late = new Map(); #lastPress = Promise.resolve();

  /**
   * @param {object} ports
   * @param {object} ports.store shows and state (YamlShowStore)
   * @param {object} ports.content ShowContent
   * @param {{ piano: object, screen: object }} ports.gateways by room kind
   * @param {object} ports.presentation shared display ownership and queues
   * @param {(userId: string) => { id: string, name: string } | null} ports.people
   * @param {(message: { revision: number }) => void} ports.publish
   */
  constructor({ store, content, gateways, presentation, people, deviceKnown, clock, scheduler, publish, logger }) {
    this.#store = store; this.#content = content; this.#gateways = gateways; this.#people = people; this.#deviceKnown = deviceKnown;
    this.#clock = clock; this.#scheduler = scheduler; this.#publish = publish; this.#logger = logger;
    this.#presentation = presentation;
    const saved = store.readState();
    this.#state = { ...emptyState(), ...(saved ?? {}), done: saved?.done ?? {}, onNow: saved?.onNow ?? {}, chosen: saved?.chosen ?? {} };
    this.#revision = Number.isInteger(saved?.revision) ? saved.revision : 0;
    // Restore used rooms from the saved show before a second caller can take one.
    // Preview alone has no onNow records and acquires nothing.
    if (saved?.showId && Object.keys(this.#state.onNow).length) {
      const plan = this.#parse(saved.showId, store.readShow(saved.showId), raw => content.known(raw), this.#state.chosen);
      for (const id of Object.keys(this.#state.onNow)) if (plan.rooms[id]) this.#lane(plan.rooms[id]).restore();
    }
  }

  start() {
    this.#stopWatching ??= this.#scheduler.every(WATCH_MS, () => {
      this.watch().catch((error) => this.#logger.error?.('showrunner.watch-failed', { error: error.message }));
    });
  }
  stop() { this.#stopWatching?.(); this.#stopWatching = null; }

  /** @returns {{ shows: object[], openShowId: string|null }} */
  list() {
    const shows = this.#store.listShows().map((id) => {
      const plan = this.#parse(id, this.#store.readShow(id), (raw) => this.#content.known(raw));
      // What is only not looked up yet is no fault of the file.
      return { ...showWords(plan.show), sceneCount: plan.scenes.length, problems: plan.problems.filter((p) => p.message !== 'The songs are still loading.') };
    });
    shows.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title));
    return { shows, openShowId: shows.some((show) => show.id === this.#state.showId) ? this.#state.showId : null };
  }

  async open(showId, { restart = false, guard } = {}) {
    if (!this.#store.listShows().includes(showId)) throw new ShowrunnerNotFound('There is no such show.');
    if (restart || this.#state.showId !== showId) {
      this.#begin(showId, guard);
      this.#logger.info?.('showrunner.opened', { showId, restart });
      this.#changed({ save: true });
    }
    return this.live();
  }

  /** The show is over: only screens this generation still owns are left. */
  async end(guard) {
    if (this.#state.showId) {
      this.#logger.info?.('showrunner.ended', { showId: this.#state.showId });
      this.#begin(null, guard);
      this.#changed({ save: true });
    }
    return this.live();
  }

  #begin(showId, guard) {
    this.#generation++;
    for (const entry of this.#late.values()) entry.signal.cancelled = true;
    this.#late.clear();
    const restart = showId === this.#state.showId;
    for (const lane of this.#lanes.values()) {
      if (restart && lane.owned && lane.room.kind === 'piano') this.#gateways.piano.release(lane.room);
      lane.release({ leave: !restart, guard });
    }
    this.#lanes.clear();
    this.#watches.clear();
    this.#messages.clear();
    this.#plan = null;
    this.#state = emptyState(showId);
  }

  async live() {
    const plan = await this.#load();
    const revision = this.#revision;
    if (!plan) return { show: null, problems: [], revision, sceneId: null, scenes: [], rooms: {}, inFlight: [] };
    const { done, onNow, sceneId } = this.#state;
    return {
      show: showWords(plan.show), problems: plan.problems, revision,
      sceneId: plan.scenes.some((scene) => scene.id === sceneId) ? sceneId : null,
      scenes: plan.scenes.map((scene) => ({
        id: scene.id, title: scene.title, type: scene.type, room: scene.room, rooms: scene.rooms, roomChoices: scene.roomChoices,
        // Null until the look has been read.
        music: scene.picture ? (scene.picture.known ? Boolean(scene.picture.music) : null) : scene.type === 'ambient' && Boolean(plan.show.background?.music),
        note: scene.note, state: scene.state,
        triggers: scene.triggers.map((trigger) => ({
          id: trigger.id, kind: trigger.kind, label: trigger.label, title: trigger.title, person: trigger.person,
          image: trigger.image, duration: trigger.duration, doneAt: done[`${scene.id}/${trigger.id}`] ?? null, problem: trigger.problem,
        })),
        next: nextTrigger(scene, (id) => Boolean(done[`${scene.id}/${id}`])),
      })),
      rooms: Object.fromEntries(Object.values(plan.rooms).map((room) => {
        const available = this.#lanes.get(room.device)?.available ?? this.#presentation.available(room.device);
        const status = available ? this.#gateways[room.kind].status(room)
          : { online: false, message: 'This screen is in use.', volume: null, media: null };
        const now = available && onNow[room.id];
        return [room.id, {
          label: room.label, kind: room.kind, online: status.online, message: this.#messages.get(room.id) ?? status.message, volume: status.volume,
          now: now ? { sceneId: now.scene, triggerId: now.trigger ?? null, kind: now.kind, title: now.title, since: now.since, status: now.status } : null,
          media: status.media, game: status.game ?? null,
        }];
      })),
      inFlight: [...this.#lanes.values()].flatMap((lane) => lane.entries).filter((entry) => entry.info.tapId).map((entry) => entry.info),
    };
  }

  /** `rooms`: where to run it instead of what the file says, from now on in this show. */
  startScene({ sceneId, rooms = null, tapId, operatorId, guard }) {
    return this.#tap(tapId, { guard, action: 'scene', sceneId, rooms, operatorId, limitMs: 0 }, async (before, until) => {
      const plan = rooms ? this.#planWith({ [sceneId]: rooms }) : before;
      const scene = this.#scene(plan, sceneId);
      if (scene.state === 'broken') return failed('BROKEN', plan.problems.find((p) => p.scene === scene.id && !p.trigger)?.message ?? 'This scene cannot be used.');
      const room = plan.rooms[scene.room] ?? null;
      // The show is in one scene: a start still on its way to another room is off.
      for (const lane of this.#lanes.values()) lane.cancelIf((key) => key.startsWith('scene:') && key !== `scene:${sceneId}`);
      return this.#ask(room, {
        guard, key: `scene:${sceneId}`, urgent: true, info: this.#info(tapId, sceneId),
        task: this.#guarded(async (signal) => {
          this.#announce();
          const outcome = room ? await this.#gateways[room.kind].rest(room, { ...restIn(plan, scene, room), signal, until }) : { ok: true, status: 'on' };
          if (!outcome.ok || signal.cancelled) return outcome;
          const left = this.#roomsOf(before, this.#state.sceneId)
            .filter(entry => !scene.rooms.some(id => plan.rooms[id]?.device === entry.device));
          if (room) this.#putRest(plan, room, sceneId, scene.look);
          this.#state.sceneId = sceneId;
          if (rooms) { this.#state.chosen[sceneId] = rooms; this.#plan = plan; }
          this.#changed({ save: true });
          for (const entry of left) this.#settle(plan, entry, guard);
          this.#restOthers(plan, scene, guard);
          return outcome;
        }),
      });
    });
  }

  fire({ sceneId, triggerId, tapId, operatorId, guard }) {
    return this.#tap(tapId, { guard, action: 'trigger', sceneId, triggerId, operatorId }, async (plan, until) => {
      const scene = this.#scene(plan, sceneId);
      const trigger = scene.triggers.find((entry) => entry.id === triggerId);
      if (!trigger) throw new ShowrunnerNotFound('That is no longer in the show.');
      if (trigger.problem) return failed('BROKEN', trigger.problem);
      const notLive = () => (this.#state.sceneId === sceneId ? null : failed('NOT_LIVE', `Start “${scene.title}” first.`));
      if (notLive()) return notLive();
      const room = plan.rooms[scene.room];
      return this.#ask(room, {
        guard, key: `${sceneId}/${triggerId}`, info: this.#info(tapId, sceneId, triggerId),
        task: this.#guarded(async (signal) => {
          // The show may have gone to another scene while this one waited.
          if (notLive()) return notLive();
          this.#announce();
          const outcome = await this.#gateways[room.kind].run(room, trigger, {
            operatorId, signal, until, show: facts(plan), picture: scene.picture, silent: silentIn(scene, room), under: scene.after ?? scene.look ?? room.rest,
          });
          if (!await signal.authorized() || signal.cancelled) return cancelled();
          if (!outcome.ok) {
            if (outcome.late) this.#late.set(room.id, { room, scene, trigger, signal, since: this.#clock.now() });
            if (scene.type === 'board') this.#content.forgetBoard(scene.source);
            return outcome;
          }
          this.#fired(room, scene, trigger, outcome.status, signal);
          if (trigger.kind === 'look') this.#restOthers(plan, scene, guard);
          return outcome;
        }),
      });
    });
  }

  control({ sceneId, action: asked, value, tapId, operatorId, guard }) {
    // A show without a background of its own goes to the resting look instead.
    const action = asked === 'background' && !this.#plan?.show.background ? 'rest' : asked;
    return this.#tap(tapId, { guard, action, sceneId, value, operatorId, limitMs: 0, inTurn: PRESSES.includes(action) }, async (plan, until) => {
      const scene = this.#scene(plan, sceneId);
      const room = plan.rooms[scene.room];
      if (!room) return failed('NO_ROOM', 'This scene has no screen.');
      const gateway = this.#gateways[room.kind];
      if (CARDS[action]) {
        const card = CARDS[action](plan.show);
        if (!card.ref) return failed('NO_PICTURE', 'This show has no title card.');
        return this.#ask(room, {
          guard, key: action, urgent: true,
          task: this.#guarded(async (signal) => {
            const outcome = await gateway.card(room, { ...card, show: facts(plan) }, { signal, until, silent: silentIn(scene, room) });
            if (!outcome.ok || signal.cancelled) return outcome;
            this.#putNow(room, { scene: sceneId, trigger: null, kind: card.kind, title: card.title, status: 'on' });
            this.#changed({ save: true });
            this.#follow(plan, scene, guard, action, (other, options) => this.#gateways[other.kind].card(other, { ...card, show: facts(plan) }, options), (other) => {
              this.#putNow(other, { scene: sceneId, trigger: null, kind: card.kind, title: card.title, status: 'on' });
            });
            return outcome;
          }),
        });
      }
      if (action !== 'rest') return this.#lane(room).submit({
        key: action, control: true, guard,
        task: this.#guarded(signal => gateway.control(room, action, value, signal)),
      }, room);
      return this.#ask(room, {
        guard, key: 'rest', urgent: true,
        task: this.#guarded(async (signal) => {
          const look = this.#lookAfter(plan, room);
          const outcome = await gateway.rest(room, { ...restIn(plan, scene, room), look, signal, until });
          if (!outcome.ok || signal.cancelled) return outcome;
          this.#rested(room, look);
          this.#restOthers(plan, scene, guard);
          return outcome;
        }),
      });
    });
  }

  /** One look at every room with an item on; run once a second. */
  async watch() {
    await this.#watchLate();
    for (const [roomId, now] of Object.entries(this.#state.onNow)) {
      if (now.kind === 'start') {
        if (!this.#plan) await this.#load({ limitMs: 0 });
        this.#watchGame(roomId, now);
        continue;
      }
      if (!now.content) continue;
      const room = this.#plan?.rooms[roomId];
      const watch = this.#watches.get(roomId) ?? { content: now.content, seen: false };
      if (watch.over || !room) {
        // After a restart the show is read again before anything is watched.
        if (!room && !this.#plan) await this.#load({ limitMs: 0 });
        continue;
      }
      const lane = this.#lane(room);
      if (!lane.owned) continue;
      // A film that is still starting goes in this room's place: no look on top of it.
      if (lane.busy || this.#late.has(roomId)) continue;
      const observed = this.#gateways[room.kind].observe(room);
      if (observed.seenAt < Date.parse(now.since)) continue;
      const { watch: seen, outcome } = observeItem(watch, observed, this.#clock.now());
      this.#watches.set(roomId, seen);
      if (seen.seen && now.status === 'sent') { now.status = 'on'; this.#changed({ save: true }); }
      if (!outcome) continue;
      this.#logger.info?.('showrunner.item.over', { roomId, content: now.content, outcome });
      if (outcome === 'other') {
        // Somebody else is using the screen: leave it alone.
        delete this.#state.onNow[roomId];
        this.#watches.delete(roomId);
        lane.release({ leave: false });
        this.#changed({ save: true });
      } else if (room.kind === 'piano') this.#rested(room); // the tablet goes back to its own card
      else this.#restAfterItem(room, now, seen);
    }
  }

  /** A game is on once the TV names it, and over once the TV no longer does: what lay under it is up then. */
  #watchGame(roomId, now) {
    const room = this.#plan?.rooms[roomId];
    if (!room || !now.app || !this.#lane(room).owned || this.#lane(room).busy) return;
    const app = this.#gateways[room.kind].app(room, Date.parse(now.since));
    if (app === undefined) return;
    if (app?.id === now.app) {
      this.#watches.set(roomId, { seen: true });
      if (now.status === 'sent') { now.status = 'on'; this.#changed({ save: true }); }
      return;
    }
    const watch = this.#watches.get(roomId);
    if (!watch?.seen && now.status !== 'on') return;
    const goneAt = watch?.goneAt ?? this.#clock.now();
    this.#watches.set(roomId, { seen: true, goneAt });
    if (this.#clock.now() - goneAt < GAME_GONE_MS) return;
    this.#logger.info?.('showrunner.game.over', { roomId, app: now.app });
    this.#rested(room, this.#lookAfter(this.#plan, room));
  }

  /** A film whose tap was answered before the TV was ready, and that came on after all. */
  async #watchLate() {
    for (const [roomId, { room, scene, trigger, since, signal }] of this.#late) {
      if (signal.cancelled || !this.#lane(room).owned) { this.#late.delete(roomId); continue; }
      if (this.#clock.now() - since > LATE_MS) { this.#late.delete(roomId); continue; }
      const screen = this.#gateways[room.kind].observe(room);
      if (!screen.online || screen.seenAt < since || screen.state !== 'playing' || !sameContent(screen.content, trigger.content)) continue;
      if (!await signal.authorized() || signal.cancelled || this.#late.get(roomId)?.signal !== signal) continue;
      this.#late.delete(roomId);
      this.#logger.info?.('showrunner.item.late', { roomId, content: trigger.content });
      this.#fired(room, scene, trigger, 'on', signal);
    }
  }

  #restAfterItem(room, now, watch) {
    this.#watches.set(room.id, { ...watch, over: true });
    let own = null;
    this.#lane(room).submit({
      key: `end:${now.since}`, yields: true,
      task: this.#guarded(async (signal) => {
        own = signal;
        if (this.#state.onNow[room.id] !== now) return failed('SUPERSEDED', 'Something else is on.');
        const look = this.#lookAfter(this.#plan, room);
        const outcome = await this.#gateways[room.kind].settle(room, { ...facts(this.#plan), look, signal });
        if (signal.cancelled || this.#state.onNow[room.id] !== now) return outcome;
        if (outcome.ok) this.#rested(room, look);
        else this.#say(room, `“${now.title}” ended, but the resting look did not come up. Tap Stop to try again.`);
        return outcome;
      }),
    }, room).then(() => {
      // A tap took its place. If that tap comes to nothing, the item is still over and the look is still due.
      if (own?.cancelled && this.#state.onNow[room.id] === now) this.#watches.set(room.id, { ...watch, since: null, sign: null });
    });
  }

  /**
   * The other rooms of a scene do what the one with the sound has just done, behind the answer.
   * One that does not says so in its own message: the scene goes on.
   */
  #follow(plan, scene, guard, key, put, done) {
    const used = new Set([plan.rooms[scene.room]?.device]);
    for (const id of scene.rooms) {
      const room = plan.rooms[id];
      if (!room || used.has(room.device)) continue;
      used.add(room.device);
      void this.#ask(room, { guard, key: `also:${scene.id}:${key}`, urgent: true, yields: true, task: this.#guarded(async (signal) => {
        const outcome = await put(room, { signal, silent: true });
        if (signal.cancelled) return outcome;
        if (outcome.ok) { done(room); this.#changed({ save: true }); } else this.#say(room, outcome.reason);
        return outcome;
      }) });
    }
  }

  #restOthers(plan, scene, guard) {
    this.#follow(plan, scene, guard, 'rest', (room, options) => this.#gateways[room.kind].rest(room, { ...restIn(plan, scene, room), ...options }),
      (room) => this.#putRest(plan, room, scene.id, scene.look));
  }

  /**
   * The room just left goes to its own resting look, behind the answer: it never holds up the new scene.
   * The sound is in the new scene's room now, so the look comes without its music. What somebody else has
   * put on there meanwhile stays.
   */
  #settle(plan, room, guard) {
    if (!this.#lane(room).owned) return;
    void this.#ask(room, {
      guard, key: 'settle', urgent: true, yields: true,
      task: this.#guarded(async (signal) => {
        const now = this.#state.onNow[room.id];
        if (this.#gateways[room.kind].usedElsewhere?.(room, { content: now?.content, app: now?.app, looks: looksOf(plan, room) })) {
          this.#logger.info?.('showrunner.room.used-elsewhere', { roomId: room.id });
          delete this.#state.onNow[room.id];
          this.#watches.delete(room.id);
          this.#lane(room).release({ leave: false });
          this.#changed({ save: true });
          return { ok: true, status: 'on' };
        }
        const outcome = await this.#gateways[room.kind].settle(room, { ...facts(plan), look: room.rest, silent: true, signal });
        if (signal.cancelled) return outcome;
        if (outcome.ok) this.#rested(room);
        else this.#say(room, `${screenName(room)} did not go back to its resting look.`);
        return outcome;
      }),
    });
  }

  /** What goes up when the item in this room is over: its scene's own look, or the room's. */
  #lookAfter(plan, room) {
    const now = this.#state.onNow[room.id];
    const scene = plan?.scenes.find((entry) => entry.id === now?.scene);
    return scene?.after ?? scene?.look ?? room.rest;
  }

  /** Every command somebody asks for. A film still on its way from an earlier tap is off. */
  #ask(room, command) {
    for (const [id, late] of this.#late) if (late.room.device === room?.device) {
      late.signal.cancelled = true;
      this.#late.delete(id);
    }
    // This also covers rejected authority reads in detached follow/settle work.
    return this.#guarded(() => this.#lane(room).submit(command, room))();
  }

  /** A trigger's screen has taken it. */
  #fired(room, scene, trigger, status, signal) {
    const ends = trigger.kind === 'play';
    this.#putNow(room, {
      scene: scene.id, trigger: trigger.id, kind: trigger.kind, title: ['announce', 'applause', 'background'].includes(trigger.kind)
        ? `${trigger.label}: ${trigger.person.name}` : trigger.title ?? trigger.label,
      status, ...(ends ? { content: trigger.content } : {}), ...(trigger.kind === 'start' ? { app: appIdOf(trigger.content) } : {}),
    });
    // What goes up when this closes waits on the TV from now on.
    if (!signal.cancelled && room.kind === 'screen' && (ends || trigger.kind === 'start')) {
      Promise.resolve(this.#gateways.screen.layUnder(room, this.#lookAfter({ scenes: [scene] }, room)))
        .catch((error) => this.#logger.warn?.('showrunner.screen.not-laid-under', { roomId: room.id, error: error.message }));
    }
    if (trigger.kind === 'start' && status === 'on') this.#watches.set(room.id, { seen: true });
    if (ends) this.#watches.set(room.id, { content: trigger.content, seen: status === 'on' });
    this.#state.done[`${scene.id}/${trigger.id}`] = this.#iso();
    this.#changed({ save: true });
  }

  /** The room is at rest. When it rests on its scene's own look, that is what is on, and the look's trigger is done. */
  #putRest(plan, room, sceneId, look) {
    const scene = plan?.scenes.find((entry) => entry.id === sceneId);
    const trigger = look && scene?.look === look ? scene.triggers.find((entry) => entry.kind === 'look') : null;
    if (trigger) this.#state.done[`${sceneId}/${trigger.id}`] = this.#iso();
    this.#putNow(room, { scene: sceneId, trigger: trigger?.id ?? null, kind: trigger ? 'look' : 'rest', title: trigger?.title ?? REST_TITLE, status: 'on' });
  }

  #rested(room, look = null) {
    const before = this.#state.onNow[room.id];
    if (!before) { this.#messages.delete(room.id); this.#announce(); return; }
    this.#putRest(this.#plan, room, before.scene, look);
    this.#changed({ save: true });
  }

  #putNow(room, now) {
    // Aliases of this surface cannot keep independent return-to-rest watches.
    for (const id of Object.keys(this.#state.onNow)) {
      if (id === room.id || this.#plan?.rooms[id]?.device !== room.device) continue;
      delete this.#state.onNow[id];
      this.#watches.delete(id);
    }
    this.#state.onNow[room.id] = { ...now, since: this.#iso() };
    this.#watches.delete(room.id);
    this.#messages.delete(room.id);
  }

  #say(room, message) {
    this.#messages.set(room.id, message);
    this.#logger.warn?.('showrunner.room.not-settled', { roomId: room.id });
    this.#announce();
  }

  /** The same tap id answers with the first result, however often the phone asks. */
  #tap(tapId, facts, run) {
    let answer = this.#taps.get(tapId);
    if (!answer) {
      facts.generation = this.#generation;
      answer = facts.inTurn ? this.#inTurn(() => this.#runTap(tapId, facts, run)) : this.#runTap(tapId, facts, run);
      this.#taps.set(tapId, answer);
      // Nothing was started: the same tap may be asked again.
      answer.catch(() => this.#taps.delete(tapId));
      if (this.#taps.size > TAPS_KEPT) this.#taps.delete(this.#taps.keys().next().value);
    }
    return answer.then(async (outcome) => ({ ...outcome, live: await this.live() }));
  }

  /** Presses of the remote run one after another, in the order they came; none stands in for another. */
  #inTurn(work) {
    const turn = this.#lastPress.then(work);
    this.#lastPress = turn.catch(() => {});
    return turn;
  }

  async #runTap(tapId, { generation, guard, limitMs, inTurn: _inTurn, ...facts }, run) {
    const askedAt = this.#clock.now();
    const plan = await this.#load({ limitMs });
    if (guard && !await guard.authorized()) return cancelled();
    if (generation !== this.#generation || (guard && !guard.current())) return cancelled();
    const outcome = plan ? await run(plan, askedAt + ANSWER_MS) : failed('NO_SHOW', 'No show is open. Open it again.');
    this.#logger.info?.('showrunner.tap', {
      tapId, ...facts, showId: this.#state.showId, status: outcome.status, code: outcome.code ?? null, tookMs: this.#clock.now() - askedAt,
    });
    this.#announce();
    return { ok: outcome.ok, status: outcome.status, ...(outcome.ok ? {} : { code: outcome.code, reason: outcome.reason }) };
  }

  #guarded(task) {
    return async (signal) => {
      try { return await task(signal); } catch (error) {
        this.#logger.error?.('showrunner.command-error', { error: error.message });
        return failed('INTERNAL', 'That did not work. Tap to try again.');
      }
    };
  }

  /** Read from its file each time, so a change to the show is there at the next look. */
  async #load({ limitMs } = {}) {
    const { showId } = this.#state;
    if (!showId) return null;
    const file = this.#store.readShow(showId);
    if (!file) return null;
    if (file.raw) await this.#content.resolve(file.raw, { limitMs });
    if (this.#state.showId !== showId) return this.#load({ limitMs });
    this.#plan = this.#parse(showId, file, (raw) => this.#content.known(raw), this.#state.chosen);
    return this.#plan;
  }

  #parse(id, file, resolve, chosen = {}) {
    if (file?.error) {
      return { show: { id, title: id, date: null, titleCard: null, background: null }, rooms: {}, scenes: [], problems: [{ scene: null, trigger: null, message: 'The show file could not be read. Check its layout.' }] };
    }
    const devices = new Map();
    const deviceKnown = alias => {
      const device = this.#presentation.resolve(alias);
      devices.set(alias, device);
      return Boolean(device && this.#deviceKnown(device));
    };
    const plan = parseShow(file?.raw, { id, people: this.#people, deviceKnown, resolved: resolve(file?.raw), chosen });
    for (const room of Object.values(plan.rooms)) {
      room.alias = room.device;
      room.device = devices.get(room.alias);
    }
    return plan;
  }

  /** The open show with other rooms for a scene, which nobody has started there yet. */
  #planWith(chosen) {
    return this.#parse(this.#state.showId, this.#store.readShow(this.#state.showId), (raw) => this.#content.known(raw), { ...this.#state.chosen, ...chosen });
  }

  #scene(plan, sceneId) {
    const scene = plan.scenes.find((entry) => entry.id === sceneId);
    if (!scene) throw new ShowrunnerNotFound('That scene is no longer in the show.');
    return scene;
  }

  #roomsOf(plan, sceneId) { return (plan?.scenes.find((scene) => scene.id === sceneId)?.rooms ?? []).map((id) => plan.rooms[id]).filter(Boolean); }

  #lane(room) {
    const device = room?.device ?? NO_ROOM;
    if (!this.#lanes.has(device)) this.#lanes.set(device, new RoomLane({
      clock: this.#clock, presentation: this.#presentation, owner: this.#state.showId, room,
    }));
    return this.#lanes.get(device);
  }

  #info(tapId, sceneId, triggerId = null) { return { tapId, sceneId, triggerId, startedAt: this.#iso() }; }
  #iso() { return new Date(this.#clock.now()).toISOString(); }
  #announce() { this.#changed(); }

  #changed({ save = false } = {}) {
    this.#revision += 1;
    if (save) {
      // The screens have already changed: a disk that will not take it must not turn that into a failure.
      try { this.#store.writeState({ ...this.#state, revision: this.#revision }); } catch (error) {
        this.#logger.error?.('showrunner.state.save-failed', { error: error.message });
      }
    }
    this.#publish({ revision: this.#revision });
  }
}
