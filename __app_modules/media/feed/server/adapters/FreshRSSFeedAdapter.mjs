/**
 * FreshRSSFeedAdapter
 *
 * Wraps FreshRSS Google Reader API for structured feed access.
 * Authenticates per-user via API key from the user's freshrss credential.
 *
 * GReader API base: /api/greader.php/reader/api/0/
 *
 * @module adapters/feed
 */

import { sanitizeFeedHtml } from "./htmlSanitizer.mjs";
import { webLink } from '../../shared/webLink.mjs';

const GREADER_BASE = '/api/greader.php/reader/api/0';

// Reader stores the GReader tag directly. Scroll adds its source prefix.
export function readerItemId(value) {
  if (typeof value !== 'string') return null;
  return /^(?:freshrss:)?(tag:google\.com,2005:reader\/item\/[a-fA-F0-9]{1,16})$/.exec(value)?.[1] || null;
}

function normalizeItem(item) {
  let content = '';
  let preview = '';
  for (const field of [item.content, item.summary]) {
    const html = sanitizeFeedHtml(field?.content ?? field);
    if (!html) continue;
    // sanitize-html has already decoded entities and escaped the text nodes.
    // Decode only the remaining HTML escapes, once, after removing markup.
    const lead = html.replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 200);
    content ||= html;
    if (lead) {
      content = html;
      preview = lead;
      break;
    }
  }
  const categories = item.categories || [];
  return {
    id: item.id,
    source: 'freshrss',
    title: item.title,
    content,
    preview,
    link: webLink(item.canonical?.[0]?.href || item.alternate?.[0]?.href) || '',
    published: item.published ? new Date(item.published * 1000) : null,
    author: item.author || null,
    feedTitle: item.origin?.title || null,
    feedId: item.origin?.streamId || null,
    categories,
    tags: categories.filter(category => category.includes('/label/')).map(category => category.split('/label/').pop()),
    isRead: categories.some(tag => tag.endsWith('/state/com.google/read')),
  };
}

export class FreshRSSFeedAdapter {
  #freshrssHost;
  #configService;
  #fetchFn;
  #logger;

  /**
   * @param {Object} config
   * @param {string} config.freshrssHost - FreshRSS server URL
   * @param {Object} config.configService - ConfigService, the user's freshrss credential
   * @param {Function} [config.fetchFn] - fetch implementation (for testing)
   * @param {Object} [config.logger]
   */
  constructor({ freshrssHost, configService, fetchFn, logger = console }) {
    this.#freshrssHost = freshrssHost;
    this.#configService = configService;
    this.#fetchFn = fetchFn || globalThis.fetch;
    this.#logger = logger;
  }

  /**
   * Get API key for user
   * @private
   */
  #getApiKey(username) {
    const auth = this.#configService.getUserAuth('freshrss', username);
    if (!auth?.key) throw new Error('FreshRSS API key not configured');
    return auth.key;
  }

  /**
   * Make authenticated GReader API request
   * @private
   */
  async #greaderRequest(path, username, options = {}) {
    const apiKey = this.#getApiKey(username);
    const url = `${this.#freshrssHost}${GREADER_BASE}${path}`;
    const response = await this.#fetchFn(url, {
      ...options,
      headers: {
        'Authorization': `GoogleLogin auth=${apiKey}`,
        ...options.headers,
      },
    });
    if (!response.ok) {
      throw new Error(`FreshRSS API error: ${response.status}`);
    }
    if (path === '/edit-tag') {
      // GReader acknowledges successful tag edits with plain text.
      if ((await response.text()).trim() !== 'OK') throw new Error('FreshRSS tag edit was not acknowledged');
      return;
    }
    return response.json();
  }

  /**
   * Get categories/folders
   * @param {string} username
   * @returns {Promise<Array<{ id, type }>>}
   */
  async getCategories(username) {
    const data = await this.#greaderRequest('/tag/list?output=json', username);
    return data.tags || [];
  }

  /**
   * Get subscribed feeds
   * @param {string} username
   * @returns {Promise<Array<{ id, title, categories, url }>>}
   */
  async getFeeds(username) {
    const data = await this.#greaderRequest('/subscription/list?output=json', username);
    return data.subscriptions || [];
  }

  /**
   * Get items for a feed/category stream
   * @param {string} streamId - e.g., 'feed/1' or 'user/-/label/Tech'
   * @param {string} username
   * @param {Object} [options] - { count, continuation, excludeRead, signal }
   * @returns {Promise<{ items: Array, continuation: string|null }>}
   */
  async getItems(streamId, username, options = {}) {
    const count = options.count || 50;
    const exclude = options.excludeRead ? '&xt=user/-/state/com.google/read' : '';
    const cont = options.continuation ? `&c=${encodeURIComponent(options.continuation)}` : '';
    const path = `/stream/contents/${encodeURIComponent(streamId)}?output=json&n=${count}${exclude}${cont}`;

    const data = await this.#greaderRequest(path, username, { signal: options.signal });

    const items = (data.items || []).map(normalizeItem);
    return { items, continuation: data.continuation || null };
  }

  readerItemId(value) { return readerItemId(value); }

  async getItemsByIds(ids, username) {
    const requested = new Set(ids.map(readerItemId).filter(Boolean));
    if (!requested.size) return [];
    if (requested.size > 100) throw new RangeError('FreshRSS lookup exceeds one search page');
    const body = new URLSearchParams();
    for (const id of requested) body.append('i', id);
    const data = await this.#greaderRequest('/stream/items/contents?output=json', username, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(2000),
    });
    if (!Array.isArray(data?.items)) throw new Error('Invalid FreshRSS item response');
    return data.items.filter(item => requested.has(item?.id)).map(normalizeItem);
  }

  /**
   * Whether this adapter actually persists read-state. Always true here —
   * markRead calls the FreshRSS GReader edit-tag endpoint.
   * @returns {boolean}
   */
  get supportsMarkRead() { return true; }

  /**
   * Mark items as read
   * @param {string[]} feedItemIds - GReader item IDs
   * @param {string} username
   */
  async markRead(feedItemIds, username) {
    const body = new URLSearchParams();
    body.append('a', 'user/-/state/com.google/read');
    for (const id of feedItemIds) {
      body.append('i', id);
    }

    await this.#greaderRequest('/edit-tag', username, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  }

  /**
   * Mark items as unread
   * @param {string[]} feedItemIds
   * @param {string} username
   */
  async markUnread(feedItemIds, username) {
    const body = new URLSearchParams();
    body.append('r', 'user/-/state/com.google/read');
    for (const id of feedItemIds) {
      body.append('i', id);
    }

    await this.#greaderRequest('/edit-tag', username, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  }
}

export default FreshRSSFeedAdapter;
