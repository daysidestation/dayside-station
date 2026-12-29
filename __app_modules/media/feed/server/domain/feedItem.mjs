import crypto from 'node:crypto';

const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'dclid', 'mc_cid', 'mc_eid', 'ref', 'ref_src',
]);

export function canonicalizeFeedUrl(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_') || TRACKING_PARAMS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    }
    url.searchParams.sort();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString();
  } catch {
    return null;
  }
}

export function feedStateKey(item = {}) {
  const url = canonicalizeFeedUrl(
    item.url || item.link || item.canonical?.[0]?.href || item.alternate?.[0]?.href,
  );
  const identity = url || `${item.sourceType || item.source || 'feed'}:${item.sourceId || item.id || ''}`;
  return `feed:${crypto.createHash('sha256').update(identity).digest('hex').slice(0, 32)}`;
}

function normalizeImage(item) {
  const value = item.image;
  if (!value && !item.imageUrl) return null;
  if (typeof value === 'object') return value;
  return {
    url: value || item.imageUrl,
    width: item.imageWidth || null,
    height: item.imageHeight || null,
    alt: item.imageAlt || '',
  };
}

/**
 * What an item may carry besides the fields every item has. Anything else a
 * source sends stops here: a new field is added to this list on purpose.
 */
const OPTIONAL_FIELDS = [
  // Text: an article's own, and what a card or a headline shows.
  'content', 'html', 'body', 'description', 'desc', 'subtitle', 'excerpt',
  // Where it came from.
  'sourceType', 'sourceId', 'sourceLabel', 'sourceRefs', 'sourceLinks', 'feedId', 'feedTitle', 'feedUrl', 'iconUrl',
  // Pictures.
  'imageUrl', 'imageWidth', 'imageHeight', 'imageAlt', 'thumbnail',
  // Playing it.
  'contentId', 'type', 'mediaType', 'format', 'duration', 'terms',
  // Ranking and details of one source.
  'priority', 'expiresAt', 'stale', 'meta',
];

function optionalFields(item) {
  return Object.fromEntries(OPTIONAL_FIELDS.filter(name => item[name] !== undefined).map(name => [name, item[name]]));
}

/** The ID a player can open, or null. A `playable` mark alone names nothing to play. */
function playableId(item, sourceType) {
  if (item.contentId) return item.contentId;
  if (!item.meta?.playable) return null;
  const id = String(item.id || '');
  return item.meta.youtubeId || item.meta.videoId || (id.startsWith(`${sourceType}:`) && id.length > sourceType.length + 1 ? id : null);
}

export function normalizeFeedItem(item = {}, { origin = 'scroll', state = null, nowMs } = {}) {
  if (!Number.isFinite(nowMs)) throw new Error('nowMs is required to normalize a feed item');
  const nowIso = new Date(nowMs).toISOString();
  const url = canonicalizeFeedUrl(
    item.url || item.link || item.canonical?.[0]?.href || item.alternate?.[0]?.href,
  );
  const sourceType = item.sourceType || item.source || (origin === 'reader' ? 'feed' : (String(item.id || '').split(':')[0] || 'feed'));
  const normalizedState = state || item.state || {
    isRead: !!item.isRead,
    isSaved: false,
    isArchived: false,
    readAt: item.isRead ? nowIso : null,
    savedAt: null,
    archivedAt: null,
    syncStatus: 'synced',
  };

  return {
    ...optionalFields(item),
    id: String(item.id || `${sourceType}:${url || item.title || nowMs}`),
    stateKey: item.stateKey || feedStateKey({ ...item, url, sourceType }),
    title: item.title || 'Untitled',
    summary: item.summary || item.preview || item.description || '',
    url,
    publishedAt: item.publishedAt || item.published || item.timestamp || null,
    author: item.author || null,
    tags: Array.isArray(item.tags) ? item.tags : [],
    tier: item.tier || null,
    contentType: item.contentType || 'article',
    source: sourceType,
    sourceInfo: {
      id: item.sourceInfo?.id || item.sourceId || item.feedId || sourceType,
      type: item.sourceInfo?.type || sourceType,
      label: item.sourceInfo?.label || item.sourceLabel || item.feedTitle || item.meta?.sourceName || sourceType,
      iconUrl: item.sourceInfo?.iconUrl || item.iconUrl || null,
    },
    image: typeof item.image === 'string' ? item.image : (item.image?.url || item.imageUrl || null),
    imageInfo: normalizeImage(item),
    origins: [...new Set([...(item.origins || []), origin])],
    state: normalizedState,
    capabilities: {
      markRead: true,
      markUnread: true,
      save: true,
      archive: true,
      openOriginal: !!url,
      readerView: !!url,
      play: !!playableId(item, sourceType),
    },
    // Transitional aliases used by existing Feed components.
    link: item.link || url,
    published: item.published || item.publishedAt || item.timestamp || null,
    timestamp: item.timestamp || item.publishedAt || item.published || null,
    preview: item.preview || item.summary || item.description || '',
    isRead: normalizedState.isRead,
  };
}

export function defaultFeedItemState() {
  return {
    isRead: false,
    isSaved: false,
    isArchived: false,
    readAt: null,
    savedAt: null,
    archivedAt: null,
    syncStatus: 'synced',
  };
}

/** A local state override wins; otherwise retain the read flag stored with history. */
export function effectiveFeedItemState(item, override = null, nowMs, sourcePreferences = {}) {
  const state = override
    ? { ...defaultFeedItemState(), ...override }
    : { ...defaultFeedItemState(), isRead: item?.isRead === true };
  // Expiration is a view of Reader state. Never write it to the user's overrides.
  if (!item?.origins?.includes('reader') || state.isSaved || state.isArchived || state.unarchivedAt) return state;
  const date = item.publishedAt ?? item.published ?? item.timestamp;
  if (date == null || !Number.isFinite(nowMs)) return state;
  const feedId = item.feedId || item.sourceInfo?.id;
  const days = sourcePreferences?.['reader:' + feedId] === 'more' ? 7 : 3;
  const expiresAt = new Date(date).getTime() + days * 86400000;
  if (nowMs > expiresAt) {
    state.isArchived = true;
    state.archivedAt = new Date(expiresAt).toISOString();
  }
  return state;
}

export function applyFeedStateAction(previous, action, now) {
  if (!now) throw new Error('now is required to apply a feed state action');
  const next = { ...defaultFeedItemState(), ...(previous || {}) };
  if (action === 'read') { next.isRead = true; next.readAt = now; }
  else if (action === 'unread') { next.isRead = false; next.readAt = null; }
  else if (action === 'save') { next.isSaved = true; next.savedAt = now; }
  else if (action === 'unsave') { next.isSaved = false; next.savedAt = null; }
  else if (action === 'archive') { next.isArchived = true; next.archivedAt = now; delete next.unarchivedAt; }
  else if (action === 'unarchive') { next.isArchived = false; next.archivedAt = null; next.unarchivedAt = now; }
  else throw new Error(`Unsupported feed state action: ${action}`);
  next.updatedAt = now;
  return next;
}
