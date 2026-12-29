import { Item, PlayableItem, ListableItem } from "../../../../../../__capabilities/content-catalog/server/items.mjs";
import { YouTubeVideoId } from "../../../../../../__capabilities/content-catalog/server/domain/value-objects/YouTubeVideoId.mjs";
import { encodeStreamUrl } from "../../../../../../__capabilities/playback/server/domain/streamUrlCodec.mjs";
import { wholeMediaTimeline } from "../../../../../../__capabilities/content-catalog/server/items.mjs";
import { normalizePlaybackQuality } from '#shared/contracts/media/playbackQuality.mjs';
import { muxedRung, pickYouTubeRung, youtubeDashManifest, youtubeQualityOptions } from './youtubeFormats.mjs';

/** The household's stream proxy for a remote URL (publicResourceUrl's `stream-proxy`). */
const proxyStreamUrl = (src, profile = null) => {
  const query = new URLSearchParams({ src });
  if (profile) query.set('profile', profile);
  return `/api/v1/proxy/stream?${query.toString()}`;
};
const DASH_MIME = 'application/dash+xml';

/**
 * The manifest leaf of a video that plays as DASH at `auto`: the neutral stream request
 * whose path ends in `.mpd`, so a player that infers the transport from the URL (the
 * phone's ExoPlayer, the screen's `fetchMediaInfo`) opens it as DASH.
 */
const MANIFEST_LEAF = 'manifest.mpd';
const autoDashUrl = (videoId) => `/api/v1/stream/youtube:${videoId}/${MANIFEST_LEAF}`;

/** The video id of `youtube:<id>` / `<id>` / `<id>/manifest.mpd`, or null for a list or anything malformed. */
function videoIdOf(id) {
  if (youtubeListRef(id)) return null;
  const raw = String(id ?? '').replace(/^youtube:/, '').trim().replace(new RegExp(`/${MANIFEST_LEAF.replace('.', '\\.')}$`), '');
  try { return new YouTubeVideoId(raw).value; } catch { return null; }
}

/** The strategies whose resolved stream has a quality ladder (not a fetched file or the embed). */
const LADDER_STRATEGIES = new Set(['piped', 'ytdlp']);
/** A video that has no muxed stream and plays `auto` as a DASH rung. */
const isAutoDash = (item) => item?.metadata?.autoDash === true && LADDER_STRATEGIES.has(item?.metadata?.strategy);
const hasLadder = (item) => (item?.mediaUrl?.kind === 'stream-proxy' || isAutoDash(item))
  && LADDER_STRATEGIES.has(item?.metadata?.strategy) && item?.isLive !== true && item?.metadata?.live !== true;

/**
 * A playlist worth playing: a person's list (`PL…`) or an album (`OLAK5uy_…`). Mixes and radio
 * (`RD…`), the "uploads" and "auto" lists (`UL…`, `UU…`), liked, watch-later and the rest are
 * generated for the viewer and endless: they are never a list here.
 */
export const isRealPlaylistId = (id) => /^(?:PL|OLAK5uy_)[A-Za-z0-9_-]{10,60}$/.test(String(id ?? ''));

/**
 * A channel's newest videos, as a list of our own naming: `channel-<handle>` for `/@handle`, or the
 * `UC…` id itself for `/channel/UC…`. YouTube's own "uploads" list id is not in a handle's address.
 */
const CHANNEL_LIST = /^(?:channel-([A-Za-z0-9._-]{3,30})|(UC[A-Za-z0-9_-]{22}))$/;
export const isYouTubeListId = (id) => isRealPlaylistId(id) || CHANNEL_LIST.test(String(id ?? ''));

/** The page a list is read from. Built from the checked id, never from the shared address. */
export function youtubeListUrl(listId) {
  if (isRealPlaylistId(listId)) return `https://www.youtube.com/playlist?list=${listId}`;
  const [, handle, channel] = CHANNEL_LIST.exec(String(listId ?? '')) ?? [];
  if (handle) return `https://www.youtube.com/@${handle}/videos`;
  return channel ? `https://www.youtube.com/channel/${channel}/videos` : null;
}

/** `youtube:list/<listId>`, or `youtube:list/<listId>/<videoId>` for the list from that video on. */
export function youtubeListContentId(listId, fromVideoId = null) {
  if (!isYouTubeListId(listId)) return null;
  return fromVideoId ? `youtube:list/${listId}/${fromVideoId}` : `youtube:list/${listId}`;
}

const LIST_REF = /^(?:youtube:)?list\/([A-Za-z0-9._-]+)(?:\/([A-Za-z0-9_-]{11}))?$/;

/** The list an id names (`[youtube:]list/<listId>[/<videoId>]`; the gateway hands the local id), or null. */
export function youtubeListRef(id) {
  const m = LIST_REF.exec(String(id ?? '').trim());
  if (!m || !isYouTubeListId(m[1])) return null;
  return { listId: m[1], from: m[2] ?? null };
}

/** A list plays at most this many items (a shared playlist's own cap). */
const LIST_MAX_ITEMS = 50;

/**
 * `youtube:<videoId>` content source — an anti-corruption layer that turns a
 * YouTube video id into a playable Item via a strategy cascade:
 *
 *   0. local   — the video's fetched file, when a share fetched it and it is still on
 *                disk (`localFiles.find`: the share's file index). A lookup only: playing
 *                `youtube:<id>` never starts a download
 *   1. Piped   — fast, cached, circuit-broken direct stream URL (proxied)
 *   2. stream  — delegate to StreamAdapter (yt-dlp) for the canonical watch URL
 *   3. iframe  — embed fallback (webview)
 *
 * `youtube:list/<listId>` (or `youtube:list/<listId>/<videoId>`: the list from that video
 * on) is a container whose items are `youtube:<videoId>`, read flat (`lists.read`: the
 * same read and cache a share uses), in the list's own order (`preserveOrder`: never reordered by
 * what was watched) and never resumed from a playhead. `/queue` lists them; `/play` plays the first.
 *
 * The id is a YouTubeVideoId value object (opaque, slash/query-free) so it
 * survives Express path routing where a raw `stream:https://…?v=…` cannot.
 *
 * Reference: __docs/reference/core/share.md (Shares play the video's own id)
 */
export class YouTubeContentSource {
  #piped;
  #stream;
  #ytdlp;
  #logger;
  #localFiles = null;
  #lists = null;

  /**
   * @param {object} [deps]
   * @param {{ find(videoId: string): Promise<{ mediaUrl: string, height?: number|null, title?: string|null, duration?: number|null }|null> }} [deps.localFiles]
   * @param {{ read(listId: string, options: { limit: number }): Promise<{ title, channel, thumbnail, count, items: Array<{ sourceId, title, durationSec, thumbnail }> }|null> }} [deps.lists]
   */
  /**
   * @param {object} [deps.ytdlpLookup] - YouTubeYtDlpLookup: when given, the yt-dlp step runs here
   *   (one cached `yt-dlp -J` that also gives the quality ladder) instead of through `streamAdapter`
   */
  constructor({ pipedAdapter = null, streamAdapter = null, ytdlpLookup = null, localFiles = null, lists = null, logger = console } = {}) {
    this.#piped = pipedAdapter;
    this.#stream = streamAdapter;
    this.#ytdlp = ytdlpLookup?.lookup ? ytdlpLookup : null;
    this.#logger = logger;
    this.attachShare({ localFiles, lists });
  }

  /**
   * The share's file lookup and list reader, wired after boot (the share is composed after the content
   * sources). Either may be absent: without them a video always streams and a list is no item.
   */
  attachShare({ localFiles = null, lists = null } = {}) {
    if (localFiles?.find) this.#localFiles = localFiles;
    if (lists?.read) this.#lists = lists;
  }

  get source() { return 'youtube'; }
  get progressIdentity() { return 'youtube'; }
  get prefixes() { return [{ prefix: 'youtube' }]; }
  getCapabilities(item) { return item?.itemType === 'container' ? ['listable', 'queueable'] : ['playable']; }

  async getItem(id) {
    const list = youtubeListRef(id);
    if (list) return this.#listContainer(list);
    const raw = String(id ?? '').replace(/^youtube:/, '').trim();
    let videoId;
    try {
      videoId = new YouTubeVideoId(raw);
    } catch (e) {
      this.#logger.warn?.('youtube.id.invalid', { id, error: e.message });
      return null;
    }

    return (
      (await this.#fromLocalFile(videoId)) ||
      (await this.#fromPiped(videoId)) ||
      (await this.#fromStream(videoId)) ||
      this.#fromEmbed(videoId)
    );
  }

  /** A fetched file of this video still on disk: played instead of the stream. Only a lookup, never a fetch. */
  async #fromLocalFile(videoId) {
    if (!this.#localFiles) return null;
    let file = null;
    try { file = await this.#localFiles.find(videoId.value); } catch (e) {
      this.#logger.warn?.('youtube.local-file.failed', { videoId: videoId.value, error: e.message });
      return null;
    }
    if (!file?.mediaUrl) return null;
    this.#logger.info?.('stream.resolve.selected', { source: 'youtube', strategy: 'local-file', videoId: videoId.value });
    return this.#buildItem(videoId, {
      mediaUrl: file.mediaUrl,
      mediaType: 'video',
      contentFormat: 'video',
      title: file.title || null,
      thumbnail: null,
      duration: file.duration ?? null,
      extra: {
        localFile: true, mimeType: 'video/mp4',
        fileHeight: Number.isFinite(file.height) && file.height > 0 ? file.height : null,
      },
    });
  }

  async #fromPiped(videoId) {
    if (!this.#piped?.getStreamInfo) return null;
    let info;
    try {
      info = await this.#piped.getStreamInfo(videoId.value, { quality: '360p' });
    } catch (e) {
      this.#logger.warn?.('youtube.piped.threw', { videoId: videoId.value, error: e.message });
      return null;
    }
    // The combined (single-URL) stream plays as it is. Without one (YouTube, 2026, mostly)
    // a video whose picture and sound streams Piped lists plays `auto` as a DASH rung.
    if (!info?.url) return this.#autoDashFromPiped(videoId);

    this.#logger.info?.('stream.resolve.selected', { source: 'youtube', strategy: 'piped', videoId: videoId.value });
    return this.#buildItem(videoId, {
      mediaUrl: { kind: 'stream-proxy', sourceUrl: info.url, profile: null },
      mediaType: 'video',
      contentFormat: 'video',
      title: info.title || null,
      thumbnail: info.thumbnailUrl || null,
      duration: info.duration ?? null,
      extra: { strategy: 'piped' },
    });
  }

  /** Piped listed no combined stream: the video plays as DASH when it has picture and sound. */
  async #autoDashFromPiped(videoId) {
    let ladder = null;
    let meta = null;
    try {
      ladder = await this.#piped.getLadder?.(videoId.value);
      meta = ladder?.rungs.size ? await this.#piped.getVideoMeta?.(videoId.value) : null;
    } catch (e) {
      this.#logger.warn?.('youtube.piped.threw', { videoId: videoId.value, error: e.message });
      return null;
    }
    if (!ladder?.rungs.size || !ladder.audio) return null;
    this.#logger.info?.('stream.resolve.selected', { source: 'youtube', strategy: 'piped', autoDash: true, videoId: videoId.value });
    return this.#autoDashItem(videoId, 'piped', {
      title: meta?.title, thumbnail: meta?.thumbnailUrl, duration: meta?.duration ?? ladder.duration,
    });
  }

  #autoDashItem(videoId, strategy, { title, thumbnail, duration }) {
    return this.#buildItem(videoId, {
      mediaUrl: autoDashUrl(videoId.value),
      mediaType: 'video',
      contentFormat: 'video',
      title: title || null,
      thumbnail: thumbnail || null,
      duration: duration ?? null,
      extra: { strategy, autoDash: true },
    });
  }

  async #fromStream(videoId) {
    if (this.#ytdlp) return this.#fromYtDlp(videoId);
    if (!this.#stream?.getItem) return null;
    const compoundId = `stream:${encodeStreamUrl(videoId.watchUrl)}`;
    const streamItem = await this.#stream.getItem(compoundId);
    if (!streamItem?.mediaUrl) return null;

    this.#logger.info?.('stream.resolve.selected', { source: 'youtube', strategy: 'stream', videoId: videoId.value });
    return this.#buildItem(videoId, {
      mediaUrl: streamItem.mediaUrl,
      mediaType: streamItem.mediaType || 'video',
      contentFormat: streamItem.metadata?.contentFormat || streamItem.mediaType || 'video',
      title: streamItem.title || null,
      thumbnail: streamItem.thumbnail || null,
      duration: streamItem.duration ?? null,
    });
  }

  /**
   * The yt-dlp step through the YouTube lookup: the same playable pick as the stream
   * source's yt-dlp resolver (`pickPlayableFormat`), from a run whose format list is kept
   * for the ladder. Logged as the `stream` strategy, as before.
   */
  async #fromYtDlp(videoId) {
    const info = await this.#ytdlp.lookup(videoId.value);
    if (!info) return null;
    // A single or combined pick plays as it is. Otherwise (no muxed format) the picture and
    // sound play together as DASH when they can; only then the fallback pick, which is
    // never picture-only (pickPlayableFormat).
    if (!info.url || !['single', 'combined'].includes(info.pick ?? 'single')) {
      const ladder = info.isLive === true ? null : await this.#ytdlp.getLadder?.(videoId.value);
      if (ladder?.rungs.size && ladder.audio) {
        this.#logger.info?.('stream.resolve.selected', { source: 'youtube', strategy: 'stream', via: 'ytdlp', autoDash: true, videoId: videoId.value });
        return this.#autoDashItem(videoId, 'ytdlp', { title: info.title, thumbnail: info.thumbnail, duration: info.duration ?? ladder.duration });
      }
      if (!info.url) return null;
    }
    const isHls = /m3u8/i.test(info.protocol || '') || /\.m3u8(\?|#|\/|$)/i.test(info.url);
    const mediaType = isHls ? 'hls_video' : 'video';
    const live = info.isLive === true;
    this.#logger.info?.('stream.resolve.selected', { source: 'youtube', strategy: 'stream', via: 'ytdlp', videoId: videoId.value });
    const item = this.#buildItem(videoId, {
      mediaUrl: { kind: 'stream-proxy', sourceUrl: info.url, profile: null },
      mediaType,
      contentFormat: mediaType,
      title: info.title || null,
      thumbnail: info.thumbnail || null,
      duration: info.duration ?? null,
      extra: { strategy: 'ytdlp', ...(live ? { live: true } : {}) },
    });
    if (live) item.isLive = true;
    return item;
  }

  /** The lookup that holds a resolved item's formats: Piped's or yt-dlp's; null for none. */
  #ladderSource(item) {
    if (!hasLadder(item)) return null;
    return item.metadata.strategy === 'piped' ? this.#piped : this.#ytdlp;
  }

  /** A queue row's ladder from whichever cache has the video; never a lookup. */
  #peekLadder(videoId) {
    return this.#piped?.peekLadder?.(videoId) ?? this.#ytdlp?.peekLadder?.(videoId) ?? null;
  }

  /** The stream with byte ranges a manifest can address (read from its head on the yt-dlp path), or null. */
  async #addressed(stream) {
    if (!stream) return null;
    if (stream.indexProbe !== true) return stream;
    return this.#ytdlp ? this.#ytdlp.indexRanges(stream) : null;
  }

  #fromEmbed(videoId) {
    this.#logger.info?.('stream.resolve.selected', { source: 'youtube', strategy: 'iframe', videoId: videoId.value });
    return this.#buildItem(videoId, {
      mediaUrl: videoId.embedUrl,
      mediaType: 'webview',
      contentFormat: 'webview',
      title: null,
      thumbnail: null,
      duration: null,
    });
  }

  #buildItem(videoId, { mediaUrl, mediaType, contentFormat, title, thumbnail, duration, extra = null }) {
    const item = new Item({
      id: `youtube:${videoId.value}`,
      title: title || videoId.value,
      thumbnail: thumbnail || null,
      metadata: { contentFormat, sourceUrl: videoId.watchUrl, ...(extra || {}) },
    });
    // Item does not whitelist these — assign as own props (read by PlayResponseService):
    item.mediaUrl = mediaUrl;
    item.mediaType = mediaType;
    item.duration = duration ?? null;
    return item;
  }

  /** The list, read flat and cut to the items a share plays; null when it cannot be read (private, removed, no reader). */
  async #readList({ listId, from }) {
    if (!this.#lists) return null;
    let list = null;
    try { list = await this.#lists.read(listId, { limit: LIST_MAX_ITEMS }); } catch (e) {
      this.#logger.warn?.('youtube.list.failed', { listId, error: e.message });
      return null;
    }
    if (!list?.items?.length) return null;
    let items = list.items.slice(0, LIST_MAX_ITEMS);
    if (from) {
      // From that video on; one past the first 50 plays on its own (as a shared playlist's record does).
      const at = items.findIndex((i) => i.sourceId === from);
      items = at >= 0 ? items.slice(at) : [{ sourceId: from, title: null, durationSec: null, thumbnail: null }];
    }
    return { ...list, items };
  }

  async #listContainer(ref) {
    const list = await this.#readList(ref);
    if (!list) return null;
    return new ListableItem({
      id: youtubeListContentId(ref.listId, ref.from), source: 'youtube', title: list.title || 'YouTube playlist',
      itemType: 'container', childCount: list.items.length, mediaType: 'video',
      thumbnail: list.thumbnail || list.items[0]?.thumbnail || null,
      metadata: {
        contentFormat: 'video', channel: list.channel ?? null,
        playlist: { listId: ref.listId, count: list.items.length, total: list.count ?? list.items.length },
      },
    });
  }

  /** The list's items as `youtube:<videoId>` entries (title, length, still from the flat read; no stream resolved). */
  #listEntries(list) {
    return list.items.map((entry) => new PlayableItem({
      id: `youtube:${entry.sourceId}`, source: 'youtube', title: entry.title || entry.sourceId, type: 'video',
      // Not resumable from the list: a list plays each video from its start (a shared playlist always does).
      duration: entry.durationSec ?? null, thumbnail: entry.thumbnail ?? null, resumable: false,
      mediaType: 'video', mediaUrl: null,
      metadata: { contentFormat: 'video', format: 'video', type: 'video' },
    }));
  }

  /**
   * Timeline origins: a resolved stream of the whole video starts at zero; the embed (a web
   * page) has none. A play that asks for a rung, audio only or a resolution cap on a Piped
   * or yt-dlp stream is the neutral stream request instead
   * (`/api/v1/stream/youtube:<id>/manifest.mpd`, a one-rung DASH manifest; PlayResponseService
   * appends the quality), when the video's formats are known (the play's own lookup filled the
   * cache) and can honour it. A video with no muxed stream always is (`autoDash`): `auto` plays
   * the rung pickYouTubeRung decides (at most 720p), said as `qualitySource: 'auto-dash'`.
   * Whole timeline either way.
   */
  describePlayback(item, quality = {}) {
    const timeline = wholeMediaTimeline(item);
    const source = hasLadder(item) ? this.#ladderSource(item) : null;
    const videoId = source ? videoIdOf(item.id) : null;
    if (!videoId) return timeline;
    let asked;
    try { asked = normalizePlaybackQuality(quality ?? {}); } catch { return timeline; }
    const autoDash = isAutoDash(item);
    const pick = pickYouTubeRung(source.peekLadder?.(videoId) ?? null, { ...asked, autoDash });
    const dash = pick.kind === 'rung' || pick.kind === 'audio';
    if (!dash && !autoDash) return timeline;
    // `video` with format `dash_video` and a `.mpd` path: the phone takes a `video` item and
    // infers DASH from the path; the screen's fetchMediaInfo renders a `.mpd` in <dash-video>.
    return {
      mediaUrl: autoDashUrl(videoId), mediaType: 'video', format: 'dash_video',
      ...(autoDash && (pick.auto || !dash) ? { qualitySource: 'auto-dash', ...(pick.auto ? { deliveredQuality: pick.id } : {}) } : {}),
      ...timeline,
    };
  }

  /**
   * What a video announces (spec S5): `auto`, each rung its DASH formats fill (to 1080p),
   * and audio only (`youtubeQualityOptions`). A video resolved through Piped or the yt-dlp
   * lookup reads its formats from the run that resolved it (cached); an unresolved queue row
   * only from a cache, so a 50-video list never costs 50 lookups. A fetched file, a live
   * stream, a yt-dlp stream through the generic stream source and the embed: `auto` only.
   */
  async qualityOptions(item) {
    const videoId = videoIdOf(item?.id);
    if (!videoId || (!this.#piped && !this.#ytdlp) || item?.mediaType !== 'video') return [{ id: 'auto' }];
    if (item.metadata?.localFile) return [{ id: 'auto' }];
    const source = item.mediaUrl ? this.#ladderSource(item) : null;
    if (item.mediaUrl && !source) return [{ id: 'auto' }];
    try {
      const ladder = source ? await source.getLadder?.(videoId) : this.#peekLadder(videoId);
      return youtubeQualityOptions(ladder ?? null);
    } catch (e) {
      this.#logger.warn?.('youtube.quality-options.failed', { videoId, error: e.message });
      return [{ id: 'auto' }];
    }
  }

  /**
   * The neutral stream request (spec S1). `auto` with no cap is today's play: the fetched
   * file, else the muxed stream through the proxy. A rung (or a `maxResolution` cap) is a
   * one-rung DASH manifest of the picture-only stream at or below it plus the sound;
   * `audio` is the manifest of the sound alone. The manifest is answered as a document
   * (`document`), its streams through the proxy. A fetched file plays as it is ('source').
   */
  async mintStream(localId, { quality = 'auto', caps = {} } = {}) {
    const videoId = videoIdOf(localId);
    if (!videoId) return { kind: 'not_found', reason: 'not-a-video' };
    const item = await this.getItem(videoId);
    if (!item || item.mediaType === 'webview') return { kind: 'not_found', reason: 'embed-only' };
    if (item.metadata?.localFile) return { kind: 'found', url: item.mediaUrl, streamSessionId: null, deliveredQuality: 'source' };
    const source = this.#ladderSource(item);
    const ladder = source ? await source.getLadder?.(videoId) ?? null : null;
    const pick = pickYouTubeRung(ladder, { quality, maxResolution: caps?.maxResolution ?? null, autoDash: isAutoDash(item) });
    if (pick.kind === 'none') return { kind: 'not_found', reason: pick.reason };
    if (pick.kind === 'auto') {
      const url = item.mediaUrl?.kind === 'stream-proxy' ? proxyStreamUrl(item.mediaUrl.sourceUrl, item.mediaUrl.profile) : item.mediaUrl;
      if (typeof url !== 'string' || !url) return { kind: 'not_found', reason: 'no-url' };
      return { kind: 'found', url, streamSessionId: null, deliveredQuality: (ladder && muxedRung(ladder)) || 'source' };
    }
    const [video, audio] = await Promise.all([pick.kind === 'rung' ? this.#addressed(pick.video) : null, this.#addressed(pick.audio)]);
    if (!audio || (pick.kind === 'rung' && !video)) return { kind: 'not_found', reason: 'index-unreadable' };
    const body = youtubeDashManifest({
      video,
      audio,
      duration: ladder.duration ?? item.duration,
      proxyUrl: (src) => proxyStreamUrl(src),
    });
    this.#logger.info?.('youtube.stream.dash', {
      videoId, quality, maxResolution: caps?.maxResolution ?? null,
      delivered: pick.kind === 'rung' ? pick.id : 'audio', autoDash: pick.auto === true,
      videoItag: pick.video?.itag ?? null, videoCodec: pick.video?.codec ?? null, audioItag: pick.audio?.itag ?? null,
    });
    return {
      kind: 'found',
      document: { contentType: DASH_MIME, body },
      streamSessionId: null,
      deliveredQuality: pick.kind === 'rung' ? pick.id : 'audio',
    };
  }

  /**
   * Text search through Piped. Explicit only: YouTube is the whole internet,
   * so it answers a search scoped to it (Media's Video › YouTube) and never
   * joins an unscoped one, where it would bury the household's own library.
   */
  getSearchCapabilities() {
    return { canonical: ['text', 'mediaType'], specific: [], explicitOnly: true };
  }

  async search(query = {}) {
    const text = query.text || query.query;
    if (!text || !this.#piped?.search) return { items: [], total: 0 };
    if (query.mediaType && !['video', 'videos'].includes(String(query.mediaType).toLowerCase())) {
      return { items: [], total: 0 };
    }
    const results = await this.#piped.search(text, { take: query.take || 20 });
    const items = results.map((r) => {
      const item = new Item({
        id: `youtube:${r.videoId}`,
        source: 'youtube',
        title: r.title,
        type: 'video',
        subtitle: r.uploader || undefined,
        thumbnail: r.thumbnail || null,
        metadata: { contentFormat: 'video', uploader: r.uploader || null, type: 'video' },
      });
      item.mediaType = 'video';
      item.itemType = 'leaf';
      item.duration = r.duration ?? null;
      return item;
    });
    return { items, total: items.length };
  }

  /**
   * A video: itself. A list: its videos, the FIRST resolved (local file, else stream) so `/play` on the list
   * plays it; the rest resolve when the queue reaches them (`/play youtube:<id>`).
   */
  async resolvePlayables(id) {
    const ref = youtubeListRef(id);
    if (ref) {
      const list = await this.#readList(ref);
      if (!list) return [];
      const entries = this.#listEntries(list);
      const first = await this.getItem(entries[0].id);
      if (first) {
        // The flat read's title and length when the stream knows none (an embed has neither).
        if (first.title === list.items[0].sourceId) first.title = entries[0].title;
        if (first.duration == null) first.duration = entries[0].duration;
        if (!first.thumbnail) first.thumbnail = entries[0].thumbnail;
        entries[0] = first;
      }
      // The list's own order: never the watch-aware ordering of a show (watched items last), which would make
      // the screen's queue disagree with the shared playlist (its items' places, Next, the phone).
      return Object.assign(entries, { preserveOrder: true });
    }
    const item = await this.getItem(id);
    return item ? [item] : [];
  }

  async getList(id) {
    const ref = youtubeListRef(id);
    const list = ref ? await this.#readList(ref) : null;
    return list ? this.#listEntries(list) : [];
  }

  async resolveSiblings() { return null; }
}

export default YouTubeContentSource;
