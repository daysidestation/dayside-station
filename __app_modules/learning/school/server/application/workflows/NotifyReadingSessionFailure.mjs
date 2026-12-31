/**
 * Notifies an adult when a reading screen never acknowledges its session, or
 * when a card's picture came late or on a display that is off.
 *
 * The one implementation of the story-time failure push: composition routes
 * the reading-session handler's `alertAdult` here. The copy follows the push
 * standard (__docs/reference/notifications/push-standard.md): the child and the
 * screen by name, ids only in the tag, and a repeat for the same screen
 * replaces its card without ringing again.
 */
import { formatDuration, pushData, titleCaseId } from '#domains/notification/push/pushText.mjs';

const spokenWait = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} seconds` : formatDuration(ms));

export class NotifyReadingSessionFailure {
  /**
   * @param {Object} deps
   * @param {(deviceId: string) => string|null} deps.notificationTargetForDevice - HA notify service for a device
   * @param {Function|null} deps.sendPush - ({title, message, data, haNotifyService}) => Promise,
   *   through NotificationService (the Android app, else HA); absent, nothing is sent
   * @param {(learnerId: string) => (string|null|Promise<string|null>)} [deps.studentName] - the child's display name
   * @param {(deviceId: string) => string|null} [deps.deviceLabel] - the screen's display name ("Living Room TV")
   */
  constructor({ notificationTargetForDevice, sendPush = null, studentName = null, deviceLabel = null } = {}) {
    if (typeof notificationTargetForDevice !== 'function') {
      throw new Error('NotifyReadingSessionFailure requires notificationTargetForDevice');
    }
    this.notificationTargetForDevice = notificationTargetForDevice;
    this.sendPush = typeof sendPush === 'function' ? sendPush : null;
    this.studentName = typeof studentName === 'function' ? studentName : null;
    this.deviceLabel = typeof deviceLabel === 'function' ? deviceLabel : null;
  }

  async execute({ target, location, learnerId, reason = null, elapsedMs = null }) {
    const notificationTarget = target ? this.notificationTargetForDevice(target) : null;
    if (!notificationTarget || !this.sendPush) return;
    // A label lookup that fails, synchronously or not, must not cost the
    // adult the alert: each falls back to the plain copy.
    const child = learnerId
      ? ((await Promise.resolve().then(() => this.studentName?.(learnerId)).catch(() => null)) ?? titleCaseId(learnerId))
      : null;
    const screen = target
      ? await Promise.resolve().then(() => this.deviceLabel?.(target)).catch(() => null)
      : null;
    const copy = {
      late: ['was slow to start', `took ${spokenWait(elapsedMs)}`],
      dark: ["can't be seen", 'is off'],
    }[reason] ?? ["didn't start", "didn't respond"];
    await this.sendPush({
      haNotifyService: notificationTarget,
      title: `📖 ${child ? `${child}'s story time` : 'Story time'} ${copy[0]}`,
      message: `The ${screen || 'screen'} ${copy[1]}`,
      data: pushData({ tag: `story-${target ?? location ?? 'screen'}`, alertOnce: true }),
    });
  }
}

export default NotifyReadingSessionFailure;
