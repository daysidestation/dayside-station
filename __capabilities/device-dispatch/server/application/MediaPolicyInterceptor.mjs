/**
 * MediaPolicyInterceptor — a content interceptor that refuses a trigger's
 * content before anything wakes, when the reader asks for it.
 *
 * Policy applies to direct dials. Listed codes are household bindings and
 * skip policy, but supported sources are checked for existence when the
 * handset is waiting for a content-found cue.
 *
 * For a direct dial, the item must exist, and when the reader declares a
 * `media_policy` it must also be inside it (MediaPolicyGate). A reader with
 * neither a direct source nor a media policy has only configured shortcuts.
 *
 * FAILS CLOSED. A reader that declared a policy gets a refusal when the item
 * cannot be looked up or the lookup throws, never "play it anyway". Without
 * this, a mistyped number woke the bedroom bulb speaker, and its light, for
 * content that did not exist (2026-12-04).
 *
 * A refusal is a claim (`claimed: true, refused: true`): the content handler
 * returns it and nothing is dispatched.
 *
 * Layer: APPLICATION. Its collaborators are injected:
 *   readerFor(location) -> { media_policy? } | null
 *   lookupItem(contentId) -> item | null (missing) | undefined (cannot ask)
 *   lookupShortcut(contentId) -> item | null (missing) | undefined (unsupported)
 *   gate.decide(item, policy) -> { effect, reason }
 *
 * @module applications/trigger/MediaPolicyInterceptor
 */
export class MediaPolicyInterceptor {
  #readerFor; #lookupItem; #lookupShortcut; #gate; #logger;

  constructor({ readerFor, lookupItem, lookupShortcut, gate = null, logger = console } = {}) {
    if (typeof readerFor !== 'function') throw new Error('MediaPolicyInterceptor requires readerFor');
    if (typeof lookupItem !== 'function') throw new Error('MediaPolicyInterceptor requires lookupItem');
    this.#readerFor = readerFor;
    this.#lookupItem = lookupItem;
    this.#lookupShortcut = lookupShortcut;
    this.#gate = gate;
    this.#logger = logger;
  }

  get checksDirectPhoneContent() { return true; }

  async claim(response, markContentFound) {
    if (!response?.phoneContentSource) return null;
    const direct = response.phoneContentSource === 'direct';
    if (!direct && (!markContentFound || !this.#lookupShortcut)) return null;

    const location = response.location ?? null;
    const reader = direct && location ? this.#readerFor(location) : null;
    const policy = reader?.media_policy ?? null;

    const contentId = response?.expression?.contentId ?? null;
    const refuse = (reason, extra = {}) => {
      this.#log('warn', 'trigger.media-policy.refused', { location, contentId, reason, ...extra });
      return { claimed: true, refused: true, by: 'media-policy', reason, ok: false };
    };

    let item;
    try {
      item = direct ? await this.#lookupItem(contentId) : await this.#lookupShortcut(contentId);
    } catch (err) {
      return refuse('lookup_failed', { error: err?.message ?? String(err) });
    }
    if (item === null) return refuse('not_found');
    if (item === undefined) return refuse('cannot_check');

    if (policy) {
      if (!this.#gate?.decide) return refuse('no_policy_gate');
      let decision;
      try {
        decision = await this.#gate.decide(item, policy);
      } catch (err) {
        return refuse('policy_failed', { error: err?.message ?? String(err) });
      }
      if (decision?.effect !== 'allow') return refuse('not_allowed', { policyReason: decision?.reason ?? null });
      this.#log('info', 'trigger.media-policy.allowed', { location, contentId, by: decision.reason, title: item.title ?? null });
    }
    markContentFound?.();
    return null;
  }

  #log(level, event, data) {
    try { this.#logger?.[level]?.(event, data); } catch { /* the tap outranks the log line */ }
  }
}

export default MediaPolicyInterceptor;
