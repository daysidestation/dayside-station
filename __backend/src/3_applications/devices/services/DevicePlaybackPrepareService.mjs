/**
 * DevicePlaybackPrepareService — warm what can be warmed while a person is
 * still LOOKING at an item (Media app info view), so PLAY starts faster.
 *
 * Pure server-side work, and deliberately less than WakeAndLoad's `prewarm`
 * step: TranscodePrewarmService resolves the queue and asks Plex for the
 * playback decision, with `startTranscoder: false`, so it never fetches the
 * stream manifest. That matters: every playback URL carries its own Plex
 * session, so a transcoder started here could never be the one PLAY uses — it
 * would run for nobody. Nothing is powered, woken, loaded or commanded (no
 * device gateway at all, only the device CONFIGURATION, to refuse an id that
 * is not a screen), and nothing is recorded (history, progress, session).
 *
 * What it decides is kept for two minutes against (screen, item), and the
 * PLAY that follows on that screen (WakeAndLoad's prewarm step) reuses it:
 * see TranscodePrewarmService `#prepared`.
 *
 * At most one prepare is in flight per screen: a call for the same item joins
 * it, a call for another item is skipped (`status: 'busy'`) rather than
 * stacking requests on a Plex that serializes them.
 *
 * A playback-hub speaker never uses a decision made here: its PLAY is the
 * hub's own play command (HubSpeakerLoad). Its warm-up is the hub's instead
 * (`hubSpeakers`, HubSpeakerLoad.prepare): page the speaker if its link is
 * down and cache the track the cast would start with, without a sound.
 * Without `hubSpeakers` it is skipped.
 *
 * @module applications/devices/services
 */
import { hubSpeakerColor } from './HubSpeakerLoad.mjs';

export class DevicePlaybackPrepareService {
  #prewarm; #hubSpeakers; #configuration; #clock; #logger;
  /** @type {Map<string, {contentId: string, promise: Promise<object>}>} */
  #inFlight = new Map();

  /**
   * @param {Object} deps
   * @param {Object|null} [deps.prewarm] - TranscodePrewarmService (screens)
   * @param {{ owns(deviceId: string, device: Object): boolean,
   *           prepare(deviceId: string, query: Object, ctx: {device: Object}): Promise<Object> }|null} [deps.hubSpeakers]
   *   HubSpeakerLoad: a hub speaker's warm-up
   */
  constructor({ prewarm = null, hubSpeakers = null, configuration, clock = Date, logger = console } = {}) {
    this.#prewarm = prewarm?.prewarm ? prewarm : null;
    this.#hubSpeakers = typeof hubSpeakers?.prepare === 'function' && typeof hubSpeakers?.owns === 'function' ? hubSpeakers : null;
    this.#configuration = configuration;
    this.#clock = clock;
    this.#logger = logger;
  }

  configured() { return !!this.#prewarm; }

  /**
   * @param {string} deviceId
   * @param {string} contentId
   * @returns {Promise<{kind:'not_found'}|{kind:'prepared', status:string, contentId:string|null, ms:number}>}
   */
  async prepare(deviceId, contentId) {
    const device = this.#configuration?.device?.(deviceId);
    if (!device) return { kind: 'not_found' };
    if (this.#hubSpeakers && hubSpeakerColor(deviceId, device) && this.#hubSpeakers.owns(deviceId, device)) {
      return this.#hubSpeakers.prepare(deviceId, { contentId }, { device });
    }
    // A camera is a live feed, not catalog content (as in WakeAndLoad).
    if (!this.#prewarm || String(contentId).startsWith('camera:') || hubSpeakerColor(deviceId, device)) {
      return { kind: 'prepared', status: 'skipped', contentId: null, ms: 0 };
    }
    const running = this.#inFlight.get(deviceId);
    if (running) {
      if (running.contentId === contentId) return running.promise;
      this.#logger.debug?.('device.prepare.busy', { deviceId, contentId, preparing: running.contentId });
      return { kind: 'prepared', status: 'busy', contentId: null, ms: 0 };
    }
    const promise = this.#run(deviceId, contentId)
      .finally(() => { if (this.#inFlight.get(deviceId)?.promise === promise) this.#inFlight.delete(deviceId); });
    this.#inFlight.set(deviceId, { contentId, promise });
    return promise;
  }

  async #run(deviceId, contentId) {
    const started = this.#clock.now();
    const result = await this.#prewarm.prewarm(contentId, { shuffle: false, startTranscoder: false, deviceId });
    const ms = this.#clock.now() - started;
    const status = typeof result?.status === 'string' ? result.status : 'unknown';
    this.#logger.info?.('device.prepare.done', { deviceId, contentId, status, ms });
    return { kind: 'prepared', status, contentId: status === 'ok' ? (result.contentId ?? null) : null, ms };
  }
}

export default DevicePlaybackPrepareService;
