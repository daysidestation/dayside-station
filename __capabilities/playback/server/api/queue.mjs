// __backend/src/4_api/v1/routers/queue.mjs
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { parseActionRouteId } from "#api/v1/utils/actionRouteParser.mjs";
import { splatPath } from "#api/utils/wildcard.mjs";
import { presentPublicResources } from "#api/v1/presenters/publicResourceRefs.mjs";
import { episodeContextOf } from '#shared/contracts/media/episodeContext.mjs';
import { seriesOf } from '#shared/contracts/media/series.mjs';
import { libraryOf } from '#shared/contracts/media/itemMedia.mjs';
import { OPEN_WITHIN_MS, titleFields } from '#shared/contracts/media/openedTitle.mjs';

// Same rule as content-catalog's listConfigCodec isPlainObject; kept local so the
// playback API does not import another capability's domain.
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** The text fields of a text item's metadata (spec 4.1, B4); called only when textKind is set. */
function textFields(md) {
  return {
    textKind: md.textKind,
    ...(md.picture === true && { picture: true }),
    ...(md.speaker && { speaker: md.speaker }),
    ...(md.office && { office: md.office }),
    ...(md.conference && { conference: md.conference }),
    ...(md.session && { session: md.session }),
    ...(md.reference && { reference: md.reference }),
  };
}

export function toQueueItem(item) {
  const qi = {
    // Identity
    id: item.id,           // React key + backwards compat
    contentId: item.id,    // Canonical content identifier (source:localId)
    title: item.title,
    source: item.source,

    // Playback
    // A title of a query: `unopened`, for /play to open when its turn comes (`opens=titles` only), without an address
    // yet; or the part it was opened to, with the title it is of (`openedFrom`).
    ...titleFields(item),
    mediaUrl: item.mediaUrl,
    mediaType: item.mediaType,
    format: item.metadata?.contentFormat || item.metadata?.format || item.mediaType,
    duration: item.duration,
    // A live item says so (STEER.4a/AC3), as in the play response.
    ...((item.isLive === true || item.metadata?.live === true) ? { isLive: true } : {}),

    // Display
    thumbnail: item.thumbnail,
    image: item.thumbnail,

    // Resume state
    resumable: item.resumable,
    resumePosition: item.resumePosition,
    watchProgress: item.watchProgress,
    // When that place was last heard (ISO with the household offset): only beside a resume
    // position on a resumable item. The phone steps back by the time away (readalong spec 5.9).
    ...(item.lastPlayedAt && item.resumable && item.resumePosition > 0 ? { lastPlayedAt: item.lastPlayedAt } : {}),

    // Behavior flags
    shuffle: item.shuffle || false,
    continuous: item.continuous || false,
    // Only when the source decided: the Player forwards resume:false to /play,
    // which then starts from 0, so a default false made queued titles never resume.
    ...(typeof item.resume === 'boolean' ? { resume: item.resume } : {}),
    active: item.active !== false,
    ...(item.shader && { shader: item.shader }),

    // The library it is from, by title: the screen reports it on its currentItem.
    ...(libraryOf(item) ? { library: libraryOf(item) } : {}),

    // Hierarchy context
    parentTitle: item.metadata?.parentTitle,
    grandparentTitle: item.metadata?.grandparentTitle,
    parentId: item.metadata?.parentId,
    parentIndex: item.metadata?.parentIndex,
    itemIndex: item.metadata?.itemIndex,
    // A TV episode's show and season as content ids (showId, seasonId, showTitle,
    // seasonTitle): the screen reports them on its currentItem.
    ...episodeContextOf(item),
    // An episode's place in its series (series.mjs): what a player's series line is made of.
    ...(seriesOf(item) ? { series: seriesOf(item) } : {}),

    // Audio metadata
    artist: item.metadata?.artist || item.metadata?.grandparentTitle,
    albumArtist: item.metadata?.albumArtist,
    album: item.metadata?.album || item.metadata?.parentTitle,

    // List identity for server-side progress namespace resolution
    listId: item.metadata?.listId || null,

    // Which file the audio is (a kept copy on the phone re-downloads when it changes).
    ...(item.fileVersion ? { fileVersion: item.fileVersion } : {}),
    // The qualities a video announces (spec S5): [{ id, format? }], best first.
    ...(Array.isArray(item.qualityOptions) ? { qualityOptions: item.qualityOptions } : {}),
  };

  // Readalong content (scripture, poetry, talks) — text body + style for ContentScroller
  if (item.content) qi.content = item.content;
  if (item.style) qi.style = item.style;
  if (item.subtitle) qi.subtitle = item.subtitle;

  // Slideshow config (stamped by QueryAdapter on image items)
  if (item.slideshow) qi.slideshow = item.slideshow;
  if (item.titlecard) qi.titlecard = item.titlecard;
  if (item.queueRole === 'break') qi.queueRole = 'break';
  if (item.segment) qi.segment = item.segment;
  if (item.clipSource) qi.clipSource = item.clipSource;
  // A clip's playback timeline (origins + catalog end), so the player can map
  // the window's end without a `/play` round trip.
  if (item.contentTimeline) qi.contentTimeline = item.contentTimeline;
  if (item.surround) qi.surround = item.surround;
  if (item.surroundPart !== undefined) qi.surroundPart = item.surroundPart;

  // How the play started, when the queue says (a household list's queue: QueuePresentationService).
  // The Player reports it on every progress report; the play ledger keeps it.
  if (isPlainObject(item.playContext)) qi.playContext = item.playContext;

  // App items queued from a list carry that list item's params to the opened app.
  if (qi.format === 'app' && isPlainObject(item.params)) qi.params = item.params;

  // Explicit public display metadata; provider transport details stay internal.
  if (item.metadata) {
    qi.metadata = {
      width: item.metadata.width,
      height: item.metadata.height,
      parentTitle: item.metadata.parentTitle,
      subtitle: item.metadata.subtitle,
      author: item.metadata.author,
      narrator: item.metadata.narrator,
      partIndex: item.metadata.partIndex,
      ...(item.metadata.people?.length > 0 && { people: item.metadata.people }),
      ...(item.metadata.capturedAt && { capturedAt: item.metadata.capturedAt }),
      ...(item.metadata.localDateTime && { localDateTime: item.metadata.localDateTime }),
      ...(item.metadata.captureTimeZone && { captureTimeZone: item.metadata.captureTimeZone }),
      ...(item.metadata.location && { location: item.metadata.location }),
      // Text items (spec 4.1, B4): the phone reads textKind once; a talk has a picture.
      // Only a text item carries these keys (as toListItem): a Plex item's own speaker
      // or reference never reaches the phone as text fields.
      ...(item.metadata.textKind && textFields(item.metadata)),
    };
  }

  return qi;
}

export function createQueueRouter(config) {
  // `contentExpression` is INJECTED. A router may not import 2_domains
  // (api-layer-guidelines.md: "API has no domain knowledge"); it receives the
  // parser and calls fromQuery on it.
  const { contentExpression } = config;
  const { contentAccessService, logger = console } = config;
  // Media kinds (spec 2026-12-11): terms, relations (with the launch source) and art on
  // every item and on the queue's container. Optional: without one the answer is as before.
  const { mediaDescriber = null } = config;
  const { queuePresentationService } = config;
  // What the log may call a content id: one person's own query is not named.
  const { nameInLog = (id) => id } = config;
  /** Why it failed, without the words of the error, which may hold a title. */
  const codeOf = (error) => error?.code ?? error?.name ?? null;
  const router = express.Router();

  router.get('/catalog/audio-browse', asyncHandler(async (req, res) => {
    if (req.query.profile !== 'audio-only') return res.status(400).json({ error: 'Unknown playback profile' });
    return res.json({ items: contentAccessService.audioBrowse() });
  }));

  router.get('/catalog/audio-sources', asyncHandler(async (req, res) => {
    if (req.query.profile !== 'audio-only') return res.status(400).json({ error: 'Unknown playback profile' });
    return res.json({ items: contentAccessService.audioListSources() });
  }));

  // The audio libraries with their kinds (music, books, talks): the phone's library and search.
  router.get('/catalog/audio-libraries', asyncHandler(async (req, res) => {
    if (req.query.profile !== 'audio-only') return res.status(400).json({ error: 'Unknown playback profile' });
    return res.json({ items: await contentAccessService.audioLibraries(), default: 'music' });
  }));

  // The Read along section (spec 8.1): text collections with their counts.
  router.get('/catalog/text-collections', asyncHandler(async (req, res) => {
    if (req.query.profile !== 'audio-only') return res.status(400).json({ error: 'Unknown playback profile' });
    return res.json({ items: await contentAccessService.textCollections() });
  }));

  router.get('/catalog/audio-lists', asyncHandler(async (req, res) => {
    const { source, profile } = req.query;
    const skip = Number(req.query.skip ?? 0);
    if (profile !== 'audio-only' || typeof source !== 'string'
        || !Number.isSafeInteger(skip) || skip < 0) {
      return res.status(400).json({ error: 'Invalid audio list catalog request' });
    }
    // Four a page by default (the car pages a list a few rows at a time); a caller that wants the whole list
    // (the phone's playlist picker) asks for up to 50 at once instead of a dozen slow round trips.
    const askedTake = Number(req.query.take ?? 4);
    const take = Number.isSafeInteger(askedTake) ? Math.max(1, Math.min(50, askedTake)) : 4;
    const result = await contentAccessService.audioListCatalog({ source, skip, take, withinMs: OPEN_WITHIN_MS });
    if (!result) return res.status(400).json({ error: 'Unknown audio list source' });
    const { items, total } = result;
    return res.json({
      items: presentPublicResources(items),
      ...(skip + take < total && { nextCursor: skip + take }),
    });
  }));

  const handleQueueRequest = asyncHandler(async (req, res) => {
    const { source } = req.params;
    const rawPath = splatPath(req);

    const { source: parsedSource, localId, compoundId } = parseActionRouteId({
      source,
      path: rawPath
    });

    const expr = contentExpression.fromQuery(req.query);
    const shuffle = expr.options.shuffle === true || expr.options.shuffle === 'true' || expr.options.shuffle === '1';
    const limitRaw = expr.options.limit;
    const limitParsed = Number.parseInt(limitRaw, 10);
    const limit = Number.isFinite(limitParsed) && limitParsed > 0 ? limitParsed : null;

    const profile = req.query.profile;
    // `opens=titles`: the caller opens a title of a query itself, with /play, when its turn comes.
    const opens = req.query.opens === 'titles';
    // `start=<contentId>`: begin at that item (ContentAccessService.queue). In
    // order, a show or list is answered in its own order (a show's seasons and
    // episodes, not the watched/unwatched order) with `startIndex` at the item;
    // shuffled, the item is first and the rest follow shuffled; an ordered work
    // (a book) keeps its order and only its start moves. An id not in the queue
    // is ignored. A restarted episode, a hand-off and a move onto a speaker use it.
    const start = typeof req.query.start === 'string' && req.query.start.trim() ? req.query.start.trim() : null;
    if (profile !== undefined && profile !== 'audio-only') {
      return res.status(400).json({ error: 'Unknown playback profile' });
    }
    const outcome = await contentAccessService.queue({
      compoundId, parsedSource, localId, shuffle, withinMs: OPEN_WITHIN_MS, ...(profile && { profile }), ...(start && { start }), ...(limit && { limit }), ...(opens && { opens }),
    });
    const resolvedSource = outcome.source;

    if (outcome.kind === 'unknown_source') {
      logger.warn?.('queue.source.unknown', { compoundId: nameInLog(compoundId), source: resolvedSource, ip: req.ip });
      return res.status(404).json({ error: `Unknown source: ${resolvedSource}` });
    }

    if (outcome.kind === 'unsupported') {
      logger.warn?.('queue.source.no_playables', { compoundId: nameInLog(compoundId), source: resolvedSource, ip: req.ip });
      return res.status(400).json({
        error: 'Source does not support queue resolution',
        source: resolvedSource
      });
    }

    if (outcome.kind === 'unreachable') {
      logger.warn?.('queue.source.unreachable', { compoundId: nameInLog(compoundId), source: resolvedSource, incomplete: outcome.incomplete });
      return res.status(503).json({ error: 'Source could not be reached', code: 'source_unreachable', source: resolvedSource, incomplete: outcome.incomplete });
    }

    const finalId = outcome.finalId;
    const audioConfig = outcome.audio;
    if (start && !outcome.startId) logger.info?.('queue.start.unknown', { compoundId: nameInLog(compoundId), start: nameInLog(start) });
    res.vary('X-Clip-Details');
    const { items, totalDuration, startIndex, offset, whole } = queuePresentationService.prepare({
      progressiveClips: req.get('X-Clip-Details') === 'progressive',
      containerId: finalId,
      items: outcome.items,
      limit,
      ...(outcome.startId && { startId: outcome.startId }),
      ...(profile && { profile }),
    });

    logger.info?.('queue.resolve', {
      source: resolvedSource,
      localId: nameInLog(localId),
      count: items.length,
      totalDuration,
      ...(Number.isInteger(startIndex) && { startIndex }),
      ...(outcome.incomplete && { incomplete: outcome.incomplete }),
    });

    const container = outcome.container ?? null;
    const sourceKind = container?.metadata?.type ?? container?.type ?? null;
    const sourceTitle = container?.title ?? null;
    const queueItems = presentPublicResources(items.map((item, i) => {
      const qi = toQueueItem(item);
      if (!mediaDescriber) return qi;
      // Where it was started from: the container asked for, when it is not the item itself.
      // `ordinal` is the item's place in the whole queue as it plays (shuffled, its place
      // in the shuffled order) and `count` how many the queue holds; a `limit` changes neither.
      const launched = finalId && finalId !== item.id
        ? { kind: sourceKind, id: finalId, title: sourceTitle, ordinal: offset + i + 1, count: outcome.items.length }
        : null;
      try {
        return mediaDescriber.attach(qi, item, { source: launched });
      } catch (error) {
        logger.warn?.('queue.media_describe_failed', { contentId: nameInLog(item.id), error: codeOf(error) });
        return qi;
      }
    }));
    let containerMedia = null;
    try {
      containerMedia = mediaDescriber
        ? mediaDescriber.describe(container ?? { metadata: {} }, { kind: mediaDescriber.containerKindOf(container, outcome.items) })
        : null;
    } catch (error) {
      logger.warn?.('queue.media_describe_failed', { contentId: nameInLog(finalId), error: codeOf(error) });
    }

    res.json({
      source: resolvedSource,
      id: compoundId,
      count: queueItems.length,
      totalDuration,
      // An ordered work (a book, a talk series, a course heard as audio) is answered in
      // its own order, never reordered or shuffled; startIndex is where to start (the
      // part heard last, at its resumePosition). A `start=` in order answers the
      // container's order with startIndex at that item. Absent for shows and music
      // otherwise, whose order already starts at the next item. A client that ignores
      // it starts at 0.
      ...(Number.isInteger(startIndex) && { startIndex }),
      // What of it could not be read, by kind: it is not in `items`.
      ...(outcome.incomplete && { incomplete: outcome.incomplete }),
      thumbnail: outcome.thumbnail || queueItems[0]?.thumbnail || null,
      // A `limit` answers a part; what the whole queue holds is said beside it, so a row that shows a list
      // ("Next: … · 1417 items · 906 h") asks for one item.
      ...(whole && { whole: {
        count: whole.count, totalDuration: whole.totalDuration,
        ...(whole.startsByChance && { startsByChance: true }),
        thumbnail: outcome.thumbnail || (whole.pictured ? presentPublicResources([toQueueItem(whole.pictured)])[0].thumbnail : null) || null,
      } }),
      ...(audioConfig && { audio: audioConfig }),
      ...(containerMedia ?? {}),
      items: queueItems
    });
  });

  router.get('/:source/*splat', handleQueueRequest);
  router.get('/:source', handleQueueRequest);

  return router;
}

export default createQueueRouter;
