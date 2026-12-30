/**
 * HubSpeakerLoad — a content load for a playback-hub speaker.
 *
 * Hub speakers are devices.yml entries `speaker-<lane colour>` with
 * `type: speaker` (HubFleetBridge publishes their fleet state under the same
 * ids). They have no screen, no WebSocket command handler and no power or
 * display to wake: the hub owns their Bluetooth link, their light switch and
 * mpv. Sent through the screen wake-and-load steps they always ended in
 * "Screen not connected" (2026-12-01, a Media-app play of a playlist to the
 * upstairs bulb). So WakeAndLoadService hands a speaker's load to this class,
 * which sends it as the hub's own play command (SendHubCommand, the use case
 * behind POST /api/v1/playback-hub/command): one play path to the hub. It is
 * built even with no hub configured, so a speaker never falls back to the
 * screen path; it then refuses at once ("The playback hub is not set up").
 *
 * Outcomes (`hubAck` on the result):
 *  - `applied`: the colour is in the command's `applied`. Sent; it does not wait
 *    for sound (a speaker that is off takes 12–60 s to page, light and cache).
 *  - `timeout`: the use case reports the colour `unreachable` with
 *    `cause: 'timeout'` (or no cause). An older hub can hold `/api/play` past
 *    the 30 s request timeout for a speaker that is off and play anyway, so it
 *    is answered as sent: the Media app's 60 s rule on the speaker's own state
 *    decides between playing and "Didn't connect"
 *    (ops:docs/superpowers/specs/2026-12-01-cast-to-hub-speaker-design.md §3).
 *  - `unreachable` with `cause: 'network'`: the hub never got the request, so
 *    nothing will play. Refused at once: "Couldn't reach the playback hub".
 *  - any other skip, or an error the use case throws, is a refusal:
 *    `ok:false, failedStep:'load', refusal:<code>, error:<plain words>`. The
 *    skip's own `message` wins over the plain words for its code
 *    (shared/contracts/media/hubSpeaker.mjs). A reason code is never the error.
 * Nothing here retries.
 *
 * After delivery, when WakeAndLoadService passes a `watch` (the speaker's
 * device-state and its timer), the cast is watched until the speaker sounds
 * it: steps `link` / `fetch` / `start` narrate the hub's own stages, then
 * `playback: confirmed`, or `playback: failed` with `error: 'not-sounding'`
 * after CONFIRM_TIMEOUT_MS. The result returned to the caller is the same with
 * or without it; a newer cast to the speaker, once delivered, ends the earlier
 * watch (one that is refused or fails leaves it running).
 *
 * The progress stream is the screen one (`wake-progress` steps on
 * `homeline:<deviceId>`), so the Media app's progress line and the
 * device-start status work unchanged; the steps a speaker does not have are
 * published as `skipped` with `reason: 'not-applicable'`. `prewarm` is one it
 * has once the hub lists `prewarm`: the hub's prewarm (one reconnect when the
 * link is down and not held, the start track cached, never a sound) is sent
 * ahead of the play and not waited on (`steps.prewarm: {ok, method, sent: true}`).
 *
 * `prepare(deviceId, query, {device})` is the cache-only part of it
 * (`link: false`, never a page), for POST /device/:id/prepare
 * (DevicePlaybackPrepareService): when someone is looking at an item with
 * this speaker as the destination.
 *
 * The play context the Media app sends with an item action (surface,
 * initiation, entry, launchedFrom) is not carried: the hub command has no
 * field for it.
 *
 * Shuffle and a start item ride the command as `shuffle: true` and
 * `start: <content id>`: a `shuffle` item action or `shuffle=1` on the load
 * query shuffles; `start=<id>` names the item to begin at. `start`,
 * `startSeconds` and `repeat` are sent only to a hub that lists them
 * (`sendHubCommand.supports`); one asked for and not sent is logged
 * (`intent-not-sent`).
 *
 * A move onto a speaker (an adopt dispatch with the session's snapshot) is a
 * hub play of that session's queue: the current item's container as the
 * content, the current item as `start` at the session's position
 * (`startSeconds`), `shuffle` when the session was shuffled, and the
 * session's `repeat`. It is offered only once the hub honours `start`
 * (`sendHubCommand.supports.start === true`); before that it is refused as
 * `no-handoff`. Only a session that plays one whole Plex container can move
 * (every queue item from the current item's container, more than one item);
 * any other is refused as `handoff-unsupported`, in plain words.
 *
 * @module applications/devices/services
 */
import { decodeItemAction } from '#shared-contracts/media/item-action.mjs';
import { reportedPosition } from '#shared-contracts/media/shapes.mjs';
import { normalizeCastIntent } from '#shared-contracts/media/castIntent.mjs';
import {
  HUB_SPEAKER_ID_PREFIX, speakerRefusalCode, speakerRefusalText, hubPlayableContentId,
} from '#shared-contracts/media/hubSpeaker.mjs';

export { HUB_SPEAKER_ID_PREFIX };
const HUB_SPEAKER_TYPE = 'speaker';

const PLAY_ITEM_KINDS = new Set(['playNow', 'shuffle']);
const QUEUE_OPS = new Set(['add', 'play-next', 'playNext', 'playFirst']);
// `prewarm` is the hub's own prewarm when the hub lists it (#sendPrewarm).
const NOT_APPLICABLE = ['power', 'verify', 'volume', 'prepare', 'prewarm'];

/** How long a delivered cast waits for a linked speaker to sound the requested item. */
export const CONFIRM_TIMEOUT_MS = 30000;
/**
 * The longest a cast is watched, from delivery. A speaker still reconnecting at
 * CONFIRM_TIMEOUT_MS is waited for until then (paging one that is off takes
 * 12–60 s); a cast that failed at CONFIRM_TIMEOUT_MS is still confirmed if the
 * requested item sounds before then.
 */
export const LINK_CEILING_MS = 90000;

/** A snapshot's queue item ids, normalized (bare and `plex:` ids are one item). */
const queueIds = (snapshot) => (Array.isArray(snapshot?.queue?.items)
  ? snapshot.queue.items.map((item) => hubPlayableContentId(item?.contentId) ?? item?.contentId ?? null).filter(Boolean)
  : []);

/** The hub lane colour of a speaker device, or null for anything else. */
export function hubSpeakerColor(deviceId, device) {
  if (typeof deviceId !== 'string' || !deviceId.startsWith(HUB_SPEAKER_ID_PREFIX)) return null;
  if (device?.type !== HUB_SPEAKER_TYPE) return null;
  const color = deviceId.slice(HUB_SPEAKER_ID_PREFIX.length);
  return color.length > 0 ? color : null;
}

function parseVolume(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
}

/**
 * What to play, from a load query: `{ contentId, kind }` or `{ refusal: <code> }`.
 * The Media app sends `play=<id>` with an `itemAction` (playNow / shuffle /
 * playNext / playFirst / add); automations send `play`, `queue` or `plex`.
 * Plex is supported by every hub. Newer hubs accept named watchlist queues.
 */
export function speakerPlayRequest(query = {}) {
  const intent = normalizeCastIntent(query);
  let raw = null; let kind = 'play';
  if (query.itemAction != null && query.itemAction !== '') {
    let action;
    try { action = decodeItemAction(query.itemAction); } catch { action = null; }
    if (!action) return { refusal: 'invalid-request' };
    if (!PLAY_ITEM_KINDS.has(action.kind)) return { refusal: 'no-queue' };
    // Several items played as one queue (History's replay): the hub plays one
    // thing, so playing the first alone would be something other than asked.
    if (Array.isArray(action.collectionItems) && action.collectionItems.length > 1) return { refusal: 'no-queue' };
    raw = action.item.contentId; kind = action.kind;
  } else if (QUEUE_OPS.has(query.op) || query['play-next'] != null) {
    return { refusal: 'no-queue' };
  } else {
    raw = intent.contentId;
    if (raw === null) return { refusal: 'nothing-to-play' };
  }
  const watchlistId = typeof raw === 'string' && /^watchlist:[A-Za-z0-9_-]{1,128}$/.test(raw) ? raw : null;
  const contentId = hubPlayableContentId(raw) ?? watchlistId;
  if (typeof raw === 'string' && raw.startsWith('files:video/clips/')) {
    return { refusal: 'unsupported-source', message: 'Speakers cannot play local clips. Play this on your phone instead.' };
  }
  if (!contentId) return { refusal: 'unsupported-source' };
  const shuffle = kind === 'shuffle' ? true : intent.shuffle;
  const start = hubPlayableContentId(intent.start);
  return {
    contentId, kind,
    ...(shuffle !== undefined ? { shuffle } : {}),
    ...(start ? { start } : {}),
    ...(intent.startSeconds !== undefined ? { startSeconds: intent.startSeconds } : {}),
    ...(intent.repeat ? { repeat: intent.repeat } : {}),
  };
}

/** The container an item was played from: `containerContentId`, else where it was launched from. */
function itemContainerId(item) {
  // Only `containerContentId`: the Media app's queue expansion stamps it when a
  // whole container was played. `launchedFrom` is not enough: songs added one at
  // a time from an album page all carry that album, and moving them would play
  // the whole album, more than the session held.
  const id = item?.containerContentId ?? null;
  return typeof id === 'string' && id ? id : null;
}

/**
 * The container a session plays whole, or null. Read from the current item
 * only, and only when every queue item carries that same container: a queue
 * built by hand (search picks, a mix of albums) is not one container, and a
 * single song started from an album page is not the album — moving either
 * would play something else.
 */
function wholeContainerId(snapshot) {
  const container = itemContainerId(snapshot?.currentItem);
  if (!container) return null;
  const items = Array.isArray(snapshot?.queue?.items) ? snapshot.queue.items : [];
  if (items.length < 2) return null;
  return items.every((item) => itemContainerId(item) === container) ? container : null;
}

/**
 * A move onto a speaker: `{ contentId, kind, start?, shuffle?, startSeconds?, repeat? }` from the
 * session snapshot, or `{ refusal }` when the session is not one whole Plex
 * container the hub can play.
 */
export function speakerHandoffRequest(snapshot) {
  const contentId = hubPlayableContentId(wholeContainerId(snapshot));
  if (!contentId) return { refusal: 'handoff-unsupported' };
  const start = hubPlayableContentId(snapshot?.currentItem?.contentId);
  const shuffle = snapshot?.config?.shuffle === true;
  // The session's own spot and repeat travel with it, read the way a cast
  // query's are (normalizeCastIntent); the offset only means something with a start item.
  const intent = normalizeCastIntent({ startSeconds: start ? reportedPosition(snapshot) ?? undefined : undefined, repeat: snapshot?.config?.repeat });
  return {
    contentId, kind: 'handoff',
    ...(start ? { start } : {}),
    ...(shuffle ? { shuffle: true } : {}),
    ...(intent.startSeconds !== undefined ? { startSeconds: intent.startSeconds } : {}),
    ...(intent.repeat ? { repeat: intent.repeat } : {}),
  };
}

/** The refusal code for an error the use case threw. */
function thrownRefusalCode(err) {
  if (err?.name === 'EntityNotFoundError') return 'unknown_target';
  if (err?.name === 'ValidationError') return 'invalid-request';
  return 'unreachable';
}

export class HubSpeakerLoad {
  #sendHubCommand; #refreshHubStatus; #clock; #logger;
  /** deviceId -> the watch of its newest delivered cast ({ dispatchId, end }) */
  #watches = new Map();

  /**
   * @param {Object} deps
   * @param {{ execute(input: {action: string, target: string, contentId?: string, volume?: number|null, shuffle?: boolean, start?: string}):
   *   Promise<{applied: string[], skipped: Array<{color: string, reason: string, message?: string}>}> }|null} deps.sendHubCommand
   *   null when the household has no playback hub: every speaker load is refused.
   * @param {{ now(): number }} deps.clock
   * @param {Object} [deps.logger]
   */
  constructor({ sendHubCommand = null, refreshHubStatus = null, clock, logger = console } = {}) {
    if (sendHubCommand !== null && typeof sendHubCommand?.execute !== 'function') {
      throw new Error('HubSpeakerLoad: sendHubCommand must have execute() or be null');
    }
    if (typeof clock?.now !== 'function') throw new Error('HubSpeakerLoad requires clock');
    this.#sendHubCommand = sendHubCommand;
    this.#refreshHubStatus = refreshHubStatus;
    this.#clock = clock;
    this.#logger = logger;
  }

  /** Ends every watch: no timer, no subscription, nothing more reported. */
  stop() {
    for (const watch of [...this.#watches.values()]) watch.end();
    this.#watches.clear();
  }

  /** Whether this device's loads go to the hub. */
  owns(deviceId, device) {
    return hubSpeakerColor(deviceId, device) !== null;
  }

  /**
   * @param {string} deviceId
   * @param {Object} query - the load query (play / queue / itemAction / volume)
   * @param {Object} ctx
   * @param {Object} ctx.device
   * @param {string} ctx.dispatchId
   * @param {boolean} [ctx.requirePlaybackConfirmation]
   * @param {number} ctx.startTime
   * @param {(step: string, status: string, extra?: Object) => void} ctx.emit - wake-progress for this dispatch
   * @param {Object|null} [ctx.adoptSnapshot]
   * @param {() => boolean} [ctx.isCancelled]
   * @param {{ observe(listener: (payload: object) => void): Function,
   *           after(ms: number, task: Function): Function,
   *           current?: () => object|null }|null} [ctx.watch]
   *   the speaker's device-state, a timer, and its last published snapshot:
   *   with them a delivered cast is watched until it sounds (see #watch);
   *   without, `delivered` is the end.
   * @returns {Promise<Object>} the wake-and-load result shape
   */
  async load(deviceId, query, { device, dispatchId, startTime, emit, adoptSnapshot = null, isCancelled = null, requirePlaybackConfirmation = false, watch = null }) {
    const color = hubSpeakerColor(deviceId, device);
    const result = { ok: false, deviceId, dispatchId, delivery: 'playback-hub', steps: {}, canProceed: false, allowOverride: false, coldWake: false, cameraAvailable: true };
    const finish = () => { result.totalElapsedMs = this.#clock.now() - startTime; return result; };
    const refuse = (code, { message = null, detail = null } = {}) => {
      const error = (typeof message === 'string' && message.trim()) ? message.trim() : (speakerRefusalText(code) ?? speakerRefusalText('not-applied'));
      emit('load', 'failed', { error, refusal: code, method: 'playback-hub' });
      result.error = error;
      result.refusal = code;
      result.failedStep = 'load';
      result.steps.load = { ok: false, error, refusal: code };
      this.#logger.warn?.('wake-and-load.hub-speaker.refused', { deviceId, dispatchId, color, refusal: code, error, detail });
      return finish();
    };

    // A move plays the session's container from its current item, so it waits
    // until the hub honours `start` (SendHubCommand `supports.start`, BULBCAST
    // B9); before that it would restart the container from track 1.
    const handoffReady = this.#sendHubCommand?.supports?.start === true;
    const request = !adoptSnapshot ? speakerPlayRequest(query)
      : handoffReady ? speakerHandoffRequest(adoptSnapshot) : { refusal: 'no-handoff' };
    const volume = parseVolume(query?.volume);
    this.#logger.info?.('wake-and-load.hub-speaker.start', {
      deviceId, dispatchId, color, contentId: request.contentId ?? null, kind: request.kind ?? null, volume,
      shuffle: request.shuffle === true, start: request.start ?? null,
      startSeconds: request.startSeconds ?? null, repeat: request.repeat ?? null,
      hubConfigured: this.#sendHubCommand !== null,
    });

    // The link and the first track, warmed ahead of the play that follows:
    // sent without waiting, so the cast is not held up, and never fatal.
    // A shuffled cast with no start names no track: its item 0 will not play
    // first, and fetching it would compete with the prime (link only).
    const castTrack = request.start ?? (request.shuffle === true ? null : request.contentId);
    const prewarmSent = !request.refusal && this.#sendPrewarm(deviceId, color, castTrack, { dispatchId });
    for (const step of NOT_APPLICABLE) {
      if (step === 'volume' && volume !== null) continue;
      if (step === 'prewarm' && prewarmSent) {
        emit('prewarm', 'done', { method: 'playback-hub', sent: true });
        result.steps.prewarm = { ok: true, method: 'playback-hub', sent: true };
        continue;
      }
      emit(step, 'skipped', { reason: 'not-applicable' });
      result.steps[step] = { ok: true, skipped: 'not-applicable' };
    }
    if (volume !== null) {
      // The volume rides the play command; the hub clamps it to the slot.
      emit('volume', 'done', { level: volume, method: 'playback-hub' });
      result.steps.volume = { ok: true, level: volume };
    }

    emit('load', 'running', { method: 'playback-hub' });
    if (!this.#sendHubCommand) return refuse('not-set-up');
    if (request.refusal) return refuse(request.refusal, { message: request.message });
    if (request.contentId.startsWith('watchlist:') && this.#sendHubCommand.supports?.watchlist !== true) {
      return refuse('unsupported-source');
    }
    if (isCancelled?.()) {
      result.error = 'Dispatch cancelled';
      result.cancelled = true;
      result.failedStep = 'load';
      this.#logger.info?.('wake-and-load.cancelled', { deviceId, dispatchId, afterStep: 'prewarm' });
      return finish();
    }

    const hubStarts = this.#sendHubCommand.supports?.start === true;
    if (requirePlaybackConfirmation && request.start && !hubStarts) return refuse('no-handoff');
    // What the speaker was doing before this cast: the watch tells the playlist
    // it was already playing from the one this cast loads (#watch).
    let baseline = null;
    if (typeof watch?.current === 'function') {
      try { baseline = watch.current() ?? null; } catch { baseline = null; }
    }
    // Asked for, and the hub cannot take it: the cast goes without it. Said once
    // per load, so a silent drop shows. Which fields, never what they named.
    const dropped = [
      ...(request.start && !hubStarts ? ['start'] : []),
      ...(request.startSeconds !== undefined && !hubStarts ? ['startSeconds'] : []),
      ...(request.repeat && this.#sendHubCommand.supports?.repeat !== true ? ['repeat'] : []),
    ];
    if (dropped.length) {
      this.#logger.warn?.('wake-and-load.hub-speaker.intent-not-sent', { dispatchId, dropped });
    }
    let commandResult;
    try {
      commandResult = await this.#sendHubCommand.execute({
        action: 'play', target: color, contentId: request.contentId, volume,
        ...(requirePlaybackConfirmation ? { dispatchId } : {}),
        ...(request.shuffle !== undefined ? { shuffle: request.shuffle } : {}),
        ...(request.start && hubStarts ? { start: request.start } : {}),
        ...(request.startSeconds !== undefined && hubStarts ? { startSeconds: request.startSeconds } : {}),
        ...(request.repeat && this.#sendHubCommand.supports?.repeat === true ? { repeat: request.repeat } : {}),
      });
    } catch (err) {
      return refuse(thrownRefusalCode(err), { detail: err?.message ?? String(err) });
    }
    const applied = Array.isArray(commandResult?.applied) ? commandResult.applied : [];
    let hubAck = 'applied';
    if (!applied.includes(color)) {
      const skip = (commandResult?.skipped ?? []).find((s) => s?.color === color) ?? null;
      if (skip?.reason !== 'unreachable' || skip?.cause === 'network') {
        return refuse(speakerRefusalCode(skip?.reason), { message: skip?.message ?? null, detail: skip?.reason ?? null });
      }
      // No answer in time (or no answer at all): the hub may still play it.
      hubAck = 'timeout';
      this.#logger.warn?.('wake-and-load.hub-speaker.unacknowledged', { deviceId, dispatchId, color, contentId: request.contentId });
    }

    // Delivered: this cast is now the one that matters, and the earlier cast to
    // this speaker stops waiting. Not before: a newer load that is refused or
    // fails leaves the earlier one playing, and it is still watched.
    const earlier = this.#watches.get(deviceId);
    if (earlier && earlier.dispatchId !== dispatchId) {
      earlier.end();
      this.#logger.info?.('wake-and-load.hub-speaker.watch-superseded', { deviceId, dispatchId: earlier.dispatchId, by: dispatchId });
    }
    emit('load', 'done', { method: 'playback-hub', hubAck });
    result.steps.load = { ok: true, method: 'playback-hub', contentId: request.contentId, hubAck };
    result.ok = true;
    result.canProceed = true;
    result.hubAck = hubAck;
    finish();
    this.#logger.info?.('wake-and-load.hub-speaker.sent', {
      deviceId, dispatchId, color, contentId: request.contentId, hubAck, totalElapsedMs: result.totalElapsedMs,
    });
    if (watch && typeof watch.observe === 'function' && typeof watch.after === 'function') {
      // Observation only, after delivery: the command above was never held for it.
      try {
        this.#watch(deviceId, {
          dispatchId, requirePlaybackConfirmation, emit, observe: watch.observe, after: watch.after, baseline,
          containerId: hubPlayableContentId(request.contentId),
          startItem: request.start && hubStarts ? hubPlayableContentId(request.start) : null,
        });
      } catch (err) {
        this.#logger.warn?.('wake-and-load.hub-speaker.watch-failed', { deviceId, dispatchId, error: err?.message ?? String(err) });
      }
    }
    return result;
  }

  /**
   * Warm a speaker someone has picked, before any play (POST
   * /device/:id/prepare, DevicePlaybackPrepareService): the hub's prewarm
   * with `link: false` caches the track a cast would start with (the cast
   * intent's start item, else what it plays) and never pages the speaker: a
   * look at an item must not take a shared speaker from a phone. Nothing sounds.
   * Never throws: a hub without `prewarm`, no hub, or a device that is not a
   * hub speaker is `skipped`; a refusal or failure is `failed`, and the cast
   * that follows goes on as it would have.
   *
   * @param {string} deviceId
   * @param {Object} query - a cast query (`contentId` / `play` / `queue`, `start` / `startItem`)
   * @param {{ device: Object }} ctx
   * @returns {Promise<{kind: 'prepared', status: 'ok'|'skipped'|'failed', contentId: string|null, ms: number}>}
   *   the shape DevicePlaybackPrepareService answers for a screen
   */
  async prepare(deviceId, query, { device } = {}) {
    const color = hubSpeakerColor(deviceId, device);
    const skipped = { kind: 'prepared', status: 'skipped', contentId: null, ms: 0 };
    if (!color || this.#sendHubCommand?.supports?.prewarm !== true) return skipped;
    const intent = normalizeCastIntent(query);
    const contentId = hubPlayableContentId(intent.start) ?? hubPlayableContentId(intent.contentId);
    const started = this.#clock.now();
    let ok = false;
    try {
      // Cache only: someone looked at an item, nobody asked for the speaker yet.
      const answer = await this.#sendHubCommand.execute({ action: 'prewarm', target: color, ...(contentId ? { contentId } : {}), link: false });
      ok = Array.isArray(answer?.applied) && answer.applied.includes(color);
      if (!ok) {
        const skip = (answer?.skipped ?? []).find((s) => s?.color === color) ?? null;
        this.#logger.warn?.('wake-and-load.hub-speaker.prewarm-failed', { deviceId, color, contentId, reason: skip?.reason ?? null, cause: skip?.cause ?? null });
      }
    } catch (err) {
      this.#logger.warn?.('wake-and-load.hub-speaker.prewarm-failed', { deviceId, color, contentId, error: err?.message ?? String(err) });
    }
    const ms = this.#clock.now() - started;
    this.#logger.info?.('wake-and-load.hub-speaker.prepared', { deviceId, color, contentId, ok, ms });
    return { kind: 'prepared', status: ok ? 'ok' : 'failed', contentId: ok ? contentId : null, ms };
  }

  /**
   * A cast's own prewarm, sent ahead of its play and not waited on. Returns
   * whether it was sent (the hub lists `prewarm`); its answer is only logged.
   */
  #sendPrewarm(deviceId, color, rawContentId, { dispatchId }) {
    if (!color || this.#sendHubCommand?.supports?.prewarm !== true) return false;
    const contentId = hubPlayableContentId(rawContentId);
    let pending;
    try {
      pending = this.#sendHubCommand.execute({ action: 'prewarm', target: color, ...(contentId ? { contentId } : {}) });
    } catch (err) {
      pending = Promise.reject(err);
    }
    Promise.resolve(pending).catch((err) => {
      this.#logger.warn?.('wake-and-load.hub-speaker.prewarm-failed', { deviceId, dispatchId, color, contentId, error: err?.message ?? String(err) });
    });
    return true;
  }

  /**
   * Watch a delivered cast on the speaker's own published state (HubFleetBridge's
   * `device-state:<id>` snapshot and its `lane`, the hub's status of the speaker)
   * and narrate it on the cast's progress stream:
   *  - `link` running while the speaker is not linked, with the hub's own words
   *    (`lane.detail`, "reconnecting — 2 tries failed, next in 8 s"); done once linked;
   *  - `fetch` running while linked with the player not yet running (the hub
   *    primes the playlist); done once the player runs;
   *  - `start` running while the player runs but the requested item is not yet
   *    sounding; done when it is.
   * It lands on `playback: confirmed` when a LIVE snapshot shows the sink live
   * (`lane.sinkLive`), playing, the current item the requested start item (or,
   * with none, the first item of the speaker's queue, or the container itself
   * while the hub cannot name the track), and no other dispatch named by the lane.
   * With no start item, the snapshot must also show THIS cast's playlist, not
   * the one the speaker was already playing (`baseline`, read before the
   * command): the hub answers a cast at once and keeps playing the old playlist
   * while it fetches the new one, and the queue the bridge publishes is
   * refreshed only every 15 s. So the first item counts only when the speaker
   * was idle (or unknown) before, or the queue's head changed, or the current
   * item moved off a real track of the old queue, or the same item restarted
   * (its position went back); see `fresh`.
   * The playlist ref (`container`) counts only for a speaker idle before: the
   * hub names the new playlist from the tap on, while the old one still plays.
   *
   * Timing, one watcher: at CONFIRM_TIMEOUT_MS a linked (or unknown) speaker
   * not sounding the item gets `playback: failed`, `error: 'not-sounding'`, with
   * the hub's last words and what plays instead; one still not linked is waited
   * for until LINK_CEILING_MS and fails then. Until LINK_CEILING_MS (from
   * delivery) a failed cast is still watched, and the item sounding then sends a
   * corrective `playback: confirmed` for the same dispatch. At the ceiling the
   * watch ends either way.
   *
   * Not evidence: an `unsure` replay or any snapshot carrying `ageMs` (a replay
   * of an old one), a snapshot with no time or one stamped before delivery,
   * another device's.
   */
  #watch(deviceId, { dispatchId, requirePlaybackConfirmation, emit, observe, after, baseline, containerId, startItem }) {
    const deliveredAt = this.#clock.now();
    const steps = new Map(); // step -> { status, detail }
    let ended = false; let unsubscribe = null; let cancelTimer = null; let cancelRefresh = null;
    let failed = false; // `not-sounding` was reported; still watched until the ceiling
    let last = null; // the last live snapshot
    const before = (() => {
      if (!baseline || baseline.state === 'idle') return null;
      const ids = queueIds(baseline);
      const current = hubPlayableContentId(baseline.currentItem?.contentId) ?? baseline.currentItem?.contentId ?? null;
      return {
        head: ids[0] ?? null,
        current,
        // A real track of the old queue; a playlist ref or lane fallback is not one.
        track: current && ids.includes(current) ? current : null,
        position: reportedPosition(baseline),
      };
    })();
    /**
     * This snapshot shows the cast's own playlist, not the one already playing.
     * The queue HEAD is compared, not the whole queue: a playlist that is still
     * downloading only grows at its end. With no head before (an empty or
     * failed queue read), the old current item stands in for it. A change of
     * current item counts only from a real track of the old queue. The same
     * item restarting (its position went back) counts: the same album cast again.
     */
    const fresh = (snapshot, current) => {
      if (!before) return true;
      const head = queueIds(snapshot)[0] ?? null;
      if (before.head !== null) {
        if (head !== null && head !== before.head) return true;
      } else if (head !== null && before.current && !before.current.startsWith('playback-hub:') && head !== before.current) {
        return true;
      }
      if (before.track && current !== before.track) return true;
      return current === before.current && before.position !== null
        && reportedPosition(snapshot) !== null && snapshot.position < before.position;
    };
    const watch = {
      dispatchId,
      end: () => {
        if (ended) return;
        ended = true;
        cancelRefresh?.();
        try { cancelTimer?.(); } catch { /* best effort */ }
        try { unsubscribe?.(); } catch { /* best effort */ }
        if (this.#watches.get(deviceId) === watch) this.#watches.delete(deviceId);
      },
    };
    this.#watches.set(deviceId, watch);

    const step = (name, status, detail = null) => {
      // After `not-sounding` the status is terminal: only a corrective confirm is sent.
      if (failed) return;
      const prev = steps.get(name);
      if (prev && prev.status === status && prev.detail === detail) return;
      steps.set(name, { status, detail });
      emit(name, status, { method: 'playback-hub', ...(detail ? { detail } : {}) });
    };
    const close = (name) => { if (steps.get(name)?.status === 'running') step(name, 'done'); };

    const matchedBy = (snapshot) => {
      const lane = snapshot.lane;
      if (lane?.sinkLive !== true || snapshot.state !== 'playing') return null;
      if (lane.dispatchId && lane.dispatchId !== dispatchId) return null;
      const current = hubPlayableContentId(snapshot.currentItem?.contentId);
      if (!current) return null;
      if (requirePlaybackConfirmation) {
        if (!lane.linked || lane.dispatchId !== dispatchId || lane.dispatchPhase !== 'started'
            || hubPlayableContentId(lane.trackId) !== current) return null;
        if (startItem && current !== startItem) return null;
        return 'dispatch';
      }
      if (startItem) return current === startItem ? 'start-item' : null;
      const first = hubPlayableContentId(snapshot.queue?.items?.[0]?.contentId);
      if (first && current === first) return fresh(snapshot, current) ? 'first-item' : null;
      // The hub names the playlist, not the track, until it knows the track. It
      // names the new playlist from the tap on, so only a speaker idle before counts.
      return containerId && current === containerId && !snapshot.currentItem?.queueItemId && !before ? 'container' : null;
    };

    const evaluate = (payload) => {
      if (ended || !payload || typeof payload !== 'object') return;
      if (payload.deviceId && payload.deviceId !== deviceId) return;
      if (payload.reason === 'unsure' || payload.reason === 'offline' || Number.isFinite(payload.ageMs)) return;
      // A snapshot with no time cannot be shown to come after delivery.
      const at = typeof payload.ts === 'string' ? Date.parse(payload.ts) : NaN;
      if (!Number.isFinite(at) || at < deliveredAt) return;
      const snapshot = payload.snapshot;
      if (!snapshot || typeof snapshot !== 'object') return;
      last = snapshot;
      const lane = snapshot.lane ?? null;
      if (requirePlaybackConfirmation && lane?.dispatchId === dispatchId && lane.dispatchPhase === 'failed') {
        watch.end();
        emit('playback', 'failed', { method: 'playback-hub', error: 'start-failed' });
        return;
      }
      const linked = lane ? lane.linked === true : snapshot.state !== 'idle';
      if (!linked) { step('link', 'running', lane?.detail || null); return; }
      step('link', 'done');
      if (snapshot.state === 'idle') { step('fetch', 'running'); return; }
      close('fetch');
      const by = matchedBy(snapshot);
      if (!by) { step('start', 'running'); return; }
      step('start', 'done');
      watch.end();
      const contentId = snapshot.currentItem.contentId;
      this.#logger.info?.('wake-and-load.hub-speaker.confirmed', {
        deviceId, dispatchId, contentId, matchedBy: by, startItem, ms: this.#clock.now() - deliveredAt,
        ...(failed ? { afterFailure: true } : {}),
      });
      emit('playback', 'confirmed', {
        method: 'playback-hub', operation: 'play-now', contentId, matchedBy: by,
        ...(requirePlaybackConfirmation && { speaker: {
          advancing: lane.dispatchPhase === 'started', paused: snapshot.state === 'paused', outputLive: lane.sinkLive && lane.linked,
        } }),
        ...(failed ? { corrective: true } : {}),
      });
    };

    const ceiling = () => {
      if (ended) return;
      if (!failed) notSounding();
      watch.end();
    };
    const atConfirmTimeout = () => {
      if (ended) return;
      // Still paging the speaker: wait for it, up to the ceiling.
      if (last?.lane?.linked === false) {
        this.#logger.info?.('wake-and-load.hub-speaker.still-linking', { deviceId, dispatchId, detail: last.lane.detail ?? '' });
      } else {
        notSounding();
      }
      cancelTimer = after(LINK_CEILING_MS - CONFIRM_TIMEOUT_MS, ceiling);
    };

    const notSounding = () => {
      if (ended || failed) return;
      failed = true;
      const lane = last?.lane ?? null;
      const current = last?.state && last.state !== 'idle' ? last.currentItem ?? null : null;
      const playing = current?.contentId
        ? { contentId: current.contentId, ...(current.title ? { title: current.title } : {}) } : null;
      const hubStatus = lane ? { code: lane.code ?? null, detail: lane.detail ?? '' } : null;
      const parts = [];
      if (!last) parts.push('the speaker reported nothing after the cast');
      if (hubStatus && hubStatus.code !== 'playing' && (hubStatus.detail || hubStatus.code)) {
        parts.push(`the hub says: ${hubStatus.detail || hubStatus.code}`);
      }
      if (playing) {
        const wanted = startItem ?? containerId;
        const verb = last.state === 'paused' ? 'paused on' : 'playing';
        parts.push(`it is ${verb} ${playing.title ? `"${playing.title}" ` : ''}(${playing.contentId})${wanted ? `, not ${wanted}` : ''}`);
      }
      const detail = parts.join('; ') || 'the speaker never started sounding it';
      const timeoutMs = this.#clock.now() - deliveredAt;
      this.#logger.warn?.('wake-and-load.hub-speaker.not-sounding', {
        deviceId, dispatchId, startItem, containerId, timeoutMs, playing, hubStatus,
        lastState: last?.state ?? null, sinkLive: lane?.sinkLive ?? null,
      });
      emit('playback', 'failed', {
        method: 'playback-hub', error: 'not-sounding', detail, timeoutMs,
        ...(playing ? { playing } : {}), ...(hubStatus ? { hubStatus } : {}),
      });
    };

    unsubscribe = observe((payload) => {
      try { evaluate(payload); } catch (err) {
        this.#logger.warn?.('wake-and-load.hub-speaker.watch-failed', { deviceId, dispatchId, error: err?.message ?? String(err) });
      }
    });
    if (ended) { try { unsubscribe?.(); } catch { /* best effort */ } return; }
    cancelTimer = after(CONFIRM_TIMEOUT_MS, atConfirmTimeout);
    // The normal fleet tick takes three seconds. Share the broadcaster's in-flight read
    // only during a pending phone start, then return to its normal cadence.
    if (requirePlaybackConfirmation && this.#refreshHubStatus) {
      const refresh = () => {
        if (ended || this.#clock.now() - deliveredAt >= CONFIRM_TIMEOUT_MS) return;
        cancelRefresh = after(500, refresh);
        this.#refreshHubStatus();
      };
      cancelRefresh = after(500, refresh);
    }
    this.#logger.info?.('wake-and-load.hub-speaker.watching', {
      deviceId, dispatchId, startItem, containerId, timeoutMs: CONFIRM_TIMEOUT_MS, ceilingMs: LINK_CEILING_MS,
      wasPlaying: before?.current ?? null,
    });
  }
}

export default HubSpeakerLoad;
