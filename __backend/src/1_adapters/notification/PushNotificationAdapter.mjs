import { NotificationAction } from '#domains/notification/value-objects/NotificationAction.mjs';
import { NotificationPresentation } from '#domains/notification/value-objects/NotificationPresentation.mjs';
import { NotificationAttention } from '#domains/notification/value-objects/NotificationAttention.mjs';

/**
 * The phone's vibration catalog (push-receiver VibrationCatalog.java) as the companion
 * app's `vibrationPattern`: milliseconds, off then on, starting with the wait.
 */
export const HA_VIBRATION_PATTERNS = Object.freeze({
  tick: '0, 40',
  double: '0, 80, 120, 80',
  long: '0, 700',
  'car-here': '0, 200, 120, 200, 120, 600',
  alarm: '0, 900, 400, 900, 400, 900, 400, 900',
});

const attentionOf = (intent, p) => NotificationAttention.from(intent.attention, { importance: p.importance });

/**
 * The companion-app keys for attention a producer asked for: wake and full-screen
 * as high priority with no time to live (HA cannot go full-screen, so heads-up is
 * the most it shows), a catalog vibration as `vibrationPattern`.
 */
function haAttention(a) {
  const out = {};
  if (a.isLoud) { out.priority = 'high'; out.ttl = 0; }
  if (HA_VIBRATION_PATTERNS[a.vibration]) out.vibrationPattern = HA_VIBRATION_PATTERNS[a.vibration];
  return out;
}

/**
 * The HA companion-app call for an intent: `{title, message, data}`. `data`
 * carries the rich presentation and push actions translated to the companion
 * app's keys (tag, group, alert_once, ttl, priority, channel, importance, image,
 * clickAction, actions with authenticationRequired / textInput / URI). Legacy
 * `metadata.pushData` keys the model does not hold pass through underneath.
 * Paths become absolute through `publicUrl(path)`; without it, image and links
 * are dropped (the companion app cannot open a relative path).
 */
export function toHaNotifyData(intent, { publicUrl } = {}) {
  const p = intent.presentation instanceof NotificationPresentation ? intent.presentation
    : NotificationPresentation.fromPushData(intent.metadata?.pushData);
  const abs = path => (path && typeof publicUrl === 'function' ? publicUrl(path) : null);
  const t = {};
  if (p.ttlSeconds !== null) t.ttl = p.ttlSeconds;
  if (p.importance === 'high') t.priority = 'high';
  if (p.tag) t.tag = p.tag;
  if (p.group) t.group = p.group;
  if (p.alertOnce) t.alert_once = true;
  if (p.channel) t.channel = p.channel;
  if (p.importance !== 'default') t.importance = p.importance;
  if (abs(p.imageUrl)) t.image = abs(p.imageUrl);
  if (abs(p.deepLink)) t.clickAction = abs(p.deepLink);
  const pushActions = (intent.actions || []).filter(a => a instanceof NotificationAction);
  const actions = pushActions.map((a) => {
    if (a.kind === 'open') return abs(a.deepLink) ? { action: 'URI', title: a.label, uri: abs(a.deepLink) } : null;
    const out = { action: a.id, title: a.label };
    if (a.requiresUnlock) out.authenticationRequired = true;
    if (a.kind === 'reply') out.behavior = 'textInput';
    return out;
  }).filter(Boolean);
  if (actions.length) t.actions = actions;
  const attention = haAttention(attentionOf(intent, p));
  Object.assign(t, attention);
  const legacy = intent.metadata?.pushData && typeof intent.metadata.pushData === 'object' ? intent.metadata.pushData : null;
  // A producer that composed the companion-app block itself gets it verbatim:
  // the presentation derived from it adds nothing (no priority, no rewritten
  // clickAction). Only push actions are translated on top.
  const { actions: legacyActions, ...legacyRest } = legacy ?? {};
  // Push actions replace the block's own, even when none of them could be translated.
  const shownActions = pushActions.length ? t.actions : legacyActions;
  const data = legacy ? { ...legacyRest, ...(shownActions ? { actions: shownActions } : {}), ...attention } : t;
  return { title: intent.title, message: intent.body, ...(Object.keys(data).length ? { data } : {}) };
}

/**
 * Push notification adapter backed by Home Assistant.
 * Delivers via HA's notify integration (mobile app push), calling
 * notify.<service> with the intent title/body.
 */
export class PushNotificationAdapter {
  #haGateway;
  #resolveNotifyService;
  #publicUrl;
  #logger;

  get channel() { return 'push'; }

  /**
   * @param {Object} deps
   * @param {Object} [deps.haGateway] - HomeAssistantAdapter-compatible gateway
   *   exposing callService(domain, service, data)
   * @param {Function} [deps.resolveNotifyService] - username -> HA notify service
   *   name (e.g. 'mobile_app_kc_phone'), or null when the user has none configured
   * @param {Object} [deps.logger]
   */
  constructor({ haGateway, resolveNotifyService, publicUrl, logger } = {}) {
    this.#haGateway = haGateway;
    this.#publicUrl = publicUrl;
    this.#resolveNotifyService = resolveNotifyService;
    this.#logger = logger;
  }

  async send(intent) {
    if (!this.#haGateway) {
      return { delivered: false, error: 'home assistant gateway not configured' };
    }

    const username = intent.recipient?.username || intent.metadata?.username;
    // A producer that names its own HA target (from its config) keeps reaching
    // exactly that phone; otherwise the recipient's profile names it.
    const service = intent.metadata?.haNotifyService || (username ? this.#resolveNotifyService?.(username) : null);
    if (!service) {
      return { delivered: false, error: `no HA notify service for user "${username}"` };
    }

    try {
      const response=await this.#haGateway.callService('notify', service, toHaNotifyData(intent, { publicUrl: this.#publicUrl }));
      if(response?.ok===false)return {accepted:false,delivered:false,error:'Home Assistant rejected notification'};
      this.#logger?.info?.('notification.push.sent', { username, service, category: intent.category });
      const asked = attentionOf(intent, intent.presentation || NotificationPresentation.fromPushData(intent.metadata?.pushData));
      if (asked.isLoud) {
        this.#logger?.info?.('notification.push.attention-lowered', { id: intent.id ?? null, username, requested: asked.level, rendered: 'heads-up' });
      }
      return { ...(intent.metadata?.deliveryRequired==='push'?{accepted:true,delivered:null}:{delivered:true}), channelId: `ha-${service}` };
    } catch (error) {
      this.#logger?.warn?.('notification.push.failed', { username, service, error: error.message });
      return { delivered: false, error: error.message };
    }
  }
}
