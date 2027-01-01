import { resolveGameReference } from '#shared/contracts/media/itemFormat.mjs';
import { ValidationError, EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { checkSchedule, opensAgain } from "./scheduleCheck.mjs";

/** A request that cannot be carried out as asked: 400 on every route. */
const badRequest = (message, context) => Object.assign(new ValidationError(message, context), { status: 400 });

/**
 * Orchestrates content launch on target devices.
 * Resolves content -> validates device -> executes launch.
 */
export class LaunchService {
  #contentCatalog;
  #deviceLauncher;
  #loadSchedule;
  #householdTimezone;
  #isParent;
  #launchOrders;
  #scheduleUnreadable = false;
  #prepareLaunch;
  #logger;
  #supervision;
  #launchGate;
  #recordStart;

  /**
   * @param {Object} config
   * @param {Object} config.contentCatalog
   * @param {Object} config.deviceLauncher
   * @param {Function} [config.loadSchedule] - () => the play hours by weekday, or null for no limit.
   *   When it throws, the hours are unknown and everyone but a parent is refused.
   * @param {Function} [config.householdTimezone] - () => the timezone the play hours are read in
   * @param {Function} [config.isParent] - (senderId) => boolean. Play hours bind children, not
   *   parents. Without it, or when it fails, the sender is bound; it is asked again on every start.
   * @param {Object} [config.launchOrders] - LaunchOrders: who sent a launch to a screen that starts it itself
   * @param {Function} [config.prepareLaunch] - async (item) => void; best-effort device
   *   prep before a launch or intent hand-off (e.g. RetroArch per-game overrides).
   *   Must not throw; errors are logged and the launch proceeds.
   * @param {Function} [config.launchGate] - async ({contentId, deviceId, userId}) →
   *   {allowed, reasons} | null: may this person start play there? (the arcade's eligibility,
   *   which includes paid game time on an enforced device). A refusal throws
   *   409 PLAY_TIME_NEEDED (no paid time) or NOT_ELIGIBLE, before anything is
   *   prepared or launched. null / allowed: launch proceeds.
   * @param {Function} [config.recordStart] - ({contentId, deviceId, senderId}) => void: told of each start that was
   *   allowed and carried out or handed over; senderId is null when nobody is known.
   * @param {Object} [config.logger]
  */
  constructor(config) {
    if (typeof config?.contentCatalog?.resolve !== 'function'
      || typeof config?.contentCatalog?.getItem !== 'function') {
      throw new TypeError('LaunchService requires contentCatalog with resolve() and getItem()');
    }
    if (typeof config?.deviceLauncher?.canLaunch !== 'function'
      || typeof config?.deviceLauncher?.launch !== 'function') {
      throw new TypeError('LaunchService requires deviceLauncher with canLaunch() and launch()');
    }
    this.#supervision = config.supervision ?? null;
    this.#contentCatalog = config.contentCatalog;
    this.#deviceLauncher = config.deviceLauncher;
    this.#loadSchedule = config.loadSchedule || (() => null);
    this.#householdTimezone = config.householdTimezone || (() => undefined);
    this.#isParent = config.isParent || (() => false);
    this.#launchOrders = config.launchOrders ?? null;
    this.#prepareLaunch = typeof config.prepareLaunch === 'function' ? config.prepareLaunch : null;
    this.#launchGate = typeof config.launchGate === 'function' ? config.launchGate : null;
    this.#recordStart = config.recordStart || (() => {});
    this.#logger = config.logger || console;
  }

  /**
   * May this person start this content on this device now? Every path that starts a game asks here.
   * Asked in order: supervision, the play hours, the launch gate. The first refusal is thrown, with its
   * code and status; it resolves when play may start.
   * @param {Object} input
   * @param {string} input.contentId
   * @param {string} input.deviceId - the device that will show it
   * @param {string|null} [input.senderId] - the signed-in member who asks; null when nobody is known
   * @param {Object|null} [input.accessContext] - the supervised kiosk's context, for the same device
   */
  async authorizeStart({ contentId, deviceId, senderId = null, accessContext = null }) {
    contentId = resolveGameReference(contentId);
    if (!deviceId) throw badRequest('No target device specified', { code: 'NO_TARGET_DEVICE' });
    await this.#supervise({ contentId, deviceId, accessContext });
    await this.#checkPlayHours({ contentId, senderId });
    await this.#gate({ contentId, deviceId, senderId });
  }

  /**
   * May this game be opened by hand, on the page that asks? The play hours alone decide: the page's own app is
   * supervised where it opens, and the launch gate is for games a console starts.
   * @param {Object} input
   * @param {string} input.contentId
   * @param {string|null} [input.senderId] - the member who asks; null on a shared screen, whoever is signed in there
   */
  async authorizeOpened({ contentId, senderId = null }) {
    contentId = resolveGameReference(contentId);
    await this.#checkPlayHours({ contentId, senderId });
  }

  /**
   * Launch content on a target device
   * @param {Object} input
   * @param {string} input.contentId - Compound ID (e.g. 'retroarch:n64/mario-kart-64')
   * @param {string} input.targetDeviceId - Device to launch on
   * @param {string|null} [input.senderId] - the signed-in member who asks
   * @returns {Promise<{ success: boolean, contentId: string, targetDeviceId: string, title: string }>}
   */
  async launch({ contentId, targetDeviceId, senderId = null, accessContext }) {
    contentId = resolveGameReference(contentId);
    this.#logger.info?.('launch.service.requested', { contentId, targetDeviceId });

    // 1. Resolve content
    const resolved = this.#contentCatalog.resolve(contentId);
    if (!resolved) {
      throw new EntityNotFoundError('ContentSource', contentId);
    }

    const item = await this.#contentCatalog.getItem(resolved);
    if (!item) {
      throw new EntityNotFoundError('Content', contentId);
    }

    if (!item.launchIntent) {
      throw new ValidationError('Content is not launchable', {
        code: 'NOT_LAUNCHABLE',
        field: 'launchIntent',
        value: contentId
      });
    }

    this.#logger.debug?.('launch.service.contentResolved', { contentId, title: item.title });

    // 2. May play start there, and can the device show it?
    await this.authorizeStart({ contentId, deviceId: targetDeviceId, senderId, accessContext });
    const canLaunch = await this.#deviceLauncher.canLaunch(targetDeviceId);
    if (!canLaunch) {
      throw new ValidationError('Target device does not support launch', {
        code: 'DEVICE_NOT_CAPABLE',
        field: 'targetDeviceId',
        value: targetDeviceId
      });
    }

    // 3. Execute
    await this.#prepare(item, contentId);
    const context = {...accessContext, deviceId:targetDeviceId, activityId:contentId};
    if (this.#supervision) await this.#supervision.runAuthorized(context, () => this.#deviceLauncher.launch(targetDeviceId, item.launchIntent));
    else await this.#deviceLauncher.launch(targetDeviceId, item.launchIntent);

    this.#recordStart({ contentId, deviceId: targetDeviceId, senderId });
    this.#logger.info?.('launch.service.success', { contentId, targetDeviceId, title: item.title });

    return { success: true, contentId, targetDeviceId, title: item.title };
  }

  /**
   * Resolve launch intent params for a content ID without executing.
   * Used by kiosk clients to launch an app directly instead of through ADB.
   *
   * @param {string} contentId - Compound content ID
   * @param {Object} [accessContext]
   * @param {Object} [options]
   * @param {string} [options.deviceId] - the device that will start the intent
   *   (the calling kiosk)
   * @param {string|null} [options.senderId] - the signed-in member who asks
   * @param {string|null} [options.orderId] - the order this device was sent; its sender counts instead
   * @returns {Promise<{ target: string, params: Object } | null>}
   */
  async resolveIntent(contentId, accessContext, { deviceId = null, senderId = null, orderId = null } = {}) {
    contentId = resolveGameReference(contentId);
    const resolved = this.#contentCatalog.resolve(contentId);
    if (!resolved) return null;

    const item = await this.#contentCatalog.getItem(resolved);
    if (!item?.launchIntent) return null;

    // The kiosk starts this intent itself, so the question is asked here: after a
    // refusal the intent is never handed over.
    const startsOn = accessContext?.deviceId || deviceId;
    let sender = null;
    if (startsOn || this.#supervision) {
      sender = orderId ? this.#launchOrders?.redeem({ id: orderId, deviceId: startsOn, contentId }) ?? null : senderId;
      await this.authorizeStart({ contentId, deviceId: startsOn, senderId: sender, accessContext });
    } else await this.#authorizeUnnamed(contentId);
    await this.#prepare(item, contentId);
    if (this.#supervision) await this.#supervision.authorize({...accessContext, activityId:contentId});
    if (startsOn) this.#recordStart({ contentId, deviceId: startsOn, senderId: sender });
    return item.launchIntent;
  }

  /**
   * A page loaded before it named its device asks for an intent. It is bound like anyone unknown: by the play
   * hours, and by the gate, which cannot judge paid time without a device.
   */
  async #authorizeUnnamed(contentId) {
    this.#logger.warn?.('launch.service.unknownDevice', { contentId });
    await this.#checkPlayHours({ contentId, senderId: null });
    await this.#gate({ contentId, deviceId: null, senderId: null });
  }

  async #supervise({ contentId, deviceId, accessContext }) {
    if (!this.#supervision) return;
    // It decides about the screen that will show the game. What another screen was approved for counts for nothing.
    const own = accessContext?.deviceId === deviceId ? accessContext : null;
    await this.#supervision.authorize({ ...own, deviceId, activityId: contentId });
  }

  async #checkPlayHours({ contentId, senderId }) {
    const schedule = this.#readSchedule();
    const timezone = this.#householdTimezone();
    const { available, nextWindow } = schedule.unreadable
      ? { available: false } : checkSchedule(schedule.value, { timezone });
    if (available || (senderId && this.#senderIsParent(senderId))) return;
    const code = schedule.unreadable ? 'SCHEDULE_UNREADABLE' : 'OUTSIDE_SCHEDULE';
    this.#logger.info?.('launch.service.refused', { contentId, code, senderKnown: Boolean(senderId) });
    throw Object.assign(schedule.unreadable
      ? new ValidationError('The play hours could not be read', { code })
      : new ValidationError('Games are not available right now', { code, details: { nextWindow, opensAgain: opensAgain(nextWindow, { timezone }) } }), { status: 409 });
  }

  /** Logged once until it can be read again. A parser's message quotes the file, so it is left out. */
  #readSchedule() {
    try {
      const value = this.#loadSchedule();
      this.#scheduleUnreadable = false;
      return { value };
    } catch (error) {
      if (!this.#scheduleUnreadable) {
        const line = error?.mark?.line;
        this.#logger.error?.('launch.service.scheduleUnreadable', {
          cause: error?.code ?? error?.name, ...(Number.isInteger(line) && { line: line + 1 }),
        });
      }
      this.#scheduleUnreadable = true;
      return { unreadable: true };
    }
  }

  #senderIsParent(senderId) {
    try { return this.#isParent(senderId) === true; } catch (error) {
      this.#logger.warn?.('launch.service.parentLookupFailed', { senderId, error: error.message });
      return false;
    }
  }

  async #gate({ contentId, deviceId, senderId }) {
    if (!this.#launchGate) return;
    const verdict = await this.#launchGate({ contentId, deviceId, userId: senderId });
    if (!verdict || verdict.allowed !== false) return;
    const reasons = verdict.reasons || [];
    const code = reasons.includes('no_play_time') ? 'PLAY_TIME_NEEDED' : 'NOT_ELIGIBLE';
    this.#logger.info?.('launch.service.refused', { contentId, deviceId, code, reasons });
    const message = code === 'PLAY_TIME_NEEDED' ? 'No game time on this screen yet' : 'Games are not allowed right now';
    throw Object.assign(new ValidationError(message, { code, details: { reasons, deviceId } }), { status: 409 });
  }

  async #prepare(item, contentId) {
    if (!this.#prepareLaunch) return;
    try {
      await this.#prepareLaunch(item);
    } catch (error) {
      this.#logger.warn?.('launch.service.prepareFailed', { contentId, error: error?.message });
    }
  }
}

export default LaunchService;
