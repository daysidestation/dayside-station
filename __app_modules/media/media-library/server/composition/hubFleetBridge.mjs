/**
 * HubFleetBridge factory — wires the playback-hub → Fleet projection into the
 * event bus and holds the app-scoped singleton.
 *
 * Mirrors the deviceLiveness.mjs module pattern: create-once factory with a
 * warn-and-return on double creation, plus getter/stopper for tests and
 * shutdown.
 *
 * Wiring (app.mjs): call right after `createDeviceLivenessService` so the
 * liveness service is already observing `device-state:*` when the bridge
 * starts publishing speaker lanes:
 *
 *   const { hubFleetBridge } = createHubFleetBridge({
 *     eventBus,
 *     logger: rootLogger.child({ module: 'hub-fleet-bridge' })
 *   });
 *
 * @module 5_composition/modules/hubFleetBridge
 */

import { ActivityPublisher } from '#backend/src/3_applications/devices/services/ActivityPublisher.mjs';
import { HubFleetBridge } from "../application/playback-hub/runtime/HubFleetBridge.mjs";
import { EventBusHubFleetRealtimeAdapter } from "../adapters/playback-hub/EventBusHubFleetRealtimeAdapter.mjs";
import { presentedMedia } from "../../../../../shared/contracts/media/itemMedia.mjs";

/** @type {HubFleetBridge | null} */
let instance = null;

/** Transcoded hub files can have no title, artist or album tags. Use the original track. */
export function hubTrackCredits(plex) {
  return async id => {
    const response = await plex.getMetadata(id);
    const track = response?.MediaContainer?.Metadata?.[0];
    if (track?.type !== 'track') return null;
    return { title: track.title, artist: track.originalTitle || track.grandparentTitle, album: track.parentTitle };
  };
}

/** The most tracks asked about in one read. */
const TITLES_PER_READ = 100;

/** The catalog's titles for a queue's tracks, as a Map of id to title. */
export function hubTrackTitles(plex) {
  return async ids => {
    const titles = new Map();
    const asked = ids.filter(id => /^\d+$/.test(id));
    for (let i = 0; i < asked.length; i += TITLES_PER_READ) {
      const response = await plex.getMetadata(asked.slice(i, i + TITLES_PER_READ).join(','));
      for (const track of response?.MediaContainer?.Metadata ?? []) {
        if (track?.title) titles.set(String(track.ratingKey), track.title);
      }
    }
    return titles;
  };
}

/** How long a speaker's words may take to read: as Plex's other optional reads (PlexAdapter). */
const WORDS_DEADLINE_MS = 800;
/** After that, how long the read has to answer with the track alone: it gives up only the album's count. */
const WORDS_GRACE_MS = 200;

/**
 * What home says a speaker's track is (terms, relations, art: shared/contracts/media/itemMedia.mjs), read apart
 * from its credits, which never wait for it. Null when the track could not be read in time; the bridge asks again.
 */
export function hubTrackWords(plex, describer, { timeoutMs = WORDS_DEADLINE_MS } = {}) {
  return async id => {
    const signal = AbortSignal.timeout(timeoutMs);
    const late = new Promise(resolve => {
      signal.addEventListener('abort', () => setTimeout(() => resolve(null), WORDS_GRACE_MS), { once: true });
    });
    const item = await Promise.race([plex.getItem(`plex:${id}`, { signal }), late]);
    return item ? presentedMedia(describer.describe(item)) : null;
  };
}

/**
 * Create and start the HubFleetBridge singleton.
 *
 * @param {Object} config
 * @param {Object} config.eventBus - WebSocketEventBus instance
 * @param {Object} [config.logger]
 * @param {number} [config.heartbeatMs=10000]
 * @param {Object} [config.clock] - { now(): number } (defaults to Date)
 * @returns {{ hubFleetBridge: HubFleetBridge }}
 */
export function createHubFleetBridge(config) {
  const { eventBus, logger = console, heartbeatMs, clock } = config || {};

  if (!eventBus) {
    throw new Error('createHubFleetBridge requires eventBus');
  }

  if (instance) {
    logger.warn?.('hub-fleet-bridge.already_created');
    return { hubFleetBridge: instance };
  }

  const hubFleetBridge = new HubFleetBridge({
    publishLane: config.activityService && (deviceId => ActivityPublisher(config.activityService,
      { deviceId, slot: 'hub', clock })),
    realtimeGateway: new EventBusHubFleetRealtimeAdapter({ eventBus }),
    logger,
    heartbeatMs,
    clock,
  });

  hubFleetBridge.start();

  instance = hubFleetBridge;
  return { hubFleetBridge };
}

/**
 * Get the HubFleetBridge singleton (null if not yet created).
 * @returns {HubFleetBridge | null}
 */
export function getHubFleetBridge() {
  return instance;
}

/**
 * Stop and tear down the HubFleetBridge. Safe to call during shutdown or
 * test cleanup.
 */
export function stopHubFleetBridge() {
  if (instance) {
    try {
      instance.stop();
    } catch {
      // swallow — shutdown is best-effort
    }
    instance = null;
  }
}
