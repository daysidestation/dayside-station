import { pushData, titleCaseId } from '#domains/notification/push/pushText.mjs';

const SECOND_TRY_MS = 45_000;
const OPEN_STATES = new Set(['loading', 'buffering', 'playing', 'paused', 'stalled']);
const SOMETHING_ELSE = 'Something else was started on this screen, so this was not sent again';

const revisionOf = (snapshot) => snapshot.meta?.playbackOwner?.queueRevision;
/** The same item, or the next one of a queue nobody touched. */
const isSameProgramme = (one, other) => one.currentItem.contentId === other.currentItem.contentId
  || (one.sessionId === other.sessionId && Number.isInteger(revisionOf(one)) && revisionOf(one) === revisionOf(other));

/**
 * A screen that did not come on is tried once more, later. What came to it in between is not replaced: a newer send,
 * or something started on the screen itself.
 *
 * @module applications/devices/services
 */
export class SecondTry {
  #scheduler; #logger; #liveness; #deviceOf; #sendPush; #emitProgress; #underway; #load;
  /** deviceId -> the newest send that was not refused, and what the screen showed when it began */
  #newest = new Map();

  /**
   * @param {object} deps
   * @param {(deviceId: string) => Promise|undefined} deps.underway  the load on its way to a screen now
   * @param {(deviceId: string, query: object, options: object) => Promise<object>} deps.load
   */
  constructor({ scheduler, logger, liveness, deviceOf, sendPush, emitProgress, underway, load }) {
    this.#scheduler = scheduler;
    this.#logger = logger;
    this.#liveness = liveness;
    this.#deviceOf = deviceOf;
    this.#sendPush = sendPush;
    this.#emitProgress = emitProgress;
    this.#underway = underway;
    this.#load = load;
  }

  /** A send begins on this screen, and was not refused. @param {object|null} [before]  what `openOn` said before it */
  begins(deviceId, dispatchId, before = this.openOn(deviceId)) { this.#newest.set(deviceId, { dispatchId, before }); }

  /** @param {{ sendId: string, retrying: boolean, takeBack: () => void }|null} game  its grant stays until the second try is over */
  schedule(deviceId, dispatchId, query, options, game = null) {
    if (game) {
      game.retrying = true;
      options = { ...options, sendId: game.sendId };
    }
    this.#scheduler.after(SECOND_TRY_MS, async () => {
      try {
        while (this.#underway(deviceId)) await this.#underway(deviceId).catch(() => {});
        if (this.#isTaken(deviceId, dispatchId)) return await this.#giveUp(deviceId, dispatchId, game);
        this.#logger.info?.('wake-and-load.retry.start', { deviceId, delayMs: SECOND_TRY_MS });
        const result = await this.#load(deviceId, query, { ...options, _isRetry: true });
        if (result.ok) return this.#logger.info?.('wake-and-load.retry.success', { deviceId });
        this.#logger.warn?.('wake-and-load.retry.failed', { deviceId, failedStep: result.failedStep });
        if (result.steps?.power?.code === 'SWITCHED_OFF') return undefined;
      } catch (err) {
        this.#logger.error?.('wake-and-load.retry.error', { deviceId, error: err.message });
      }
      return this.#push(deviceId, (name) => ({ title: `📺 ${name} didn't turn on`, message: "It didn't respond after a retry" }));
    });
  }

  /** What a person has open there now. The music of a room is nobody's choice. */
  openOn(deviceId) {
    let last = null;
    try { last = this.#liveness?.getLastSnapshot?.(deviceId) ?? null; } catch { return null; }
    const snapshot = last?.online === false ? null : last?.snapshot;
    return snapshot?.currentItem?.contentId && OPEN_STATES.has(snapshot.state) && snapshot.meta?.background !== true ? snapshot : null;
  }

  #isTaken(deviceId, dispatchId) {
    const newest = this.#newest.get(deviceId);
    if (newest?.dispatchId !== dispatchId) return true;
    const open = this.openOn(deviceId);
    return !!open && !(newest.before && isSameProgramme(newest.before, open));
  }

  async #giveUp(deviceId, dispatchId, game) {
    this.#logger.info?.('wake-and-load.retry.given-up', { deviceId, dispatchId });
    game?.takeBack();
    this.#emitProgress(deviceId, dispatchId, 'load', 'failed', { error: SOMETHING_ELSE, code: 'NOT_SENT_AGAIN' });
    await this.#push(deviceId, (name) => ({ title: `📺 ${name}: not sent again`, message: SOMETHING_ELSE }));
  }

  /** To the device's configured target. A failed push changes nothing. */
  async #push(deviceId, wordsFor) {
    const device = this.#deviceOf(deviceId);
    const notifyService = device?.notifyService;
    if (!notifyService || !this.#sendPush) return;
    try {
      // Name the device as the household does; the id stays only in the tag,
      // so a second failure for the same TV replaces the card without ringing.
      await this.#sendPush({
        ...wordsFor(device.name ?? titleCaseId(deviceId)),
        data: pushData({ tag: `tv-${deviceId}`, alertOnce: true }),
        haNotifyService: notifyService,
      });
      this.#logger.info?.('wake-and-load.notify.sent', { deviceId, notifyService });
    } catch (err) {
      this.#logger.error?.('wake-and-load.notify.failed', { deviceId, notifyService, error: err.message });
    }
  }
}
