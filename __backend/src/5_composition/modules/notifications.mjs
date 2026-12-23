/**
 * Notification Stack Bootstrap
 *
 * Composes the notification application service with its channel adapters
 * (app/websocket, telegram, HA push). Adapter instances are constructed here
 * at the composition root and injected (Decision D1).
 */

import { NotificationContainer } from '#apps/notification/NotificationContainer.mjs';
import { NotificationPreference } from '#domains/notification/entities/NotificationPreference.mjs';
import { AppNotificationAdapter } from '#adapters/notification/AppNotificationAdapter.mjs';
import { TelegramNotificationAdapter } from '#adapters/notification/TelegramNotificationAdapter.mjs';
import { PushNotificationAdapter } from '#adapters/notification/PushNotificationAdapter.mjs';
import { AndroidAppPushAdapter } from '#adapters/notification/AndroidAppPushAdapter.mjs';
import { CapturedNotificationAdapter } from '#adapters/notification/CapturedNotificationAdapter.mjs';
import { InMemoryPushDeviceRegistry } from '#adapters/notification/InMemoryPushDeviceRegistry.mjs';
import { attachAndroidPushBusListener } from '#adapters/notification/AndroidPushBusListener.mjs';
import { InboxTokenPushDeviceAuth } from '#adapters/notification/InboxTokenPushDeviceAuth.mjs';
import { CompositePushChannel } from '#apps/notification/CompositePushChannel.mjs';

/** How long a car message stays answerable by voice: one drive's worth. */
const CAR_REPLY_TTL_MS = 15 * 60 * 1000;
import { RespondToNotificationAction } from '#apps/notification/usecases/RespondToNotificationAction.mjs';
import { NotificationPolicy } from '#domains/notification/services/NotificationPolicy.mjs';
import { YamlNotificationLedgerStore } from '#adapters/persistence/yaml/YamlNotificationLedgerStore.mjs';
import { NotificationGovernanceConfigSource } from '#adapters/notification/NotificationGovernanceConfigSource.mjs';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '#apps/notification/DefaultNotificationPreferences.mjs';
import { CalendarAttentionReminders } from '#apps/notification/CalendarAttentionReminders.mjs';
import { CurrentStoreUpcomingEventsReader } from '#adapters/notification/CurrentStoreUpcomingEventsReader.mjs';

// Category -> channels routing when no explicit preferences are configured.
// Ceremony and drift nudges reach the user directly; the rest stay in-app.
export const DEFAULT_PREFERENCES = DEFAULT_NOTIFICATION_PREFERENCES;

/**
 * Bootstrap the notification stack.
 *
 * @param {Object} deps
 * @param {Object} [deps.eventBus] - WebSocketEventBus for in-app delivery
 * @param {Object|Function} [deps.telegramAdapter] - TelegramAdapter instance or
 *   thunk (constructed later in startup)
 * @param {Function} [deps.resolveChatId] - username -> telegram chat id
 * @param {string} [deps.publicBaseUrl] - Absolute base URL for turning an intent
 *   action's relative deep-link into a tappable Telegram inline button. When unset,
 *   ceremony nudges are text-only (no "Begin" button).
 * @param {Object} [deps.haGateway] - Home Assistant gateway (callService)
 * @param {Function} [deps.resolveNotifyService] - username -> HA notify service
 * @param {Function} [deps.resolveDefaultRecipient] - () => username; the fallback
 *   addressee for system-category intents, which are about the house rather than
 *   a person and so arrive with no `metadata.username`. Without it they route to
 *   a channel that cannot resolve a destination and return `delivered: false`.
 * @param {Object} [deps.preferences] - Category->urgency->channels overrides
 * @param {Object} [deps.configService] - ConfigService; used to read household
 *   notifications.yml (quiet hours + cooldowns) fresh on every send.
 * @param {string} [deps.dataPath] - Root data dir; ledger persists under
 *   `<dataPath>/household/state`.
 * @param {Object} [deps.clock] - { now: () => Date }; defaults to real time.
 * @param {Function} [deps.checkDeviceToken] - (deviceId, token) => true | reason;
 *   the phone inbox's token check. A `push.hello` must carry the device's own
 *   token. Without it every hello is refused.
 * @param {Function} [deps.deviceOwner] - deviceId => username (`owner:` of the
 *   device in devices.yml). A hello must name the device's owner.
 * @param {{hasActiveKey:Function, issueChallenge:Function, verifyProof:Function}} [deps.deviceProofs] -
 *   the device-trust capability. With it a device holding an active key must sign
 *   a hello on each connection, and a press needs a proof; without it every press
 *   is refused.
 * @param {Function} [deps.loadCurrent] - (username, service) => the user's current-state
 *   file (`current/calendar` is what GCalHarvester saves). Without it there are no
 *   calendar reminders.
 * @param {Function} [deps.timezone] - () => the household's IANA zone, for reminder times.
 * @param {Function} [deps.recordEffect] - synthetic installations only: every channel keeps
 *   its messages here and delivers none.
 * @param {Object} [deps.logger]
 * @returns {Object} { container, notificationService, ledgerStore, pushDevices,
 *   notificationActions, calendarReminders, dismissPush, carMessageText }
 */
export function bootstrapNotifications(deps = {}) {
  const {
    eventBus, telegramAdapter, resolveChatId, publicBaseUrl,
    haGateway, resolveNotifyService, resolveDefaultRecipient,
    preferences, logger,
    configService, dataPath, clock,
    checkDeviceToken, deviceOwner, deviceProofs, loadCurrent, timezone, recordEffect,
  } = deps;

  // Push: the DaysideStation Android app when one of the recipient's devices is
  // connected (push.hello on the bus) and acks, else the HA companion app.
  const base = typeof publicBaseUrl === 'string' ? publicBaseUrl.replace(/\/+$/, '') : '';
  const publicUrl = base ? (path) => `${base}${path}` : null;
  const pushClock = clock || { now: () => new Date() };
  const pushDevices = new InMemoryPushDeviceRegistry();
  // A hello carries the device's inbox token and names its owner, and once the
  // device has an active device-trust key, a signature by it on each connection.
  // A press needs a signature by the pressing device's key.
  const pushDeviceAuth = new InboxTokenPushDeviceAuth({ checkToken: checkDeviceToken, ownerOf: deviceOwner, deviceProofs, logger });
  if (eventBus?.onClientMessage && eventBus?.onClientDisconnection) {
    attachAndroidPushBusListener({ eventBus, registry: pushDevices, clock: pushClock, deviceAuth: pushDeviceAuth, logger });
  }
  const haPush = new PushNotificationAdapter({ haGateway, resolveNotifyService, publicUrl, logger });
  const androidPush = eventBus?.sendToClient ? new AndroidAppPushAdapter({
    eventBus, registry: pushDevices, clock: pushClock, logger,
    // A car message's reply nonce: one phone, the notification id, for a 15-minute drive window.
    issueReplyChallenge: typeof deviceProofs?.issueChallenge === 'function'
      ? ({ deviceId, subject }) => {
        const issued = deviceProofs.issueChallenge({ deviceId, context: 'notification:press', subject, ttlMs: CAR_REPLY_TTL_MS });
        return issued?.ok ? issued.challenge : null;
      }
      : null,
  }) : null;

  const adapters = [
    new AppNotificationAdapter({ eventBus }),
    new TelegramNotificationAdapter({ telegramAdapter, resolveChatId, publicBaseUrl, logger }),
    new CompositePushChannel({ android: androidPush, ha: haPush, registry: pushDevices, clock: pushClock, logger }),
    // `deliveryRequired: 'push-android'` (approval cards): the app or nothing, never
    // Home Assistant, whose press could not carry a device proof.
    ...(androidPush ? [androidPush] : []),
  ].map(adapter => (recordEffect ? new CapturedNotificationAdapter({ channel: adapter.channel, record: recordEffect }) : adapter));

  const preference = new NotificationPreference(preferences || DEFAULT_PREFERENCES);

  // Governance (dedupe + quiet hours). The ledger persists under
  // <dataPath>/household/notifications; the config loader re-reads notifications.yml
  // on every send so household edits take effect without a restart.
  const ledgerStore = new YamlNotificationLedgerStore({ dataPath });
  const policy = new NotificationPolicy();
  const governanceConfig = new NotificationGovernanceConfigSource({ configService });

  const container = new NotificationContainer({
    adapters,
    preferenceLoader: () => preference,
    resolveDefaultRecipient,
    policy,
    ledgerStore,
    configLoader: () => governanceConfig.read(),
    clock,
    logger,
  });

  const notificationService = container.getNotificationService();
  logger?.info?.('notifications.bootstrap.complete', {
    channels: adapters.map(a => a.channel),
  });

  // Action presses; apps that own actions register a handler (notificationActions.register).
  const notificationActions = new RespondToNotificationAction({ deviceAuth: pushDeviceAuth, logger });

  // Calendar events as attention pushes (notifications.yml `calendar_reminders:`); a
  // minute job (`calendar-reminders` in jobs.yml) runs it.
  const calendarReminders = typeof loadCurrent === 'function' ? new CalendarAttentionReminders({
    notificationService,
    eventsReader: new CurrentStoreUpcomingEventsReader({ loadCurrent }),
    loadRules: () => governanceConfig.read().calendarReminders,
    clock: pushClock,
    timezone: typeof timezone === 'function' ? timezone : () => null,
    logger,
  }) : null;

  // Takes a card away by tag on a user's app devices (an approval another approver answered).
  const dismissPush = ({ username, tag }) => androidPush?.dismiss({ username, tag }) ?? [];

  // What a car message said, for the agent answering its reply (null without the Android link).
  const carMessageText = (id) => androidPush?.carMessageText?.(id) ?? null;
  return { container, notificationService, ledgerStore, pushDevices, notificationActions, calendarReminders, dismissPush, carMessageText };
}

/**
 * For producers whose own config names an HA notify target (`notify.<x>` or
 * `<x>`): the user that target belongs to, from profiles
 * (`identities.homeassistant.notify_service`), else the head of household.
 * Gives the push a recipient the Android route can address.
 */
export function createNotifyServiceRecipientResolver({ listUsernames, profileNotifyService, headOfHousehold }) {
  return (notifyService) => {
    if (!notifyService) return null;
    const target = String(notifyService).replace(/^notify\./, '');
    for (const username of listUsernames?.() || []) {
      if (profileNotifyService?.(username) === target) return username;
    }
    return headOfHousehold?.() || null;
  };
}

/**
 * A `({title, message, data}) => Promise` push for producers that used to call
 * HA `notify` directly. It sends one required push through NotificationService
 * (the Android app, else HA): the companion-app `data` block rides as legacy
 * `pushData` so the HA payload is unchanged, a producer's own HA target (from
 * its config) is kept, and every send has its own dedupe key and is `critical` —
 * these producers already decide when to push, so neither the cooldown nor quiet
 * hours may swallow one. Resolves `{ok, results}`.
 */
export function createPushSender({ notificationService, category, urgency = 'critical', source, recipient, haNotifyService, makeId = () => globalThis.crypto.randomUUID() }) {
  return async ({ title, message, data, haNotifyService: callTarget = null } = {}) => {
    if (!notificationService?.send) return { ok: false, results: [] };
    const target = callTarget || haNotifyService?.() || null;
    const username = recipient?.(target) || null;
    const results = await notificationService.send({
      title, body: message, category, urgency,
      ...(username ? { recipient: { username } } : {}),
      dedupeKey: `${source}:${makeId()}`,
      metadata: {
        ...(username ? { username } : {}), deliveryRequired: 'push', source,
        ...(data && typeof data === 'object' ? { pushData: data } : {}),
        ...(target ? { haNotifyService: String(target).replace(/^notify\./, '') } : {}),
      },
    });
    // ok: a transport took it (the phone acked, or HA accepted). A producer that
    // retries reads this; a suppressed or undeliverable push is ok:false.
    return { ok: (results || []).some(r => r.delivered === true || r.accepted === true), results: results || [] };
  };
}
