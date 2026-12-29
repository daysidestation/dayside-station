/**
 * ShareRouter — one way in for anything shared from the phone. It finds the
 * URL in the shared text and hands it to the first handler that takes it.
 *
 * A handler (registered by the app that owns that kind of thing):
 *   kind                         'media', ... (logs only; each answer names its own kind)
 *   matches(url) -> boolean
 *   holds(url, { features }) -> Promise<boolean>    (optional) whether a link it takes has something to play;
 *                                a handler without it answers for every link it matches
 *   accept({ url, page, target, username, inputId, origin? }) -> summary | Promise<summary>   (returns at once;
 *                                work runs on; page: the link that was shared, when url is an id sent with it; origin: who asked, for a link played from the household site)
 *   status(jobId) -> object|null (or a Promise)     (optional)
 *   media(jobId) -> opaque media resource|null      (optional)
 *   thumbnail(jobId) -> { contentType, body }|null  (optional)
 *   retry(jobId, { target }) -> { ok, summary }|{ ok: false, reason }|null  (optional)
 *
 * A share made more than `maxAgeMs` ago (the phone's recorded time; a share
 * queued while the phone was offline) is refused: a video that starts on a
 * screen hours after it was shared is a surprise, not a share.
 *
 * The router knows no service by name: which links a handler takes is the
 * handler's (and, below it, its adapters') business.
 *
 * Reference: __docs/reference/core/share.md
 */
import { sharedUrlIn, redactUrls, stripTrackingParams } from '../domain/sharePolicy.mjs';

/** What a destination is handed: tracking parameters shed once, the rest of a link exactly as shared. */
function sharedText(text) {
  const clean = stripTrackingParams(text);
  return { text: clean, url: sharedUrlIn(clean) ?? null };
}

/** Shares older than this are refused (the phone queued them while offline). */
export const SHARE_MAX_AGE_MS = 10 * 60_000;

/** The choices after the one that was taken go with it: if it will not play on the screen, they are next. */
function withOthers(details, { address, others }) {
  // A shared link itself is the last choice: nothing comes after it.
  const web = /^https?:/i.test(address) ? [] : others.filter((id) => /^(url:)?https?:/i.test(id)).map((id) => (/^url:/i.test(id) ? id : `url:${id}`));
  return details || web.length ? { details: { ...details, ...(web.length && { others: web }) } } : {};
}

export class ShareRouter {
  #handlers; #logger; #clock; #maxAgeMs; #gateway;

  constructor({ handlers = [], gateway = null, logger = console, clock = Date.now, maxAgeMs = SHARE_MAX_AGE_MS } = {}) {
    for (const h of handlers) {
      if (typeof h?.matches !== 'function' || typeof h?.accept !== 'function') throw new Error('share handler needs matches and accept');
    }
    this.#handlers = handlers;
    this.#logger = logger;
    this.#clock = clock;
    this.#maxAgeMs = maxAgeMs;
    this.#gateway = gateway;
  }

  /** The destinations for what nothing can cast (a ShareGateway), or null. */
  get gateway() { return this.#gateway; }

  /**
   * @param {Date|null} [input.capturedAt] - when the phone captured the share, when believed
   * @param {object|null} [input.origin] - who asked for the load, when not a phone's share (the household site)
   * `target` is a screen, `phone`, or a destination id of the gateway (`journal`): a destination
   * takes the shared text verbatim whatever it is; a screen takes only what a handler casts.
   * @param {string[]} [input.play] - content ids to try, in order, before the link itself
   * @param {object|null} [input.details] - the title, cover, author and length the client read from the page
   * @param {number|null} [input.startSeconds] - where the page it was shared from had got to
   * @returns {Promise<{ routed: true, summary: object }|{ routed: false, reason: 'not_castable'|'stale'|'unavailable'|'unknown_user' }>}
   */
  async route({ text, target, username, capturedAt = null, inputId = null, origin = null, features = [], play = [], startSeconds = null, details = null }) {
    // A screen refuses a share made long ago (it would start as a surprise); a destination takes it at
    // its own age limit, a note having none.
    const isDestination = Boolean(this.#gateway?.has(target));
    const maxAge = isDestination ? this.#gateway.maxAgeMs(target) : this.#maxAgeMs;
    if (maxAge != null && capturedAt instanceof Date && this.#clock() - capturedAt.getTime() > maxAge) {
      this.#logger.info?.('share.stale', { target, ageS: Math.round((this.#clock() - capturedAt.getTime()) / 1000) });
      return { routed: false, reason: 'stale' };
    }
    const url = sharedUrlIn(text);
    if (isDestination) return this.#deliver(target, sharedText(text), { username, inputId, capturedAt });
    const found = url ? await this.#find(url, play, features) : null;
    if (!found) {
      // The host only: the rest of a shared link can say who or what it is about.
      let host = null;
      try { host = url ? new URL(url).hostname : null; } catch { /* not reached: sharedUrlIn parsed it */ }
      this.#logger.info?.('share.unrouted', { host });
      return { routed: false, reason: 'not_castable' };
    }
    const summary = await found.handler.accept({ url: found.address, ...(found.address !== url && { page: url }), target, username, inputId, features, ...(startSeconds && { startSeconds }), ...(origin ? { origin } : {}), ...withOthers(details, found) });
    this.#logger.info?.('share.routed', { kind: found.handler.kind, target });
    return { routed: true, summary };
  }

  /** Shared text (already shed of tracking parameters, see sharedText) to a destination (the Journal). */
  async #deliver(target, shared, { username, inputId, capturedAt }) {
    const delivered = await this.#gateway.deliver(target, shared, { username, inputId, capturedAt });
    if (!delivered?.ok) return { routed: false, reason: delivered?.reason ?? 'unavailable', ...(delivered?.retryAfterSeconds && { retryAfterSeconds: delivered.retryAfterSeconds }) };
    const { ok, reason, ...rest } = delivered;
    this.#logger.info?.('share.routed', { kind: target, target });
    return { routed: true, summary: { kind: target, ok: true, ...rest } };
  }

  /**
   * What a share plays: the first of the ids sent with it, then its own address, that a handler has
   * something for. `missed`: how many ids were sent, when none of them played. One of them playing is no miss:
   * a site may keep films in one place and songs in another, and each choice is there for its own kind.
   */
  async #find(url, play = [], features = []) {
    for (const [missed, address] of [...play, url].entries()) {
      for (const handler of this.#handlers) {
        if (handler.matches(address) && await (handler.holds?.(address, { features }) ?? true)) return { handler, address, missed: missed === play.length ? missed : 0, others: [...play, url].slice(missed + 1) };
      }
      if (missed < play.length) this.#logger.info?.('share.play.missed', { site: new URL(url).hostname, rule: missed, source: address.split(':')[0] });
    }
    return null;
  }

  /**
   * What a URL would be, for the share sheet: the first handler that takes it
   * describes it (handler.preview(url)); nothing is fetched or started.
   * @returns {Promise<object|null>} null when no handler takes the URL; `{ castable: true }` (no kind: no
   *   client draws a card for it) when a handler takes it but cannot describe it
   */
  async preview(url, { features = [], play = [], details = null } = {}) {
    const found = await this.#find(url, play, features);
    if (!found) return null;
    const { handler } = found;
    let described = null;
    try { described = await handler.preview?.(found.address, { features, ...(details && { details }) }); } catch (error) {
      this.#logger.warn?.('share.preview.failed', { kind: handler.kind, error: redactUrls(error.message) });
    }
    // The handler's own kind is for logs: a client reads only an answer's kind.
    return { ...(described || { castable: true }), ...(found.missed && { missed: found.missed }) };
  }

  /**
   * Try a started share again for the same or another target (handler.retry).
   * @returns {Promise<{ ok: true, summary: object }|{ ok: false, reason: string }|null>} null when no handler knows the job
   */
  async retry(jobId, { target = null } = {}) {
    for (const h of this.#handlers) {
      const r = await h.retry?.(jobId, { target });
      if (r) return r;
    }
    return null;
  }

  async status(jobId) {
    for (const h of this.#handlers) {
      const s = await h.status?.(jobId);
      if (s) return s;
    }
    return null;
  }

  /** A shared playlist's items (title, still, length, job state), or null. */
  playlistStatus(playlistId) {
    for (const h of this.#handlers) {
      const s = h.playlistStatus?.(playlistId);
      if (s) return s;
    }
    return null;
  }

  /**
   * The item a playlist's queue reached: its job exists now (and the next item's); null for an unknown or replaced
   * playlist. `options.contentId`: the item's own id as the screen shows it (the item is found by its video).
   */
  playlistItem(playlistId, index, options = undefined) {
    for (const h of this.#handlers) {
      const r = options ? h.playlistItem?.(playlistId, index, options) : h.playlistItem?.(playlistId, index);
      if (r) return r;
    }
    return null;
  }

  /** The job an item already has, without creating one (read-only routes). */
  playlistItemJobId(playlistId, index) {
    for (const h of this.#handlers) {
      const id = h.playlistItemJobId?.(playlistId, index);
      if (id) return id;
    }
    return null;
  }

  /** A playlist item's still through the relay, or null. */
  async playlistThumbnail(playlistId, index) {
    for (const h of this.#handlers) {
      const t = await h.playlistThumbnail?.(playlistId, index);
      if (t) return t;
    }
    return null;
  }

  /** The job's own thumbnail as { contentType, body }, or null. */
  async thumbnail(jobId) {
    for (const h of this.#handlers) {
      const t = await h.thumbnail?.(jobId);
      if (t) return t;
    }
    return null;
  }

  async media(jobId) {
    for (const h of this.#handlers) {
      const m = await h.media?.(jobId);
      if (m) return m;
    }
    return null;
  }
}

export default ShareRouter;
