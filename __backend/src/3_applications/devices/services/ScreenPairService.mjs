/**
 * Says which of two screens in a room is in charge, and takes what is playing along when that changes.
 *
 * The TV is in charge while it is on, otherwise the monitor (2_domains/devices/screenPair). Whether it is on comes
 * from the house and from the report of the machine that feeds it. Nothing here is on by itself: without a pair in
 * the household's files no state is read.
 */
import { uuid } from '#system/utils/id.mjs';
import { displayState, leadOf } from '#domains/devices/screenPair.mjs';
import { keepsScreen } from '#shared-contracts/device-activity/moving.mjs';

const READ_MS = 3000;
/** This many failed reads in a row before the TV's state counts as not known. */
const MISSES = 3;
const OPEN = ['playing', 'buffering', 'paused'];

// The office picker owns the open score. Tablet sheet music and unrelated holds still stay put.
function officeLearn(activities) {
  const roots = new Set(activities.filter(({ schema, payload }) =>
    schema === 'app.running' && payload.appId === 'piano' && payload.mode === 'office-learn').map(a => a.id));
  return {
    active: roots.size > 0,
    others: activities.filter(a => !roots.has(a.id) && !(a.schema === 'piano.practice' && roots.has(a.parentId))),
  };
}

/** A page's answer when it has no player to stop. */
const NOTHING_OPEN = 'PLAYBACK_OWNER_UNAVAILABLE';

export class ScreenPairService {
  #epoch = uuid();
  #revision = 0;
  #pairs = new Map();
  #deps;
  #listed;
  #turn = null;

  /**
   * @param {object} deps
   * @param {() => Array<{ tv: string, monitor: string, display: string }>} deps.pairs from the household's files
   * @param {(deviceId: string) => Promise<Record<string, string>>} deps.readPower each display's power, by its id
   * @param {(deviceId: string) => { report: object, online: boolean } | null} deps.readReport
   * @param {(deviceId: string) => object[]} deps.activitiesOf what a screen has open
   * @param {{ getSnapshot, transport, queue, adoptSnapshot }} deps.sessions
   * @param {() => object | null} deps.companion what the household shows beside each library
   * @param {(deviceId: string, pair: object) => void} deps.onLead tells a screen that the charge changed
   * @param {(pair: object) => boolean} [deps.isLoading] something is being loaded on the device: the charge changes after it
   * @param {(pair: object, page: string) => boolean} [deps.isReplaced] something else is about to be loaded on that page:
   *   what plays on the other one ends, and does not come along
   * @param {(pair: object) => void} [deps.onHold] something is about to move from one screen to the other
   * @param {(pair: object, page: string) => void} [deps.onSettled] the charge has changed, and the move is over
   */
  constructor({ grants, pairs, readPower, readReport, activitiesOf = () => [], sessions, onLead = () => {}, isLoading = () => false, isReplaced = () => false, onHold = () => {}, onSettled = () => {}, screenOf = page => ({ id: page, name: page }), companion = () => null, scheduler, clock = Date, logger = null }) {
    this.#listed = pairs;
    this.#deps = { grants, readPower, readReport, activitiesOf, sessions, onLead, isLoading, isReplaced, onHold, onSettled, screenOf, companion, scheduler, clock, logger };
  }

  /** @returns {() => void} stops it */
  start() { return this.#deps.scheduler.every(READ_MS, () => this.tick()); }

  /** One look at every pair. A look that is still going is not started again. */
  tick() {
    this.#turn ??= Promise.all(this.#listed().map(pair => this.#look(this.#kept(pair)))).finally(() => { this.#turn = null; });
    return this.#turn;
  }

  #kept(pair) {
    const kept = this.#pairs.get(pair.tv);
    if (kept?.monitor === pair.monitor && kept.display === pair.display) return kept;
    const fresh = { ...pair, revision: this.#revision, state: 'unknown', since: this.#deps.clock.now(), lead: null, power: null, misses: 0, refused: null };
    this.#pairs.set(pair.tv, fresh);
    return fresh;
  }

  async #look(pair) {
    const { readPower, readReport, activitiesOf, clock, logger } = this.#deps;
    const machine = readReport(pair.tv);
    // Nobody to tell, so the house is not asked.
    if (!machine?.online && !readReport(pair.monitor)?.online) return;
    try {
      pair.power = (await readPower(pair.tv))?.[pair.display] ?? null;
      pair.misses = 0;
    } catch (error) {
      if (++pair.misses === MISSES) { pair.power = null; logger?.warn?.('screen-pair.power_unreadable', { deviceId: pair.tv, error: error.message }); }
    }
    const connected = machine?.online ? machine.report.displays?.find(({ id }) => id === pair.display)?.connected ?? null : null;
    const state = displayState({ power: pair.power, connected });
    const now = clock.now();
    if (state !== pair.state) {
      logger?.info?.('screen-pair.display', { deviceId: pair.tv, display: pair.display, state, before: pair.state });
      Object.assign(pair, { state, since: now, refused: null });
      this.#tell(pair);
    }
    // What the TV could not take has gone from the monitor, so there is nothing left to wait for.
    if (pair.refused && this.#open(pair[pair.lead])?.currentItem.contentId !== pair.refusedContent) pair.refused = null;
    const monitor = officeLearn(activitiesOf(pair.monitor));
    const lead = leadOf({ state, since: pair.since, now, was: pair.lead, held: keepsScreen(monitor.others),
      open: monitor.active });
    if (lead === pair.lead || this.#deps.isLoading(pair)) return;
    const learn = pair.lead === 'tv' ? officeLearn(activitiesOf(pair.tv)).active : pair.lead === 'monitor' && monitor.active;
    if (learn || lead !== pair.refused || this.#deps.isReplaced(pair, pair[lead])) await this.#hand(pair, lead, learn);
  }

  /** The old screen pauses first and lets go last, so what was playing is never in neither place. */
  async #hand(pair, lead, learn) {
    try { this.#deps.onHold(pair); await this.#move(pair, lead, learn); } finally { this.#deps.onSettled(pair, pair[pair.lead]); }
  }

  async #move(pair, lead, learn) {
    const { sessions, logger, screenOf, isReplaced } = this.#deps;
    const was = pair.lead;
    const from = was && pair[was];
    const to = pair[lead];
    const replaced = Boolean(from) && isReplaced(pair, to);
    const open = from && !replaced && !learn ? this.#open(from) : null;
    // A stop without one leaves the stopped player open, black, instead of sending the page home.
    const moveId = open || replaced ? uuid() : null;
    const move = { moveId, moveFrom: from, moveFromName: screenOf(from).name, moveTo: to, moveToName: screenOf(to).name };
    const tell = action => sessions.transport(from, { action, commandId: uuid(), move });
    const letGo = async () => {
      const check = (op, answer) => { if (answer?.ok === false && answer.code !== NOTHING_OPEN) logger?.warn?.('screen-pair.let_go_failed', { from, op, error: answer.error ?? null }); };
      const failed = error => ({ ok: false, error: error.message });
      check('stop', await tell('stop').catch(failed));
      // A stop keeps the queue, to play again here. This one went along or was replaced, and left behind it reads as a second player.
      check('clear', await sessions.queue(from, uuid(), { op: 'clear' }).catch(failed));
    };
    if (replaced) {
      // Also with nothing open as far as known: an item that is still starting there would play beside the new one.
      await letGo();
      this.#select(pair, lead, moveId);
      return;
    }
    if (open && open.state !== 'paused') await tell('pause').catch(() => {});
    this.#select(pair, lead, moveId);
    if (!open) return;
    // Asked again: a pause says exactly where it stopped.
    const snapshot = { ...(this.#open(from) ?? open), state: open.state === 'paused' ? 'paused' : 'playing' };
    const taken = await sessions.adoptSnapshot(to, moveId, snapshot, { autoplay: open.state !== 'paused' }).catch(error => ({ ok: false, error: error.message }));
    if (taken?.ok) return letGo();
    logger?.warn?.('screen-pair.move_failed', { moveId, from, to, error: taken?.error ?? null });
    // A lit monitor keeps it, in charge and going on as before. A TV that is off cannot, so there the monitor stays in charge.
    if (lead !== 'tv') return;
    Object.assign(pair, { refused: lead, refusedContent: open.currentItem.contentId });
    this.#select(pair, was, moveId);
    // No answer is not a no: the TV may still start it, and then it would play twice. It may also have opened an empty
    // player to take it, which would stay up. A plain stop: one that names the move sends the screen that was left home.
    await sessions.transport(to, { action: 'stop', commandId: uuid() }).catch(() => {});
    if (open.state !== 'paused') await tell('play').catch(() => {});
  }

  #select(pair, lead, moveId) {
    const before = pair.lead && pair[pair.lead];
    pair.lead = lead;
    this.#tell(pair);
    this.#deps.logger?.info?.('screen-pair.lead', {
      pairId: pair.tv, before, lead: pair[lead], revision: pair.revision, epoch: this.#epoch, ...(moveId && { moveId }),
    });
  }

  #open(deviceId) {
    const last = this.#deps.sessions.getSnapshot(deviceId);
    return last?.online !== false && last?.snapshot?.currentItem && OPEN.includes(last.snapshot.state) ? last.snapshot : null;
  }

  #tell(pair) {
    pair.revision = ++this.#revision;
    this.#deps.grants?.changeOwner(pair.tv, pair.lead && pair[pair.lead]);
    for (const id of [pair.tv, pair.monitor]) this.#deps.onLead(id, this.view(id));
  }

  #of(deviceId) {
    for (const { tv, monitor } of this.#listed()) if (deviceId === tv || deviceId === monitor) return this.#pairs.get(tv) ?? { tv, monitor, lead: null };
    return null;
  }

  /**
   * What a screen of a pair may know. `lead` is whether this one is in charge, null while the station does not know
   * yet: the screen then stays as it was. `tv` is whether this one is the TV. Null for a screen that is not in a pair.
   */
  answer(deviceId) {
    const pair = this.#of(deviceId);
    if (!pair) return null;
    return { epoch: this.#epoch, revision: pair.revision ?? 0, ready: pair.lead !== null,
      tv: deviceId === pair.tv, lead: pair.lead === null ? null : pair[pair.lead] === deviceId, other: deviceId === pair.tv ? pair.monitor : pair.tv,
      displays: this.displays(pair.tv) };
  }

  /**
   * What the page of one screen is told: the screens of its device, as everybody else sees them, and what to show beside
   * the main one. `ready` is false while the station does not know which is the main one.
   */
  view(page) {
    const { ready, epoch, revision } = this.answer(page) ?? { ready: true };
    const screens = this.screens(page);
    return screens.length ? { screens, ready, epoch, revision, companion: this.#deps.companion() } : { screens, ready };
  }

  /** Each screen of a device with two, its TV first: on or off as far as known, and which one is the main one. */
  screens(deviceId) {
    const pair = this.#of(deviceId);
    if (!pair) return [];
    const role = screen => (pair.lead ? (pair.lead === screen ? 'main' : 'sidecar') : null);
    return [{ ...this.#named(pair.tv), power: pair.state ?? 'unknown', role: role('tv') },
      { ...this.#named(pair.monitor), power: this.#deps.readReport(pair.monitor)?.online ? 'on' : 'unknown', role: role('monitor') }];
  }

  #named(page) {
    const { id, name } = this.#deps.screenOf(page);
    return { id, name, page };
  }

  /** What is open on the main screen that would be lost by changing screens: its schema, or null. */
  heldBy(deviceId) {
    const pair = this.#of(deviceId);
    if (!pair) return null;
    return this.#deps.activitiesOf(pair[pair.lead ?? 'monitor']).find((activity) => keepsScreen([activity]))?.schema ?? null;
  }

  /** The displays of a device that is the TV of a pair, with their state. */
  displays(deviceId) {
    const pair = this.#pairs.get(deviceId);
    return pair ? [{ id: pair.display, state: pair.state }] : [];
  }
}
