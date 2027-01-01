import { Gathering } from '../domain/Gathering.mjs';
import { GatheringError } from '../domain/GatheringError.mjs';
import { mayChange } from '../domain/mayChange.mjs';

/** A gathering ends this long after the last input or move. */
export const IDLE_MS = 4 * 60 * 60 * 1000;
/** Input alone is saved about this often, so that a restart does not forget that people are there. */
const SAVE_INPUT_MS = 5 * 60 * 1000;

const invalid = (code, message) => new GatheringError(code, message, 'invalid');
const notFromOutside = () => new GatheringError('ask_somebody_at_home', 'Somebody at home can do this');
const isFlag = value => value === undefined || typeof value === 'boolean';
const asPerson = ({ id, person, name, visitor }) => ({ id, person, name, visitor });

/**
 * The gatherings of the station: who is together, on which screens, what is open and who has which part.
 *
 * It knows no app. `activities` are bound in composition (see ports/GatheringActivity.mjs). Opening one pauses the one
 * before it, and closing it brings the waiting one back.
 *
 * Every change makes a new numbered snapshot, is saved, and is announced by id and number alone. Pages read what they
 * may see with `viewFor`.
 *
 * Changes to one gathering happen one after another.
 *
 * Every call says with `from` how the request came in, `home` or `outside`. What it may do follows from that (see
 * `mayChange`), and not from what an earlier request of the same person could do.
 */
export class GatheringService {
  #gatherings = new Map();
  /** activityId → { gatheringId, provider, ref } */
  #running = new Map();
  #turns = new Map();
  /** The ids of what ended and is still on the disk. */
  #leftover = new Set();
  #providers; #store; #announcer; #clock; #newId; #logger;

  /**
   * @param {Object} deps
   * @param {Object[]} deps.activities  what can be opened, each from `gatheringActivity()`
   * @param {{readAll: () => Object[], save: (record: Object) => void, remove: (id: string) => void}} deps.store
   * @param {{changed: (id: string, number: number) => void}} deps.announcer
   */
  constructor({ activities, store, announcer, clock, newId, logger }) {
    this.#providers = new Map(activities.map(provider => [provider.kind, provider]));
    this.#store = store;
    this.#announcer = announcer;
    this.#clock = clock;
    this.#newId = newId;
    this.#logger = logger;
    for (const provider of activities) provider.onChange(change => this.#heard(provider, change));
  }

  async start({ attendee = null, screen, from } = {}) {
    if (!mayChange({ from }, { what: 'start' })) throw notFromOutside();
    const gathering = new Gathering({ id: this.#newId(), openedAt: this.#clock() });
    const visit = gathering.join({ attendee, screen, from }, this.#newId, this.#clock());
    this.#gatherings.set(gathering.id, gathering);
    this.#logger.info?.('gathering.started', { gatheringId: gathering.id });
    this.#commit(gathering);
    return { gathering: this.viewFor(gathering.id, visit.id, { from }), visit: visit.id };
  }

  join(id, { attendee = null, screen, from } = {}) {
    return this.#inTurn(id, gathering => {
      const visit = gathering.join({ attendee, screen, from }, this.#newId, this.#clock());
      this.#logger.info?.('gathering.joined', { gatheringId: id, people: gathering.attendees.length, screens: gathering.visits.length });
      this.#commit(gathering);
      return { gathering: this.viewFor(id, visit.id, { from }), visit: visit.id };
    });
  }

  openActivity(id, { visit, kind, setup = null, from } = {}) {
    return this.#change(id, { visit, from }, { what: 'open-activity', kind }, async gathering => {
      const provider = this.#providers.get(kind);
      if (!provider) throw invalid('unknown_activity', 'The station has no such activity');
      const activityId = this.#newId();
      await this.#inPlaceOf(gathering.current, async () => {
        const ref = await provider.open({ activityId, setup, holders: [], saved: null });
        this.#running.set(activityId, { gatheringId: id, provider, ref });
      });
      gathering.show(gathering.add({ id: activityId, kind }));
      this.#logger.info?.('gathering.activity-opened', { gatheringId: id, activityId, kind });
    });
  }

  pauseActivity(id, { visit, activityId, from } = {}) {
    return this.#change(id, { visit, from }, { what: 'pause-activity' }, async gathering => {
      const activity = gathering.activity(activityId);
      await this.#tell(activity, 'pause');
      activity.state = 'paused';
    });
  }

  resumeActivity(id, { visit, activityId, from } = {}) {
    return this.#change(id, { visit, from }, { what: 'resume-activity' }, async gathering => {
      const activity = gathering.activity(activityId);
      if (activity.state === 'open') return;
      await this.#inPlaceOf(gathering.current, () => this.#tell(activity, 'resume'));
      gathering.show(activity);
    });
  }

  closeActivity(id, { visit, activityId, from } = {}) {
    return this.#change(id, { visit, from }, { what: 'close-activity' }, async gathering => {
      const activity = gathering.activity(activityId);
      await this.#tell(activity, 'close');
      this.#running.delete(activityId);
      gathering.remove(activity);
      this.#logger.info?.('gathering.activity-closed', { gatheringId: id, activityId, kind: activity.kind });
      const next = gathering.waiting;
      if (activity.state !== 'open' || !next) return;
      try {
        await this.#tell(next, 'resume');
        gathering.show(next);
      } catch (error) {
        // It keeps waiting, and somebody can resume it.
        this.#failed('gathering.resume-failed', error, { gatheringId: id, activityId: next.id });
      }
    });
  }

  /** The person of this visit takes a part, or the one named by `attendeeId` does. */
  takePart(id, { visit, activityId, part, attendeeId, from } = {}) {
    return this.#change(id, { visit, from }, { what: 'take-part', part }, async (gathering, asking) => {
      const activity = gathering.activity(activityId);
      const wanted = this.#providers.get(activity.kind).parts.find(row => row.id === part);
      if (!wanted) throw invalid('unknown_part', 'This activity has no such part');
      const attendee = attendeeId === undefined ? asking : gathering.attendee(attendeeId);
      if (!attendee) throw invalid('attendee_required', 'This screen has nobody to take the part');
      if (gathering.holding(activity, attendee.id)?.part === part) return;
      gathering.checkRoom(activity, wanted);
      const { provider, ref } = this.#running.get(activityId);
      await provider.assign({ ref, part, attendee: asPerson(attendee), credit: asPerson(attendee) });
      gathering.give(activity, part, attendee.id);
    });
  }

  /** What a person does in their part. The activity says itself what changed (`onChange`). */
  act(id, { visit, activityId, action, from } = {}) {
    return this.#inTurn(id, async gathering => {
      const attendee = this.#allowed(gathering, { visit, from }, { what: 'act' });
      const activity = gathering.activity(activityId);
      if (action === null || typeof action !== 'object' || Array.isArray(action)) throw invalid('action_required', 'An action is an object');
      if (activity.state !== 'open') throw new GatheringError('activity_paused', 'This activity is waiting');
      const held = gathering.holding(activity, attendee?.id);
      const { provider, ref } = this.#running.get(activityId);
      if (!held || provider.parts.find(row => row.id === held.part).watches) {
        throw new GatheringError('only_watching', 'Take a seat first');
      }
      await provider.act({ ref, part: held.part, attendee: asPerson(attendee), action });
      return this.viewFor(id, visit, { from });
    });
  }

  /** A screen says that somebody used it (`input`), or whether it can show what is open (`ready`). Who may not say so is only answered. */
  seen(id, { visit, input, ready, from } = {}) {
    return this.#inTurn(id, gathering => {
      if (!isFlag(input) || !isFlag(ready)) throw invalid('invalid_seen', 'input and ready are true or false');
      const screen = gathering.visit(visit, from);
      if (!this.#may(gathering, screen, from, { what: 'seen' })) return this.viewFor(id, visit, { from });
      const now = this.#clock();
      const wasReady = gathering.isReady(screen.attendeeId, now);
      const before = gathering.lastInputAt;
      screen.usedAt = now;
      if (input) gathering.touch(now);
      if (ready !== undefined) gathering.say(screen, ready);
      if (gathering.isReady(screen.attendeeId, now) !== wasReady) {
        this.#commit(gathering);
      } else if (Math.floor(before / SAVE_INPUT_MS) !== Math.floor(gathering.lastInputAt / SAVE_INPUT_MS)) {
        this.#save(gathering);
      }
      return this.viewFor(id, visit, { from });
    });
  }

  /** The whole snapshot, as this screen may see it. */
  viewFor(id, visitId, { from } = {}) {
    const gathering = this.#find(id);
    const visit = gathering.visit(visitId, from);
    const now = this.#clock();
    visit.usedAt = now;
    const open = gathering.current;
    const part = open && (gathering.holding(open, visit.attendeeId)?.part ?? null);
    let activity = null;
    let screen = null;
    if (open) {
      const { provider, ref } = this.#running.get(open.id);
      const { screen: shows, ...view } = provider.view({ ref, part, shared: visit.shared });
      activity = { id: open.id, kind: open.kind, part, view };
      // Numbered by when the activity came to the screen: a page that opened it once is not sent there by every move.
      if (shows) screen = { ...shows, number: open.since };
    }
    return {
      id,
      number: gathering.number,
      state: 'open',
      you: { visit: visit.id, attendeeId: visit.attendeeId, shared: visit.shared },
      attendees: gathering.attendees.map(row => ({ ...asPerson(row), ready: gathering.isReady(row.id, now), away: gathering.isAway(row.id, now) })),
      activities: gathering.activities.map(row => ({
        id: row.id, kind: row.kind, state: row.state,
        parts: this.#providers.get(row.kind).parts.map(spec => ({ ...spec })),
        holders: row.holders.map(({ part: held, attendeeId }) => ({ part: held, attendeeId })),
      })),
      activity,
      screen,
    };
  }

  /** It is over for everybody, and so is whatever waits in it. */
  end(id, { visit, from } = {}) {
    return this.#inTurn(id, gathering => {
      this.#allowed(gathering, { visit, from }, { what: 'end' });
      return this.#end(gathering, 'asked');
    });
  }

  /** Who is open, the newest first, for whoever must not interrupt them. Counts, never names. */
  listOpen() {
    return [...this.#gatherings.values()].reverse().sort((a, b) => b.openedAt - a.openedAt).map(gathering => ({
      id: gathering.id, lastInputAt: new Date(gathering.lastInputAt).toISOString(),
      callLive: false, people: gathering.attendees.length,
    }));
  }

  /** Ends what nobody has used for a long time, and deletes what could not be deleted before. */
  async sweep() {
    for (const id of [...this.#leftover]) this.#erase(id);
    for (const gathering of [...this.#gatherings.values()].filter(row => this.#isIdle(row))) {
      // Somebody may use it, or end it, before its turn comes.
      await this.#inTurn(gathering.id, () => this.#isIdle(gathering) && this.#end(gathering, 'idle')).catch(() => {});
    }
  }

  /**
   * Brings back what was saved. What cannot be brought back keeps its file, and the others still come. One that ended, or
   * that nobody has used for as long as ends one, is forgotten without opening what was in it.
   */
  async restore() {
    let saved;
    try { saved = this.#store.readAll(); } catch (error) { return this.#failed('gathering.restore-failed', error); }
    for (const { id, record, error } of saved) {
      try {
        if (error) throw error;
        if (record.state === 'ended' || this.#isIdle({ lastInputAt: Date.parse(record.lastInputAt) })) {
          this.#forget({ ...record, state: 'ended', activities: [] });
          continue;
        }
        await this.#restoreOne(record);
      } catch (failure) {
        await this.#letGo(id, 'release');
        this.#failed('gathering.restore-failed', failure, { gatheringId: id });
      }
    }
  }

  // --- internals ---

  async #restoreOne(record) {
    const gathering = Gathering.fromRecord(record, this.#clock());
    const person = id => asPerson(gathering.attendee(id));
    for (const activity of gathering.activities) {
      const provider = this.#providers.get(activity.kind);
      if (!provider) throw new GatheringError('unknown_activity', 'The station has no such activity');
      const ref = await provider.open({
        activityId: activity.id, setup: null, saved: record.activities.find(row => row.id === activity.id).saved ?? null,
        holders: activity.holders.map(({ part, attendeeId, creditId }) => ({ part, attendee: person(attendeeId), credit: person(creditId) })),
      });
      this.#running.set(activity.id, { gatheringId: gathering.id, provider, ref });
      // Somebody else may have brought it back first, and not know that it waits.
      await this.#tell(activity, activity.state === 'open' ? 'resume' : 'pause');
    }
    this.#gatherings.set(gathering.id, gathering);
    this.#logger.info?.('gathering.restored', { gatheringId: gathering.id, people: gathering.attendees.length, activities: gathering.activities.length });
    this.#commit(gathering);
  }

  #find(id) {
    const gathering = this.#gatherings.get(id);
    if (!gathering) throw new GatheringError('no_such_gathering', 'This gathering is over', 'missing');
    return gathering;
  }

  /** One thing after another for each gathering, so two people cannot open two activities at once. */
  async #inTurn(id, work) {
    this.#find(id);
    const turn = (this.#turns.get(id) ?? Promise.resolve()).then(() => work(this.#find(id)));
    this.#turns.set(id, turn.catch(() => {}));
    return turn;
  }

  #change(id, { visit, from }, change, work) {
    return this.#inTurn(id, async gathering => {
      await work(gathering, this.#allowed(gathering, { visit, from }, change));
      gathering.touch(this.#clock());
      this.#commit(gathering);
      return this.viewFor(id, visit, { from });
    });
  }

  /** The person asking, null on a screen without one. Throws when they may not. */
  #allowed(gathering, { visit: visitId, from }, change) {
    const visit = gathering.visit(visitId, from);
    if (!this.#may(gathering, visit, from, change)) throw notFromOutside();
    return gathering.attendeeOf(visit);
  }

  #may(gathering, visit, from, change) { return mayChange({ ...gathering.attendeeOf(visit), from }, change); }

  #tell(activity, what) {
    const { provider, ref } = this.#running.get(activity.id);
    return provider[what](ref);
  }

  /** Pauses `before`, then does `work`. When that fails, `before` is open again. */
  async #inPlaceOf(before, work) {
    if (before) await this.#tell(before, 'pause');
    try {
      await work();
    } catch (error) {
      if (before) {
        try { await this.#tell(before, 'resume'); } catch (failure) {
          before.state = 'paused';
          this.#failed('gathering.resume-failed', failure, { activityId: before.id });
        }
      }
      throw error;
    }
  }

  #heard(provider, { ref, input = false }) {
    const running = [...this.#running.values()].find(row => row.provider === provider && row.ref === ref);
    const gathering = running && this.#gatherings.get(running.gatheringId);
    if (!gathering) return;
    if (input) gathering.touch(this.#clock());
    this.#commit(gathering);
  }

  #isIdle(gathering) { return this.#clock() - gathering.lastInputAt >= IDLE_MS; }

  async #end(gathering, reason) {
    const { id } = gathering;
    // First of all: what its activities say while they close is no change to it any more.
    this.#gatherings.delete(id);
    this.#turns.delete(id);
    await this.#letGo(id, 'close');
    gathering.changed();
    this.#forget({ ...gathering.toRecord(() => null), state: 'ended', activities: [] });
    this.#logger.info?.('gathering.ended', { gatheringId: id, reason });
    this.#announce(gathering);
    return { id, number: gathering.number, state: 'ended' };
  }

  /** Deletes what is saved of a gathering that ended. When that fails the file says so, and the sweep tries again. */
  #forget(record) {
    const error = this.#erase(record.id);
    if (!error) return;
    this.#leftover.add(record.id);
    this.#failed('gathering.remove-failed', error, { gatheringId: record.id });
    try { this.#store.save(record); } catch (failure) { this.#failed('gathering.save-failed', failure, { gatheringId: record.id }); }
  }

  #erase(id) {
    try { this.#store.remove(id); } catch (error) { return error; }
    this.#leftover.delete(id);
    return null;
  }

  /** Closes or releases every activity of a gathering. One that fails does not keep the others. */
  async #letGo(gatheringId, how) {
    for (const [activityId, running] of [...this.#running]) {
      if (running.gatheringId !== gatheringId) continue;
      try { await running.provider[how](running.ref); } catch (error) { this.#failed(`gathering.${how}-failed`, error, { gatheringId, activityId }); }
      this.#running.delete(activityId);
    }
  }

  #commit(gathering) {
    gathering.changed();
    this.#save(gathering);
    this.#announce(gathering);
  }

  /** People carry on when the disk fails. What is on it stays as it was. */
  #save(gathering) {
    try {
      this.#store.save(gathering.toRecord(activity => {
        const { provider, ref } = this.#running.get(activity.id);
        return provider.save(ref);
      }));
    } catch (error) {
      this.#failed('gathering.save-failed', error, { gatheringId: gathering.id });
    }
  }

  #announce({ id, number }) {
    try { this.#announcer.changed(id, number); } catch (error) { this.#failed('gathering.announce-failed', error, { gatheringId: id }); }
  }

  /** The code and never the message, which can quote a saved file. */
  #failed(event, error, facts = {}) {
    this.#logger.error?.(event, { ...facts, code: error?.code ?? error?.name });
  }
}
