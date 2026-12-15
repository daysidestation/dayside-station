import { INotificationChannel } from '#apps/notification/ports/INotificationChannel.mjs';
import { NotificationAction } from '#domains/notification/value-objects/NotificationAction.mjs';
import { isFreshDevice } from '#domains/notification/services/PushRoute.mjs';
import { NotificationAttention } from '#domains/notification/value-objects/NotificationAttention.mjs';
import { NotificationView } from '#domains/notification/value-objects/NotificationView.mjs';
import { NotificationCar } from '#domains/notification/value-objects/NotificationCar.mjs';

export const ANDROID_ACK_TIMEOUT_MS = 4000;
/** A device whose last hello said it is in the background (helloEverySec > 60): a dozing radio answers slower. */
export const ANDROID_BACKGROUND_ACK_TIMEOUT_MS = 10_000;
export const BACKGROUND_HELLO_SEC = 60;

const attentionWire = a => ({ level: a.level, vibration: a.vibration, sound: a.sound, timeoutSec: a.timeoutSec, critical: a.critical });
const viewWire = v => (v ? { blocks: v.blocks.map(b => ({ ...b })), deepLink: v.deepLink } : null);
const approvalWire = a => ({
  requestId: a.requestId, tier: a.tier, nonceId: a.nonceId, nonce: a.nonce, requiresUnlock: a.requiresUnlock,
  defaultTerms: { ...a.defaultTerms }, presets: a.presets.map(p => ({ id: p.id, label: p.label, terms: { ...p.terms } })),
  custom: [...a.custom], minutes: a.minutes ? { ...a.minutes } : null, item: a.item ? { ...a.item } : null,
  denyMessage: a.denyMessage, expiresAt: a.expiresAt,
});

/** The notification as the DaysideStation Android app reads it (push-receiver capability). */
export function toAndroidWire(intent) {
  const p = intent.presentation || {};
  const approval = intent.category === 'approval' && intent.approval ? approvalWire(intent.approval) : null;
  return {
    id: intent.id,
    title: intent.title,
    body: intent.body,
    category: intent.category,
    urgency: intent.urgency,
    presentation: {
      tag: p.tag ?? null, group: p.group ?? null, alertOnce: !!p.alertOnce, ttlSeconds: p.ttlSeconds ?? null,
      importance: p.importance || 'default', channel: p.channel ?? null, imageUrl: p.imageUrl ?? null,
      icon: p.icon ?? null, deepLink: p.deepLink ?? null,
    },
    // Open-page actions only, except on an approval card: its presses carry a
    // device-trust proof signed against the card's own nonce (see PushRoute).
    actions: (intent.actions || []).filter(a => a instanceof NotificationAction && (approval || a.kind === 'open')).map(a => ({
      id: a.id, kind: a.kind, label: a.label, requiresUnlock: a.requiresUnlock, destructive: a.destructive,
      replyPlaceholder: a.replyPlaceholder, deepLink: a.deepLink,
    })),
    // How hard to ask for attention; each device lowers it to what it may do and says so in its ack.
    attention: attentionWire(NotificationAttention.from(intent.attention, { importance: p.importance || 'default' })),
    // What a full-screen view draws; null: the phone draws title, body and actions.
    view: viewWire(NotificationView.from(intent.view ?? null)),
    // What the app signs a decision against and draws the terms sheet from; null off an approval card.
    approval,
    // Speak in the car, hold until the drive ends, or never reach the car (push-receiver decides while projecting).
    car: NotificationCar.from(intent.car).toWire(),
    createdAt: intent.createdAt ?? null,
  };
}

/** A push a phone saving battery still waits the long timeout for: critical, or an approval card. */
const mustReach = intent => intent.category === 'approval'
  || NotificationAttention.from(intent.attention, { importance: intent.presentation?.importance || 'default' }).critical;

const ackWord = (v) => (typeof v === 'string' && /^[a-z_-]{1,32}$/.test(v) ? v : null);

/**
 * Push through the DaysideStation Android app over the WebSocket bus. Sends
 * `push.notification` to `intent.recipient.deviceId` when set, else to every fresh
 * device of the recipient, and counts it delivered when any of those connections
 * answers `push.ack` in time (4 s, or 10 s for a device in the background). When
 * none does, every device it went to is told `push.cancel`, so the fallback
 * transport is the only one that shows it.
 *
 * A device saving battery (its hello said `economy: true`) gets the 4 s wait for
 * an ordinary push, so a dozing phone hands it to Home Assistant instead of being
 * woken for it; a critical push or an approval card still waits the 10 s.
 */
export class AndroidAppPushAdapter extends INotificationChannel {
  #eventBus;
  #registry;
  #clock;
  #ackTimeoutMs;
  #backgroundAckTimeoutMs;
  #logger;
  #issueReplyChallenge;
  #carSaid = new Map(); // notification id -> what a car message said, for its reply (newest 50)
  #pending = new Map(); // notification id -> Map(connectionId -> { deviceId, resolve })

  get channel() { return 'push-android'; }

  constructor({ eventBus, registry, clock = null, ackTimeoutMs = ANDROID_ACK_TIMEOUT_MS, backgroundAckTimeoutMs = ANDROID_BACKGROUND_ACK_TIMEOUT_MS, issueReplyChallenge = null, logger } = {}) {
    super();
    this.#issueReplyChallenge = typeof issueReplyChallenge === 'function' ? issueReplyChallenge : null;
    this.#eventBus = eventBus;
    this.#registry = registry;
    this.#clock = clock;
    this.#ackTimeoutMs = ackTimeoutMs;
    this.#backgroundAckTimeoutMs = backgroundAckTimeoutMs;
    this.#logger = logger;
    // waitForMessage cannot see which connection answered; this handler can.
    eventBus?.onClientMessage?.((connectionId, message) => {
      if (message?.type !== 'push.ack') return;
      const waiting = this.#pending.get(message.id)?.get(connectionId);
      if (!waiting) return;
      this.#logger?.info?.('notification.android.rendered', {
        id: message.id, deviceId: waiting.deviceId,
        rendered: ackWord(message.rendered), requested: ackWord(message.requested), reason: ackWord(message.reason),
      });
      waiting.resolve(true);
    });
  }

  /**
   * A message read aloud in the car can be answered by voice. The answer is a
   * `notification:press` (action CAR_REPLY) that needs a proof over a nonce issued
   * to that one phone, so each phone gets its own. Without an issuer, or when it
   * refuses, the message goes without one and the phone offers no reply.
   */
  #withCarReply(notification, intent, deviceId) {
    if (notification.car?.mode !== 'speak' || !this.#issueReplyChallenge) return notification;
    let reply = null;
    try {
      reply = this.#issueReplyChallenge({ deviceId, subject: intent.id });
    } catch (error) {
      this.#logger?.warn?.('notification.android.car-reply-challenge-failed', { id: intent.id, deviceId, error: error.message });
    }
    if (!reply?.id || !reply?.nonce) return notification;
    this.#carSaid.set(intent.id, notification.car.spoken);
    while (this.#carSaid.size > 50) this.#carSaid.delete(this.#carSaid.keys().next().value);
    return { ...notification, car: { ...notification.car, reply: { nonceId: reply.id, nonce: reply.nonce, expiresAt: reply.expiresAt ?? null } } };
  }

  /** What the car message with this id said, while it is still among the newest 50. */
  carMessageText(id) {
    return this.#carSaid.get(id) ?? null;
  }

  #targets(intent) {
    const username = intent.recipient?.username;
    if (!username || !this.#registry) return [];
    const nowMs = (this.#clock?.now?.() || new Date()).getTime();
    const wanted = intent.recipient?.deviceId || null;
    return (this.#registry.devicesFor?.(username) || [])
      .filter(d => (!wanted || d.deviceId === wanted) && isFreshDevice(d, nowMs));
  }

  async send(intent) {
    const username = intent.recipient?.username;
    // An approval card's nonce belongs to one device; it never goes to any other.
    if (intent.approval && !intent.recipient?.deviceId) return { delivered: false, error: 'approval card names no device' };
    const devices = this.#targets(intent);
    if (!devices.length) return { delivered: false, error: 'phone not connected' };
    if (!intent.id) return { delivered: false, error: 'notification has no id' };

    const waits = new Map();
    this.#pending.set(intent.id, waits);
    const notification = toAndroidWire(intent);
    const attempts = devices.map((device) => {
      const message = { type: 'push.notification', notification: this.#withCarReply(notification, intent, device.deviceId) };
      const timeoutMs = this.#timeoutFor(device, intent);
      const acked = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        waits.set(device.connectionId, { deviceId: device.deviceId, resolve: (v) => { clearTimeout(timer); resolve(v); } });
      }).then((ok) => { waits.delete(device.connectionId); return ok; });
      if (!this.#eventBus.sendToClient(device.connectionId, message)) waits.get(device.connectionId)?.resolve(false);
      return acked.then(ok => ({ device, ok }));
    });

    // Delivered on the first ack; the others go on waiting (their acks are logged).
    const first = await new Promise((resolve) => {
      let left = attempts.length;
      attempts.forEach(p => p.then((r) => {
        if (r.ok) resolve(r);
        else if (--left === 0) resolve(null);
      }));
    });
    Promise.all(attempts).then(() => { if (this.#pending.get(intent.id) === waits) this.#pending.delete(intent.id); });

    if (first) {
      this.#logger?.info?.('notification.android.delivered', { username, id: intent.id, deviceId: first.device.deviceId, category: intent.category });
      return { delivered: true, channelId: `android-${first.device.deviceId}` };
    }
    this.#cancelEverywhere(username, intent.id, devices);
    this.#logger?.warn?.('notification.android.ack-timeout', {
      username, id: intent.id, deviceIds: devices.map(d => d.deviceId), timeoutMs: Math.max(...devices.map(d => this.#timeoutFor(d, intent))),
      economy: devices.filter(d => d.economy === true).map(d => d.deviceId),
    });
    return { delivered: false, error: 'ack timeout' };
  }

  #timeoutFor(device, intent) {
    if (device.economy === true && !mustReach(intent)) return this.#ackTimeoutMs;
    return device.helloEverySec > BACKGROUND_HELLO_SEC ? this.#backgroundAckTimeoutMs : this.#ackTimeoutMs;
  }

  /**
   * Cancels on each connection it was sent to, and on a device's newest connection
   * when it reconnected while we waited (its ack lost with the old socket).
   */
  #cancelEverywhere(username, id, devices) {
    const cancelled = new Set();
    const cancel = (connectionId) => {
      if (!connectionId || cancelled.has(connectionId)) return;
      cancelled.add(connectionId);
      this.#eventBus.sendToClient(connectionId, { type: 'push.cancel', id });
    };
    devices.forEach(d => cancel(d.connectionId));
    const sentTo = new Set(devices.map(d => d.deviceId));
    (this.#registry?.devicesFor?.(username) || []).filter(d => sentTo.has(d.deviceId)).forEach(d => cancel(d.connectionId));
  }

  /**
   * Removes a card by tag on the user's connected devices (or one device), e.g. an
   * approval another approver already answered. Resolves the device ids told.
   */
  dismiss({ username, tag, deviceId = null } = {}) {
    if (!username || typeof tag !== 'string' || !tag) return [];
    const told = [];
    for (const device of this.#registry?.devicesFor?.(username) || []) {
      if (deviceId && device.deviceId !== deviceId) continue;
      if (this.#eventBus.sendToClient(device.connectionId, { type: 'push.dismiss', tag })) told.push(device.deviceId);
    }
    this.#logger?.info?.('notification.android.dismissed', { username, tag, deviceIds: told });
    return told;
  }
}
