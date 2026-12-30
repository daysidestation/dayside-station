import { randomUUID } from 'node:crypto';
import { IArcadeGameSessionAnnouncer } from "../../application/ports/IArcadeGameSessionAnnouncer.mjs";
import { ArcadeGameSessionEndReason } from "../../domain/entities/ArcadeGameSession.mjs";
import { createEmptyQueueSnapshot, volumeFields } from '#shared/contracts/media/shapes.mjs';
import { staysHere } from '#shared/contracts/device-activity/moving.mjs';
import { buildDeviceStateBroadcast } from '#shared/contracts/media/envelopes.mjs';

/** After this long without a report the screen reads as offline (DeviceLivenessService), so its page is gone. */
const PAGE_GONE_MS = 45_000;

/**
 * Projects play sessions into the Fleet's device-state shape.
 *
 * A device playing a game and a device playing a video are the same concept —
 * a device, and what is on it — so this publishes the SAME SessionSnapshot on
 * the SAME `device-state:<deviceId>` topic the media fleet already renders,
 * rather than inventing an arcade view beside it. The fleet needs no special
 * case; a game shows up like anything else.
 *
 * Mirrors the playback hub's fleet bridge, including its liveness contract: an
 * active session re-publishes on every progress tick so the liveness service
 * keeps the device online, and an ended session publishes `idle` once and then
 * goes quiet, letting the device age out exactly as a stopped speaker does.
 *
 * `position` carries seconds of ACTUAL PLAY, not elapsed wall-clock — the same
 * number the meter bills on, so the fleet view and the ledger can never
 * disagree about how long a child has been playing.
 */
export class FleetArcadeGameSessionAnnouncer extends IArcadeGameSessionAnnouncer {
  #bus; #logger;

  #publishGame;
  #runs = new Map();
  /** Games open on a screen that nobody has played yet, by device. No session, nothing billed. */
  #unplayed = new Map();

  constructor({ eventBus, publishGame, logger = console }) {
    super();
    if (!eventBus?.broadcast) throw new Error('FleetArcadeGameSessionAnnouncer requires an eventBus with broadcast()');
    this.#publishGame = publishGame;
    this.#bus = eventBus;
    this.#logger = logger;
  }

  async started(session) { this.#publish(session, 'playing'); }

  async progress(session, observation) {
    const state = observation?.state === 'playing' ? 'playing' : 'paused';
    this.#publish(session, state);
  }

  async ended(session) {
    // Nobody has heard from the game, which is no word that it is over: it may still run on a screen that lost its
    // connection. Then nothing is said here, and the device reads as not heard from (DeviceLivenessService) until
    // the game, or the page's own idle beat, is heard again.
    if (session.endReason !== ArcadeGameSessionEndReason.LOST) this.#publish(session, 'idle');
    if (this.#runs.get(session.deviceId)?.sessionId === session.id) this.#clear(session.deviceId);
  }

  #clear(deviceId) {
    this.#runs.get(deviceId)?.publisher.dispose();
    this.#runs.delete(deviceId);
  }

  dispose() {
    this.#publishGame = null;
    for (const deviceId of this.#runs.keys()) this.#clear(deviceId);
    this.#unplayed.clear();
  }

  /**
   * A game on its start card has no session, but the screen is showing it. Say so on every beat, and say idle
   * once when it goes. A page that vanishes says nothing: its beats stop, and the device state ages out or the
   * page's own idle beat is heard again. No idle is made up for it, which would make a dead screen look alive.
   */
  #showUnplayed({deviceId, observation}, session) {
    const {loaded, opened, loadId, observedAt, content} = observation;
    if (session) { this.#unplayed.delete(deviceId); return; }
    const at = Date.parse(observedAt);
    if (at - this.#unplayed.get(deviceId)?.at >= PAGE_GONE_MS) this.#unplayed.delete(deviceId);
    const held = this.#unplayed.get(deviceId);
    if (held && held.at > at) return;
    const same = held?.loadId === loadId;
    if (loaded === true && opened === true && content?.contentId) {
      // The page's load key can include the player's name, so it is never the published id.
      const game = {id: same ? held.id : 'emulator:' + randomUUID(), deviceId, loadId, at, content, playedMs: 0};
      this.#unplayed.set(deviceId, game);
      if (!same) this.#logger.info?.('arcade.game.opened', {deviceId, contentId: content.contentId});
      this.#publish(game, 'paused');
      return;
    }
    const gone = held && (same ? loaded === false : loaded === true);
    if (!gone) return;
    this.#unplayed.delete(deviceId);
    this.#logger.info?.('arcade.game.closed_unplayed', {deviceId, contentId: held.content.contentId});
    this.#publish(held, 'idle');
  }

  observed(input, result) {
    this.#showUnplayed(input, result.session);
    this.#showActivity(input, result);
  }

  #showActivity({deviceId, surface, userId, observation}, {session}) {
    if (!this.#publishGame) return;
    const browser = surface === 'browser-emulator';
    const {state, loaded, loadId, cpuDelta, observedAt, activityBy} = observation;
    const prior = this.#runs.get(deviceId);
    // The screen shows this game itself, with what may be done to it: one row, not two.
    if (activityBy === 'screen') {
      if (prior && prior.observedAt <= Date.parse(observedAt)) this.#clear(deviceId);
      return;
    }
    if (loaded === false) {
      // Late word of an earlier load of the game.
      if (prior?.observedAt > Date.parse(observedAt)) return;
      if (!prior?.sessionId && prior?.loadId === loadId) this.#clear(deviceId);
      return;
    }
    if (session && (session.surface !== surface || Date.parse(session.lastObservedAt) !== Date.parse(observedAt)
      || session.isEnded())) return;
    if (!session && !(browser && loaded && loadId && state === 'paused')) return;
    // The meter tolerates a degraded kiosk-only reading. Activity confirmation
    // additionally needs the real foreground + CPU evidence for this run.
    const evidence = browser || Number.isFinite(cpuDelta);
    if (!browser && prior?.sessionId !== session.id && !(evidence && state === 'playing')) return;
    const at = Date.parse(observedAt);
    if (prior && (prior.observedAt > at || (prior.observedAt === at && prior.sessionId === session?.id))) return;
    const content = session?.content ?? observation.content;
    if (!content?.contentId) {
      if (prior && prior.sessionId !== session?.id) this.#clear(deviceId);
      return;
    }
    // A raw browser load key can include the signed-in player's name.
    const id = browser && loadId
      ? (prior?.loadId === loadId ? prior.id : 'emulator:' + randomUUID())
      : session.id;
    const run = prior ?? {publisher:this.#publishGame(deviceId)};
    run.observedAt = at;
    run.id = id;
    run.sessionId = session?.id;
    run.loadId = loadId;
    this.#runs.set(deviceId, run);
    const emulation = {
      runtime: browser ? 'EmulatorJS' : 'RetroArch',
      ...(content.console && {systemId:content.console}),
      ...(content.consoleLabel && {systemLabel:content.consoleLabel}),
    };
    const title = content.title || content.contentId;
    // A grant holder is not evidence of a player. Only a browser identity
    // observation or an explicit participant counts.
    const players = new Set((session?.participants ?? []).filter(id => typeof id === 'string' && id.trim()));
    if (browser && typeof userId === 'string' && userId.trim()) players.add(userId);
    const people = [...players].map(id => ({id,role:'player'}));
    const playSeconds = (session?.playedMs ?? 0) / 1000;
    const playing = evidence && state === 'playing';
    run.publisher.replace([{
      id, schema:'game.session', version:1, label:title, focused:true, primary:false,
      payload:{gameId:content.contentId, title, phase:evidence ? state : 'unknown',
        playSeconds, ...emulation},
      progress:[{key:'played',kind:'elapsed',unit:'seconds',direction:'up',current:playSeconds,advancing:playing,rate:playing ? 1 : 0}],
      ...(people.length && {audience:{activity:'game',people}}),
      contexts:[
        {schema:'emulation',version:1,payload:emulation},
        {schema:'observation',version:1,payload:{method:browser ? 'direct' : 'inferred'}},
        staysHere(id),
      ],
    }]);
  }

  #publish(session, state) {
    const contentId = session.content?.contentId ?? null;
    const snapshot = {
      sessionId: session.id,
      state,
      currentItem: (state !== 'idle' && contentId)
        ? {
          contentId,
          format: 'game',
          ...(session.content?.title ? { title: session.content.title } : {}),
        }
        : null,
      // Seconds of observed play — the billed number, never wall-clock.
      position: Math.max(0, Math.round(session.playedMs / 1000)),
      // The canonical factory, not a hand-rolled shape: the contract requires
      // upNextCount and a -1 current index, and a snapshot missing either is
      // rejected by the fleet rather than rendered.
      queue: createEmptyQueueSnapshot(),
      config: { shuffle: false, repeat: 'off', shader: null, ...volumeFields(null), playbackRate: 1.0 },
      meta: {
        ownerId: session.deviceId,
        updatedAt: new Date().toISOString(),
        // WebSocketEventBus uses this to arbitrate the kiosk's generic idle
        // heartbeat while a durable game session owns this device state.
        authority: 'arcade-session',
      },
    };

    try {
      this.#bus.broadcast(`device-state:${session.deviceId}`, buildDeviceStateBroadcast({
        deviceId: session.deviceId,
        snapshot,
        reason: state === 'idle' ? 'change' : 'heartbeat',
      }));
    } catch (error) {
      this.#logger.warn?.('arcade.fleet.publish_failed', { deviceId: session.deviceId, error: error.message });
    }
  }
}

export default FleetArcadeGameSessionAnnouncer;
