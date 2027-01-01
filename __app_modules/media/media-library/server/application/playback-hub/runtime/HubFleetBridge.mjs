/**
 * HubFleetBridge - projects playback-hub lane status into Fleet device-state.
 *
 * Long-running service (sibling of HubStatusBroadcaster). Subscribes to the
 * `playback-hub:status` snapshots the broadcaster publishes at each change and every ~3s and,
 * for each Bluetooth speaker lane, broadcasts a Fleet-compatible
 * SessionSnapshot on `device-state:<deviceId>` so the /media app's Fleet
 * ("Devices") view shows the speakers with live now-playing state.
 *
 * Device id scheme: `speaker-<laneKey>` where laneKey is the hub lane color
 * (e.g. `speaker-red`, `speaker-white`). Matching entries must exist in
 * devices.yml (with `fleet: true`) for the Fleet roster to render them.
 *
 * State mapping (SlotStatus -> SessionSnapshot.state):
 *   - a track is loaded (now_playing set) or the player runs (`playing`):
 *       paused -> 'paused', else 'playing'. `playing` counts even when
 *       now_playing is null: an older hub reports null until mpv has a title.
 *   - otherwise                     -> 'idle'
 *
 * What a remote needs (the phone's ScreenPlayer and the Media app's remote
 * read these; neither reads a capability list, they derive what to offer):
 *   - position             hub playback seconds (`positionSec`), else 0
 *   - currentItem.duration hub track length (`durationSec`); a remote offers
 *                          seeking only when it is known
 *   - currentItem.contentId `plex:<track id>` when known (the hub's queue
 *                          names each file's Plex id), else the playlist ref
 *   - currentItem.thumbnail and each queue item's: the track's art,
 *                          `/api/v1/display/plex/<track id>`, when the
 *                          Plex id is known (a remote shows it as the cover)
 *   - queue.items          the hub's queue (`GET /api/queue/<slot>`), each
 *                          `{queueItemId: 'hub:<slot>:<index>', contentId,
 *                          title}`; currentIndex = the hub's playlist_pos.
 *                          Read at most every 15 s, and again whenever the
 *                          playlist position changes. A non-empty queue is
 *                          what makes a remote offer next/previous/jump.
 *   - config.volume        the hub volume (`volumeKnown: false` when the hub has not read it)
 *   - config.playbackRate  mpv speed for remaining time, even while paused;
 *                          1 when the hub reports none (a speaker plays at 1x).
 *                          Always present, so a remote can work out time left.
 *                          The speed CONTROL is hidden by `config.locked`
 *                          holding `rate`, not by the rate being absent.
 *   - config.locked        every lockable control (shuffle, repeat,
 *                          queueEdit, rate, subtitles, input) except repeat
 *                          and shuffle, each when the hub lists it (`repeat`,
 *                          `live_shuffle`) and the lane supports it (not a
 *                          wind-down lane; lockedControlsFor): a
 *                          speaker answers a locked one with 422.
 *   - lane                 the hub's own status of the lane in every state:
 *                          `{code, detail, linked, sinkLive, dispatchId}`.
 *                          A cast reads it to tell connecting / loading /
 *                          sounding apart (HubSpeakerLoad); `link` stays the
 *                          idle-only words the Media app shows.
 *
  * Publish discipline:
 *   - Publish ONLY when the mapped snapshot materially changes
 *     (reason 'initial' on first sight of a lane, 'change' after): state,
 *     track, duration, volume or queue. A playhead that moves as expected is
 *     not a change (remotes carry it forward); one more than SEEK_JUMP_SEC from
 *     where it should be (a seek) is. Each heartbeat carries a fresh position.
 *   - Re-publish a `heartbeat` for every lane every ~10s (driven by the incoming statuses — no
 *     extra timer) so DeviceLivenessService keeps the device online.
 *   - Idle lanes remain visible as idle while the hub reports them. If the
 *     hub itself goes dark, ticks stop and every lane ages out as offline.
 *
 * Defensive: malformed status payloads / lane entries are skipped (debug
 * log), and the subscription handler never throws.
 */

import {
  createEmptyQueueSnapshot,
  LOCKABLE_CONTROLS,
  positionFields,
  volumeFields,
} from '../../../../../../../shared/contracts/media/shapes.mjs';
import { isRepeatMode } from '../../../../../../../shared/contracts/media/commands.mjs';
import { HUB_SPEAKER_ID_PREFIX } from '../../../../../../../shared/contracts/media/hubSpeaker.mjs';
import { presentedMedia } from '../../../../../../../shared/contracts/media/itemMedia.mjs';

export const SPEAKER_DEVICE_ID_PREFIX = HUB_SPEAKER_ID_PREFIX;

/**
 * Every control a speaker can refuse (422 UNSUPPORTED). What a lane publishes
 * as `config.locked` is lockedControlsFor(): all of these, less repeat and shuffle where the hub can.
 */
export const SPEAKER_LOCKED_CONTROLS = Object.freeze([...LOCKABLE_CONTROLS]);

/**
 * The controls to lock given what the hub supports: everything, except repeat
 * when the hub can loop and shuffle when it can reorder what plays. Pure.
 * @param {{ repeat?: boolean, shuffle?: boolean }} [features]
 * @returns {string[]}
 */
export function lockedControlsFor(features) {
  return LOCKABLE_CONTROLS.filter((control) => !(['repeat', 'shuffle'].includes(control) && features?.[control] === true));
}

/** A position this far (seconds) from where playback should have reached is a seek: publish it. */
export const SEEK_JUMP_SEC = 5;

const DEFAULT_HEARTBEAT_MS = 10000;

/** @returns {boolean} */
function isPlainObjectLike(v) {
  return v !== null && typeof v === 'object';
}

const isFiniteAtLeast = (v, min) => typeof v === 'number' && Number.isFinite(v) && v >= min;
const nonEmpty = (v) => typeof v === 'string' && v.length > 0;

/**
 * A title, or null for none. While a queue downloads, the hub adds its tracks to the player by file alone, and
 * the player then calls one by its cache file ("675549.mp3"): that is no title.
 */
const titled = (v) => (nonEmpty(v) && !/^\d+\.[a-z0-9]{2,4}$/i.test(v) ? v : null);

/** How long a catalog read that failed waits before it is asked again. */
const CATALOG_RETRY_MS = 60000;
/** The most track titles kept; past it they are read again as queues are. */
const TITLES_KEPT = 5000;
/** The most tracks whose credits and words are kept. */
const TRACKS_KEPT = 500;
/** The queue's tracks read before they play, counted from the one on: a skip then shows its whole line at once. */
const READ_AHEAD = [1, 2, -1];

/** The queue item id a hub entry is published under; HubSessionControl parses it back. */
export function hubQueueItemId(slot, index) {
  return `hub:${slot}:${index}`;
}

/**
 * Map one hub lane (SlotStatus VO or its JSON shape) to a SessionSnapshot.
 * Returns null when the lane entry is malformed.
 *
 * @param {object} lane
 * @param {string} nowIso
 * @param {{ items: Array<{index:number, plexId:string|null, title:string|null}> }|null} [hubQueue]
 *   the slot's queue as last read from the hub, or null
 * @returns {{ deviceId: string, snapshot: object } | null}
 */
/** A Plex track's art, as the content catalog serves it (a redirect to the image). */
const plexArt = (trackId) => `/api/v1/display/plex/${encodeURIComponent(trackId)}`;

export function mapLaneToSnapshot(lane, nowIso, hubQueue = null, hubFeatures = null) {
  if (!isPlainObjectLike(lane)) return null;
  const color = lane.color;
  if (typeof color !== 'string' || color.length === 0) return null;

  const deviceId = `${SPEAKER_DEVICE_ID_PREFIX}${color}`;

  const np = isPlainObjectLike(lane.now_playing) ? lane.now_playing : null;
  const active = np !== null || lane.playing === true;
  const paused = lane.paused === true;
  const state = active ? (paused ? 'paused' : 'playing') : 'idle';

  // The hub's queue, while something plays. Each entry keeps its index in the
  // hub's playlist, so a jump names exactly the entry a remote picked.
  const slot = Number.isInteger(lane.position) && lane.position > 0 ? lane.position : null;
  const entries = active && slot !== null && Array.isArray(hubQueue?.items) ? hubQueue.items : [];
  const items = entries.map((entry) => {
    const item = {
      queueItemId: hubQueueItemId(slot, entry.index),
      contentId: nonEmpty(entry.plexId) ? `plex:${entry.plexId}` : `playback-hub:${color}:${entry.index}`,
      format: 'audio',
    };
    if (titled(entry.title)) item.title = entry.title;
    if (nonEmpty(entry.plexId)) item.thumbnail = plexArt(entry.plexId);
    return item;
  });
  const pos = lane.playlist_pos;
  let currentIndex = -1;
  if (Number.isInteger(pos)) currentIndex = items.findIndex((_, i) => entries[i].index === pos);
  if (currentIndex < 0 && Number.isInteger(hubQueue?.current)) {
    currentIndex = items.findIndex((_, i) => entries[i].index === hubQueue.current);
  }
  const queueSnapshot = items.length > 0
    ? { items, currentIndex, upNextCount: 0 }
    : createEmptyQueueSnapshot();
  const currentEntry = currentIndex >= 0 ? entries[currentIndex] : null;

  let currentItem = null;
  if (active) {
    const trackId = nonEmpty(lane.trackId) ? lane.trackId
      : (currentEntry && nonEmpty(currentEntry.plexId) ? currentEntry.plexId : null);
    // Stable content ref: the track when known, else the playlist
    // ("<source>:<id>", e.g. "plex:675465"), else a lane-scoped ref.
    const queue = np && isPlainObjectLike(np.queue) ? np.queue : null;
    const contentId = trackId ? `plex:${trackId}`
      : (queue && nonEmpty(queue.source) && nonEmpty(queue.id))
        ? `${queue.source}:${queue.id}`
        : `playback-hub:${color}`;
    currentItem = { contentId, format: 'audio' };
    if (trackId) currentItem.thumbnail = plexArt(trackId);
    const title = [lane.title, np?.title, currentEntry?.title].find(titled);
    if (title) currentItem.title = title;
    if (np && nonEmpty(np.artist)) currentItem.artist = np.artist;
    const duration = isFiniteAtLeast(lane.durationSec, 0) && lane.durationSec > 0 ? lane.durationSec
      : (np && isFiniteAtLeast(np.duration, 0) ? np.duration : null);
    if (duration !== null) currentItem.duration = duration;
    if (currentIndex >= 0) currentItem.queueItemId = items[currentIndex].queueItemId;
  }

  // Playback seconds: the hub's `position` arrives as `positionSec` (the
  // SlotStatus `position` is the slot number). `time_pos` is the old name.
  const position = !active ? 0
    : isFiniteAtLeast(lane.positionSec, 0) ? lane.positionSec
      : isFiniteAtLeast(lane.time_pos, 0) ? lane.time_pos : null;

  const rawVolume = lane.volume;
  const volume = (typeof rawVolume === 'number' && Number.isFinite(rawVolume))
    ? Math.min(100, Math.max(0, Math.round(rawVolume)))
    : null;

  // While a speaker is not playing, the hub's own words for its link ("reconnecting
  // — 2 tries failed, next in 8 s"), so a cast waiting on it can show its progress.
  const link = state === 'idle' && nonEmpty(lane.status_code)
    ? { code: lane.status_code, detail: nonEmpty(lane.status_detail) ? lane.status_detail : '', willReconnect: lane.willReconnect === true }
    : null;

  // The hub's own status of the lane, in every state, so a cast can tell a speaker
  // that is still connecting or loading from one that is sounding. `sinkLive`: the
  // hub says `playing` (linked, its player running, not paused); an older hub with no
  // status words is live when linked and playing. A running player on an unlinked
  // speaker plays to no one. `dispatchId`: the cast the hub says it is playing, when it says.
  const code = nonEmpty(lane.status_code) ? lane.status_code : null;
  const linked = lane.bt_connected === true;
  const laneStatus = {
    code,
    detail: nonEmpty(lane.status_detail) ? lane.status_detail : '',
    linked,
    sinkLive: code !== null ? code === 'playing' : linked && state === 'playing',
    dispatchId: nonEmpty(lane.dispatchId) ? lane.dispatchId : null,
    // The queue snapshot can lag a replacement. Only a live track id can identify the selected item.
    ...(lane.dispatchPhase && { dispatchPhase: lane.dispatchPhase, trackId: lane.trackId ?? null }),
  };

  return {
    deviceId,
    snapshot: {
      sessionId: `playback-hub-${color}`,
      state,
      ...(link ? { link } : {}),
      lane: laneStatus,
      currentItem,
      ...positionFields(position),
      queue: queueSnapshot,
      config: {
        // The lane's own mode (the hub's default is 'all'); published even while repeat is locked.
        // Repeat unlocks only when the hub supports it and this lane does not refuse it (a profile lane).
        shuffle: lane.shuffled === true, shader: null, ...volumeFields(volume),
        repeat: isRepeatMode(lane.repeat) ? lane.repeat : 'all',
        locked: lockedControlsFor(lane.repeatSupported === false ? {} : hubFeatures ?? {}),
        // A speaker always plays at 1x unless the hub says otherwise; a remote that reads no rate shows
        // "speed unconfirmed" and drops the time left. The locked `rate` is what stops it offering speed.
        playbackRate: Number.isFinite(lane.playbackRate) && lane.playbackRate > 0 ? lane.playbackRate : 1,
      },
      meta: { ownerId: deviceId, updatedAt: nowIso },
    },
  };
}

/** How long a read of a slot's queue stands while its playlist position holds. */
export const QUEUE_REFRESH_MS = 15000;

/** A track whose words could not be read is asked about again after this long, at most this many times in all. */
export const WORDS_RETRY_MS = 30000;
export const WORDS_MAX_TRIES = 5;

export class HubFleetBridge {
  /** @type {{ observeHubStatus: Function, publishDeviceState: Function }} */ #realtimeGateway;
  /** @type {object} */ #logger;
  /** @type {number} */ #heartbeatMs;
  /** @type {{ now: () => number }} */ #clock;

  /** @type {Function|null} */ #unsubscribe = null;
  #started = false;
  /** @type {{ getQueue: (slot:number) => Promise<object> }|null} */ #queueSource = null;
  /** @type {(() => string[])|null} */ #featuresSource = null;
  /** @type {number} */ #queueRefreshMs;

  /**
   * Per-lane queue read: what the hub last listed, when, at which playlist
   * position, and the lane it was read for (to re-publish when it lands).
   * @type {Map<string, { items: object[], current: number|null, read: boolean, readAt: number, playlistPos: *, inFlight: boolean, lane: object|null }>}
   */
  #queues = new Map();

  /**
   * Per-lane publish bookkeeping.
   * @type {Map<string, { fingerprint: string, state: string, position: number, rate: number, lastPublishedAt: number }>}
   */
  #lanes = new Map();
  #publishLane;
  #publishers = new Map();
  #readCredits;
  /** @type {Map<string, { credits: object, words: object|null }>} what is known of a track by its id */
  #tracks = new Map();
  /** @type {Set<string>} */ #readingAhead = new Set();
  #readWords;
  #credits = new Map();
  #readTitles = null;
  /** Track id -> its catalog title. */
  #titles = new Map();

  /**
   * Optional catalog lookup for hub cache files stripped of their audio tags, and another for what home says
   * the track is (itemMedia.mjs). The credits are published as soon as they are read; the words follow.
   * {@code readTitles} takes track ids and answers a Map of id to title, for the queue's untitled entries.
   */
  attachTrackCredits(readCredits, readWords = null, readTitles = null) {
    this.#readCredits = readCredits;
    this.#tracks.clear();
    this.#readTitles = readTitles;
    this.#titles.clear();
    this.#readWords = readWords;
    this.#credits.clear();
  }

  /**
   * @param {{
   *   realtimeGateway: { observeHubStatus: Function, publishDeviceState: Function },
   *   logger?: object,
   *   heartbeatMs?: number,
   *   clock?: { now: () => number }
   * }} deps
   */
  constructor({ realtimeGateway, publishLane, logger, heartbeatMs = DEFAULT_HEARTBEAT_MS, clock, queueSource = null, featuresSource = null, queueRefreshMs = QUEUE_REFRESH_MS } = {}) {
    if (!realtimeGateway?.observeHubStatus || !realtimeGateway?.publishDeviceState) {
      throw new Error('HubFleetBridge: realtimeGateway required');
    }
    this.#publishLane = publishLane;
    this.#realtimeGateway = realtimeGateway;
    this.#logger = logger || console;
    this.#heartbeatMs = heartbeatMs;
    this.#clock = clock || Date;
    this.#queueRefreshMs = queueRefreshMs;
    this.attachQueueSource(queueSource);
    this.attachFeaturesSource(featuresSource);
  }

  /**
   * What the hub says it supports: a function returning the hub's feature
   * names (`string[]`, e.g. the hub gateway's `features`). Attached afterwards
   * like the queue source; without one, or when it throws, repeat and shuffle stay locked.
   * @param {(() => string[])|null} source
   */
  attachFeaturesSource(source) {
    this.#featuresSource = typeof source === 'function' ? source : null;
  }

  #hubFeatures() {
    try {
      const list = this.#featuresSource?.();
      const has = (name) => Array.isArray(list) && list.includes(name);
      return { repeat: has('repeat'), shuffle: has('live_shuffle') };
    } catch {
      return { repeat: false, shuffle: false };
    }
  }

  /**
   * Where the speakers' queues are read (the hub gateway's `getQueue`). The
   * bridge starts before the playback-hub container exists, so it is attached
   * afterwards; without one, speakers publish an empty queue.
   * @param {{ getQueue: Function }|null} source
   */
  attachQueueSource(source) {
    this.#queueSource = source && typeof source.getQueue === 'function' ? source : null;
  }

  /**
   * Subscribe to hub status snapshots. Idempotent.
   */
  start() {
    if (this.#started) return;
    this.#started = true;
    this.#unsubscribe = this.#realtimeGateway.observeHubStatus((status) => this.#handleStatus(status));
    this.#logger.info?.('playback-hub.fleet-bridge.start', {
      heartbeatMs: this.#heartbeatMs,
    });
  }

  /**
   * Unsubscribe and reset per-lane bookkeeping. Idempotent.
   */
  stop() {
    if (!this.#started) return;
    this.#started = false;
    if (typeof this.#unsubscribe === 'function') {
      try { this.#unsubscribe(); } catch { /* ignore */ }
      this.#unsubscribe = null;
    }
    for (const publisher of this.#publishers.values()) publisher.dispose();
    this.#publishers.clear();
    this.#lanes.clear();
    this.#credits.clear();
    this.#readingAhead.clear();
    this.#queues.clear();
    this.#logger.info?.('playback-hub.fleet-bridge.stop');
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  /**
   * Handle one `playback-hub:status` publish. Never throws.
   * @param {object} status - `{ devices, fetchedAt }`
   * @private
   */
  #handleStatus(status) {
    try {
      const devices = status?.devices;
      if (!Array.isArray(devices)) {
        this.#logger.debug?.('playback-hub.fleet-bridge.skip_malformed', {
          reason: 'devices not an array',
        });
        return;
      }
      const nowMs = this.#clock.now();
      const nowIso = new Date(nowMs).toISOString();
      this.#forgetMissing(devices);
      for (const lane of devices) {
        this.#handleLane(lane, nowMs, nowIso);
      }
    } catch (err) {
      this.#logger.warn?.('playback-hub.fleet-bridge.handle_error', {
        error: err?.message,
      });
    }
  }

  /**
   * Ends what is published of speakers the hub no longer lists, and drops what is being read of them, so a late
   * answer does not publish one again. A status with a lane it cannot name does not say who left: it ends
   * nothing. An empty one ends every speaker's activity but keeps the credits already read, detached from
   * their lanes, so a hub that comes back does not look every track up again.
   * @private
   */
  #forgetMissing(devices) {
    const colors = new Set(devices.map((lane) => lane?.color));
    if ([...colors].some((color) => !nonEmpty(color))) return;
    const gone = (deviceId) => !colors.has(deviceId.slice(SPEAKER_DEVICE_ID_PREFIX.length));
    for (const deviceId of this.#lanes.keys()) {
      if (!gone(deviceId)) continue;
      this.#publishers.get(deviceId)?.dispose();
      this.#publishers.delete(deviceId);
      this.#lanes.delete(deviceId);
    }
    for (const color of this.#queues.keys()) if (!colors.has(color)) this.#queues.delete(color);
    for (const [deviceId, entry] of this.#credits) {
      if (!gone(deviceId)) continue;
      if (colors.size === 0) entry.lane = null;
      else this.#credits.delete(deviceId);
    }
  }

  /**
   * @param {object} lane
   * @param {number} nowMs
   * @param {string} nowIso
   * @private
   */
  #handleLane(lane, nowMs, nowIso) {
    // Async enrichments carry the original lane timestamp. A lookup that
    // outlives the observation cannot bring a silent hub back online.
    if (this.#clock.now() - nowMs >= 15000) return;
    let mapped = null;
    try {
      mapped = mapLaneToSnapshot(lane, nowIso, this.#queueFor(lane, nowMs), this.#hubFeatures());
    } catch (err) {
      this.#logger.debug?.('playback-hub.fleet-bridge.lane_map_error', {
        error: err?.message,
      });
      return;
    }
    if (!mapped) {
      this.#logger.debug?.('playback-hub.fleet-bridge.skip_lane', {
        reason: 'malformed lane entry',
      });
      return;
    }

    const { deviceId, snapshot } = mapped;
    this.#applyTitles(snapshot);
    this.#applyCredits(deviceId, snapshot, lane, nowMs);
    if (this.#publishLane) {
      try { this.#observeLane(deviceId, lane, snapshot, nowMs); }
      catch (error) { this.#logger.warn?.('playback-hub.activity.failed', { deviceId, error:error.message }); }
    }
    // Fingerprint everything except meta.updatedAt and position. Both remotes
    // carry the position forward while playing, so a moving playhead is not a
    // change: it rides the heartbeat. A seek (the position far from where
    // playback should have reached) is.
    const fingerprint = JSON.stringify({
      state: snapshot.state,
      currentItem: snapshot.currentItem,
      queue: snapshot.queue,
      config: snapshot.config,
      // A new try is a change; the countdown inside the words ticks every poll and is not.
      link: snapshot.link ? { code: snapshot.link.code, detail: snapshot.link.detail.replace(/next in \d+ s/, ''), willReconnect: snapshot.link.willReconnect } : null,
      lane: { ...snapshot.lane, detail: snapshot.lane.detail.replace(/next in \d+ s/, '') },
    });

    const prev = this.#lanes.get(deviceId);
    let reason = null;
    if (!prev) {
      reason = 'initial';
    } else if (prev.fingerprint !== fingerprint) {
      reason = 'change';
    } else if (snapshot.positionKnown !== false && !prev.positionKnown) {
      reason = 'change';
    } else if (snapshot.positionKnown !== false && snapshot.position !== prev.position
      && Math.abs(snapshot.position - this.#expectedPosition(prev, nowMs)) > SEEK_JUMP_SEC) {
      // Moved, and not where playback would have taken it: a seek. (A
      // playhead that stands still — an older hub that reports no seconds, a
      // Bluetooth wait — is left to the heartbeat.)
      reason = 'change';
    } else if (nowMs - prev.lastPublishedAt >= this.#heartbeatMs) {
      // Idle lanes heartbeat too: the hub is always-on ambient hardware and
      // must always report — "Not reporting"/offline in the fleet is reserved
      // for gear that is truly dark. (The hub's own status feed going silent
      // still ages lanes out via DeviceLivenessService, which is correct.)
      reason = 'heartbeat';
    }

    if (!reason) return;

    this.#lanes.set(deviceId, {
      fingerprint,
      state: snapshot.state,
      position: snapshot.position,
      positionKnown: snapshot.positionKnown !== false,
      rate: snapshot.config.playbackRate ?? 1,
      lastPublishedAt: nowMs,
    });

    this.#safePublish({ deviceId, ...this.#asOfNow(snapshot, nowMs, nowIso), reason });
  }

  /**
   * The snapshot as it is sent. What is read of a track lands up to a second or more after its lane was, and a
   * remote takes a position as where the player is at that moment: sent as it was read, it would pull the bar back.
   */
  #asOfNow(snapshot, readAt, readIso) {
    const now = this.#clock.now();
    if (now <= readAt || snapshot.state !== 'playing' || snapshot.positionKnown === false) return { snapshot, ts: readIso };
    const reached = snapshot.position + ((now - readAt) / 1000) * (snapshot.config.playbackRate ?? 1);
    const duration = snapshot.currentItem?.duration;
    const ts = new Date(now).toISOString();
    return { ts, snapshot: { ...snapshot, position: duration > 0 ? Math.min(reached, duration) : reached, meta: { ...snapshot.meta, updatedAt: ts } } };
  }

  #observeLane(deviceId, lane, snapshot, observedAt) {
    let publisher = this.#publishers.get(deviceId);
    if (!publisher) {
      publisher = this.#publishLane(deviceId);
      this.#publishers.set(deviceId, publisher);
    }
    const linked = typeof lane.bt_connected === 'boolean';
    const status = {
      hub: { reachable:true },
      ...(linked && { speaker:{ reachable:lane.bt_connected } }),
      ...(lane.browserId && { browserId:lane.browserId }),
      audio: {
        route: deviceId,
        ...(Number.isFinite(lane.volume) && { volume:snapshot.config.volume }),
        ...(typeof lane.muted === 'boolean' && { muted:lane.muted }),
        ...(Array.isArray(lane.channels) && { channels:lane.channels }),
      },
    };
    const contexts = [{schema:'outputs',version:1,payload:{
      kind:'audio',deviceId,...(linked && {available:lane.bt_connected}),
    }}];
    if ((lane.moveId || lane.dispatchId) && (!lane.dispatchPhase || lane.dispatchPhase === 'started')) {
      contexts.push({schema:'origin',version:1,payload:{
        kind:lane.moveId ? 'inherited' : 'remote',
        ...(lane.moveId && {moveId:lane.moveId}),
        ...(lane.dispatchId && {dispatchId:lane.dispatchId}),
      }});
    }
    publisher.replace(snapshot.currentItem ? [{
      schema:'media.playback',version:1,id:snapshot.sessionId,primary:false,
      label:snapshot.currentItem.title || lane.label || deviceId, payload:snapshot,contexts,
    }] : [], status, observedAt);
  }

  /** Names the tracks the hub sent without a title, from what the catalog has said. */
  #applyTitles({ currentItem, queue }) {
    for (const item of [currentItem, ...queue.items]) {
      if (!item || item.title) continue;
      const title = this.#titles.get(item.contentId.replace(/^plex:/, ''));
      if (title) item.title = title;
    }
  }

  /** Reads the titles a queue lacks, once each, and publishes its lane again when they land. Never throws. */
  #readTitlesFor(key, entry) {
    if (!this.#readTitles || entry.titlesInFlight || this.#clock.now() < (entry.titlesAt ?? 0)) return;
    const ids = [...new Set(entry.items.filter((i) => nonEmpty(i?.plexId) && !titled(i.title) && !this.#titles.has(i.plexId))
      .map((i) => i.plexId))];
    if (!ids.length) return;
    const read = this.#readTitles;
    entry.titlesInFlight = true;
    Promise.resolve().then(() => read(ids)).then((found) => {
      if (this.#readTitles !== read) return;
      if (this.#titles.size > TITLES_KEPT) this.#titles.clear();
      for (const [id, title] of found) if (titled(title)) this.#titles.set(id, title);
      // One the catalog does not name is asked about again later, not at every queue read.
      if (ids.some((id) => !this.#titles.has(id))) entry.titlesAt = this.#clock.now() + CATALOG_RETRY_MS;
      if (this.#started && this.#queues.get(key) === entry) this.#republish({ lane: entry.lane, at: entry.laneAt });
    }).catch((err) => {
      entry.titlesAt = this.#clock.now() + CATALOG_RETRY_MS;
      this.#logger.debug?.('playback-hub.fleet-bridge.titles_error', { color: key, count: ids.length, error: err?.message });
    }).finally(() => { entry.titlesInFlight = false; });
  }

  // One lookup per current track. A slow catalog must not hold up transport
  // updates or attach a previous track’s credits after a skip.
  #applyCredits(deviceId, snapshot, lane, nowMs) {
    if (!this.#readCredits) return;
    const { currentItem: item, queue } = snapshot;
    // A playlist id can stand in for the content id until the track is known.
    const track = lane.trackId || queue.items[queue.currentIndex]?.contentId?.match(/^plex:(\d+)$/)?.[1];
    const id = item && track && /^\d+$/.test(track) ? track : null;
    if (!id) {
      this.#credits.delete(deviceId);
      return;
    }
    let entry = this.#credits.get(deviceId);
    if (entry?.id !== id || nowMs >= entry.retryAt) {
      const known = this.#tracks.get(id);
      entry = { id, retryAt: Infinity, credits: known?.credits, words: known?.words ?? null, wordsAt: 0, wordsTries: 0 };
      this.#credits.set(deviceId, entry);
      const read = this.#readCredits;
      if (!known) Promise.resolve().then(() => read(id)).then(credits => {
        if (this.#credits.get(deviceId) !== entry) return;
        if (!credits) {
          entry.retryAt = this.#clock.now() + CATALOG_RETRY_MS;
          return;
        }
        entry.credits = credits;
        this.#keepTrack(id, credits, null);
        this.#republish(entry);
      }).catch(() => { entry.retryAt = this.#clock.now() + CATALOG_RETRY_MS; });
    }
    entry.lane = lane;
    entry.at = nowMs;
    for (const field of ['artist', 'album']) {
      if (nonEmpty(entry.credits?.[field])) item[field] = entry.credits[field];
    }
    if (!item.title && nonEmpty(entry.credits?.title)) item.title = entry.credits.title;
    // What home says the track is, so a remote names it as the phone's own player does.
    Object.assign(item, entry.words);
    this.#readWordsWhenDue(deviceId, entry, nowMs);
    // After the track that is on, and only while the catalog answers.
    if (entry.credits && (entry.words || !this.#readWords)) this.#readAhead(queue);
  }

  #keepTrack(id, credits, words) {
    if (this.#tracks.size >= TRACKS_KEPT && !this.#tracks.has(id)) this.#tracks.delete(this.#tracks.keys().next().value);
    this.#tracks.set(id, { credits, words });
  }

  /** Reads the credits and words of the tracks a skip would reach, once each. One that fails is read when it plays. */
  #readAhead(queue) {
    if (queue.currentIndex < 0) return;
    const [read, readWords] = [this.#readCredits, this.#readWords];
    for (const step of READ_AHEAD) {
      const id = queue.items[queue.currentIndex + step]?.contentId?.match(/^plex:(\d+)$/)?.[1];
      if (!id || this.#tracks.has(id) || this.#readingAhead.has(id)) continue;
      this.#readingAhead.add(id);
      Promise.resolve().then(async () => {
        const credits = await read(id);
        if (!credits) return;
        const words = readWords ? presentedMedia(await readWords(id)) : null;
        if (this.#readCredits !== read || this.#tracks.has(id)) return;
        this.#keepTrack(id, credits, words?.terms ? words : null);
        this.#readingAhead.delete(id); // a failed one stays listed, so it is not asked about at every poll
      }).catch((error) => {
        this.#logger.debug?.('playback-hub.fleet-bridge.read_ahead_error', { trackId: id, error: error?.message });
      });
    }
  }

  /**
   * Starts a read of the track's words when one is due: its credits stand, it has no words yet, and it has not
   * been asked about too often. Never throws and is never waited for.
   */
  #readWordsWhenDue(deviceId, entry, nowMs) {
    if (!this.#readWords || !entry.credits || entry.words) return;
    if (entry.wordsTries >= WORDS_MAX_TRIES || nowMs < entry.wordsAt) return;
    entry.wordsTries += 1;
    entry.wordsAt = Infinity;
    const read = this.#readWords;
    Promise.resolve().then(() => read(entry.id)).then(answer => {
      if (this.#credits.get(deviceId) !== entry) return;
      const words = presentedMedia(answer);
      if (!words.terms) {
        entry.wordsAt = this.#clock.now() + WORDS_RETRY_MS;
        return;
      }
      entry.words = words;
      this.#keepTrack(entry.id, entry.credits, words);
      this.#republish(entry);
    }).catch((err) => {
      entry.wordsAt = this.#clock.now() + WORDS_RETRY_MS;
      this.#logger.debug?.('playback-hub.fleet-bridge.words_error', { deviceId, trackId: entry.id, error: err?.message });
    });
  }

  /** The entry's lane again, as last polled, with what has been read of its track since. */
  #republish(entry) {
    if (!entry.lane) return; // its speaker left the hub
    this.#handleLane(entry.lane, entry.at, new Date(entry.at).toISOString());
  }

  /** Where the last published position should have reached by now. @private */
  #expectedPosition(prev, nowMs) {
    const elapsed = prev.state === 'playing' ? Math.max(0, nowMs - prev.lastPublishedAt) / 1000 : 0;
    return prev.position + elapsed * prev.rate;
  }

  /**
   * The lane's queue as last read, starting a read when one is due: none yet,
   * older than the refresh window, or the playlist position moved. Idle lanes
   * drop theirs. Never throws; the read lands later and re-publishes the lane.
   * @private
   */
  #queueFor(lane, nowMs) {
    if (!isPlainObjectLike(lane) || typeof lane.color !== 'string') return null;
    const key = lane.color;
    const active = isPlainObjectLike(lane.now_playing) || lane.playing === true;
    const slot = Number.isInteger(lane.position) && lane.position > 0 ? lane.position : null;
    if (!active || slot === null || !this.#queueSource) {
      this.#queues.delete(key);
      return null;
    }
    let entry = this.#queues.get(key);
    if (!entry) {
      entry = { items: [], current: null, read: false, readAt: 0, playlistPos: undefined, inFlight: false, lane: null, laneAt: 0 };
      this.#queues.set(key, entry);
    }
    entry.lane = lane;
    entry.laneAt = nowMs;
    const due = !entry.read
      || nowMs - entry.readAt >= this.#queueRefreshMs
      || entry.playlistPos !== lane.playlist_pos;
    if (due && !entry.inFlight) this.#readQueue(key, slot, entry, lane.playlist_pos);
    return entry.read ? entry : null;
  }

  /** @private */
  #readQueue(key, slot, entry, playlistPos) {
    entry.inFlight = true;
    let reading;
    try {
      reading = Promise.resolve(this.#queueSource.getQueue(slot));
    } catch (err) {
      reading = Promise.reject(err);
    }
    reading.then((answer) => {
      if (answer?.ok === true) {
        entry.items = Array.isArray(answer.items) ? answer.items : [];
        entry.current = Number.isInteger(answer.current) ? answer.current : null;
      } else {
        entry.items = [];
        entry.current = null;
      }
    }, (err) => {
      entry.items = [];
      entry.current = null;
      this.#logger.debug?.('playback-hub.fleet-bridge.queue_unreadable', { color: key, error: err?.message });
    }).finally(() => {
      entry.inFlight = false;
      entry.read = true;
      entry.readAt = this.#clock.now();
      entry.playlistPos = playlistPos;
      this.#readTitlesFor(key, entry);
      // Publish the lane again with what was read, if it is still current —
      // at the time that lane was read, so its position is not stamped as
      // newer than it is.
      if (this.#started && this.#queues.get(key) === entry && entry.lane) {
        this.#handleLane(entry.lane, entry.laneAt, new Date(entry.laneAt).toISOString());
      }
    });
  }

  /**
   * Broadcast defensively — bridge must never take down the status loop.
   * The injected gateway preserves the existing internal/external publication
   * behavior while this workflow remains transport-agnostic.
   * @private
   */
  #safePublish(publication) {
    try {
      this.#realtimeGateway.publishDeviceState(publication);
      this.#logger.debug?.('playback-hub.fleet-bridge.publish', {
        deviceId: publication.deviceId,
        reason: publication.reason,
        state: publication.snapshot?.state,
      });
    } catch (err) {
      this.#logger.error?.('playback-hub.fleet-bridge.broadcast_error', {
        deviceId: publication.deviceId,
        error: err?.message,
      });
    }
  }
}

export default HubFleetBridge;
