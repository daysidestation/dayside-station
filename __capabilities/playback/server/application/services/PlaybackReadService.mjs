import { decideStartRung, scopeKeyFor } from '../../domain/playback/decideStartRung.mjs';
import { admissionApplies, decideAdmission } from '../../domain/playback/decideAdmission.mjs';

/** Resolve playback reads and build their public DTO without exposing adapters to HTTP. */
export class PlaybackReadService {
  /**
   * @param {Object} deps
   * @param {(playables: Array) => boolean} [deps.isOrderedWork] - true for a book, a talk
   *   series or a course heard as audio (QueueService.isOrderedWork, library kinds). Such a
   *   work ignores shuffle here as it does in the queue. Absent = nothing is ordered.
   * @param {(playables: Array, source: string) => Promise<{item: Object, restarted: boolean}|null>} [deps.pickOrderedStart] -
   *   where an ordered work starts (QueueService.orderedStart): the part its queue starts
   *   at, and `restarted` when a finished work starts again from part 1 at 0. A play of a
   *   book starts there.
   *   Absent = an ordered work is picked like any container.
   * @param {Object} [deps.riskMemory] - playback risk memory (start rung): `{ repository
   *   (IPlaybackRiskRepository, snapshot reads only), policy (normalizeQualityLadder),
   *   settings (normalizeRiskMemory), environmentVersion }`. Absent = never consulted.
   * @param {Object} [deps.admission] - capacity admission (start rung of a new encode on a
   *   busy encoder): `{ probe (IConversionLoadProbe), policy (normalizeQualityLadder),
   *   settings (normalizeAdmission) }`. Absent = never consulted.
   * @param {(contentId: string) => Promise<string|null>} [deps.choiceAfter] - the content id to play when this one
   *   would not: a share can send several choices. Absent = the item itself is asked again.
   */
  constructor({ contentIdResolver, contentCatalog, contentQueryService = null, playResponseService, isOrderedWork = null, pickOrderedStart = null, riskMemory = null, admission = null, choiceAfter = null, random = Math.random, now = () => new Date(), nowMs = () => Date.now(), logger = console }) {
    this.contentIdResolver = contentIdResolver;
    this.contentCatalog = contentCatalog;
    this.contentQueryService = contentQueryService;
    this.playResponseService = playResponseService;
    this.isOrderedWork = typeof isOrderedWork === 'function' ? isOrderedWork : null;
    this.pickOrderedStart = typeof pickOrderedStart === 'function' ? pickOrderedStart : null;
    this.riskMemory = riskMemory?.repository && riskMemory?.environmentVersion ? riskMemory : null;
    this.admission = typeof admission?.probe?.read === 'function' && admission?.policy ? admission : null;
    this.choiceAfter = typeof choiceAfter === 'function' ? choiceAfter : null;
    this.random = random;
    this.now = now;
    this.nowMs = nowMs;
    this.logger = logger;
  }

  async getPlexManifest(id, options) {
    return this.contentCatalog.playbackManifest('plex', id, options);
  }

  async resolve({ compoundId, shuffle = false, resume, session, bookmark = false, unplayable = false, quality = {}, reported = null }) {
    const resolved = this.contentIdResolver.resolve(compoundId);
    if (!resolved) return { kind: 'unknown_source' };
    const { source, localId } = resolved;

    const next = unplayable ? await this.choiceAfter?.(`${source}:${localId}`) : null;
    if (next) {
      this.logger.info?.('play.next-choice', { contentId: `${source}:${localId}`, source: next.split(':')[0] });
      return this.resolve({ compoundId: next, resume, session, quality, reported });
    }

    // The container's playables, resolved at most once per play: the ordered-work check, the ordered start
    // and the watchlist pick all read the same list. The promise itself is kept, so a
    // failed resolve fails every reader with the adapter's own error; the watchlist
    // pick clears it for one retry before giving up.
    let playablesOnce = null;
    const playables = () => (playablesOnce ??= typeof this.contentCatalog.resolvePlayables === 'function'
      ? Promise.resolve().then(() => this.contentCatalog.resolvePlayables(resolved))
      : Promise.resolve(null));
    // A reader that only looks (is it a book?) sees a failed resolve as no playables.
    const playablesOrNull = async () => {
      try {
        const list = await playables();
        return Array.isArray(list) ? list : null;
      } catch {
        return null;
      }
    };

    // A book is never shuffled: a random part of it is not a place to start. The
    // queue route already plays an ordered work in order (QueueService); the play
    // route does the same, so Play with shuffle on starts where the listener is.
    if (shuffle && this.#orderedWork(await playablesOrNull(), 'play.shuffle.ordered_check_failed')) {
      this.logger.info?.('play.shuffle.ignored_ordered_work', { compoundId });
      shuffle = false;
    }

    if (shuffle) {
      let selectedItem;
      if (this.contentQueryService) {
        const list = await playablesOrNull();
        const result = await this.contentQueryService.resolve(source, localId, { now: this.now() }, { pick: 'random', allowFallback: true }, list ? { playables: list } : {});
        if (!result.items.length) return { kind: 'no_playables' };
        selectedItem = result.items[0];
      } else {
        const list = await playables();
        if (!Array.isArray(list) || !list.length) return { kind: 'no_playables' };
        selectedItem = list[Math.floor(this.random() * list.length)];
      }
      return { kind: 'found', body: await this.#response(selectedItem, resolved, { resume, session, quality, reported }) };
    }

    // A source with more than one file for an item gives another when the last one would not play.
    const item = await (unplayable ? this.contentCatalog.getItem(resolved, null, { unplayable }) : this.contentCatalog.getItem(resolved));
    if (!item) return { kind: 'item_not_found', source, localId, adapterSource: source };
    if (item.isContainer?.() || item.itemType === 'container') {
      const containerId = `${source}:${localId}`;
      // Where the play was started from (relations.source): this container, and the
      // picked item's place in it when known.
      const launchedFrom = (picked, list) => {
        const at = Array.isArray(list) ? list.findIndex((p) => p?.id === picked?.id) : -1;
        return {
          kind: item.metadata?.type ?? item.type ?? null, id: containerId, title: item.title ?? null,
          ...(at >= 0 ? { ordinal: at + 1, count: list.length } : {}),
        };
      };
      // A book starts where its queue would: the part heard last at its place, and a
      // finished book from part 1 at 0. The watchlist pick below would take the part
      // furthest along and replay a finished book's part 1 at its old place.
      const orderedList = await playablesOrNull();
      const ordered = await this.#orderedStart(orderedList, source);
      if (ordered) {
        this.logger.debug?.('play.ordered_work.start', { compoundId, itemId: ordered.item.id, restarted: ordered.restarted });
        return {
          kind: 'found',
          body: await this.#response(ordered.item, resolved, {
            // A finished work starts again from the top: part 1's recorded place (near
            // its end) is not where it starts. Otherwise the part's own watch state and
            // the play's resume floor decide, as for any play.
            resume: ordered.restarted ? false : resume,
            session,
            quality,
            reported,
            containerId,
            launchedFrom: launchedFrom(ordered.item, orderedList),
          }),
        };
      }
      let list;
      if (this.contentQueryService) {
        try {
          // `allowFallback`: PLAY a container, never refuse it. The selection
          // strategy drops watched items, which is right for "what's next" —
          // and made a season whose every episode was finished answer 404 "No
          // playable items in container" (2026-09-14, plex:696233, all three
          // Études at 100%). The fallback relaxes the filters only when they
          // leave nothing, so an unfinished container still resumes where it was.
          const resolvedList = await playables();
          const result = await this.contentQueryService.resolve(source, localId, { now: this.now() }, { allowFallback: true }, Array.isArray(resolvedList) ? { playables: resolvedList } : {});
          list = result.items;
        } catch {
          // A failed resolve gets one more attempt (a transient adapter failure),
          // then rethrows the adapter's own error, as it always has.
          playablesOnce = null;
          list = await playables() || [];
        }
      } else list = await playables() || [];
      if (!list.length) return { kind: 'empty_container' };
      return {
        kind: 'found',
        body: await this.#response(list[0], resolved, {
          resume,
          session,
          quality,
          reported,
          containerId,
          launchedFrom: launchedFrom(list[0], orderedList),
        }),
      };
    }

    const progressNamespace = await this.contentCatalog.progressNamespace(resolved, item.id);
    const watchState = await this.playResponseService.getWatchState(item, progressNamespace, source);
    if (bookmark && watchState?.bookmark) watchState.playhead = watchState.bookmark.playhead;
    const start = await this.#startQuality(item, resolved, session, quality, reported);
    const qualityOptions = await this.#qualityOptions(item, resolved);
    const body = this.playResponseService.toPlayResponse(item, watchState, { descriptor: start.descriptor, resume, session, quality: start.quality, qualityOptions });
    return { kind: 'found', body: this.#withQualitySource(body, start) };
  }

  /**
   * Why the play starts where it does: risk memory or admission lowered it, or the source
   * itself decided `auto` (`descriptor.qualitySource`, e.g. YouTube's 'auto-dash': no muxed
   * stream, so `auto` is a DASH rung the stream request names in X-Delivered-Quality). A
   * source's own decision is a play at `quality: 'auto'`.
   */
  #withQualitySource(body, start) {
    if (start.source) return { ...body, qualitySource: start.source };
    const own = start.descriptor?.qualitySource;
    if (typeof own !== 'string' || !own) return body;
    return { ...body, qualitySource: own, ...(body.quality == null ? { quality: 'auto' } : {}) };
  }

  /** What a video announces it can be played at (spec S5); null for anything else or on failure. */
  async #qualityOptions(item, resolution) {
    if (!['video', 'hls_video', 'dash_video'].includes(item?.mediaType)) return null;
    if (typeof this.contentCatalog.qualityOptions !== 'function') return null;
    try {
      return await this.contentCatalog.qualityOptions(item, resolution);
    } catch (error) {
      this.logger?.warn?.('play.quality-options.failed', { contentId: item.id, error: error?.message });
      return null;
    }
  }

  /**
   * The quality a play starts at and its provider description. A request with
   * no quality of its own may start below the top rung: at risk memory's
   * remembered rung (`qualitySource: 'risk-memory'`), and lower still when a
   * new video encode would land on a busy encoder (`'admission'`). Either
   * ceiling then travels exactly like explicit quality (response fields, the
   * stream url, the provider's decision).
   */
  async #startQuality(item, resolution, session, quality, reported) {
    const remembered = this.#startRung(item, quality, reported);
    const effective = remembered ? { ...quality, ...remembered } : quality;
    const descriptor = this.contentCatalog.describeItem(item, resolution, session, effective);
    // Whether the play would re-encode is judged on the request's own quality:
    // any ceiling forces an encode, so the remembered one cannot be the reason.
    const plain = remembered ? this.contentCatalog.describeItem(item, resolution, session, quality) : descriptor;
    const admitted = await this.#admit(item, quality, plain?.expectedConversion ?? null, remembered);
    if (!admitted) return { quality: effective, descriptor, source: remembered ? 'risk-memory' : null };
    const lowered = { ...quality, ...admitted };
    return { quality: lowered, descriptor: this.contentCatalog.describeItem(item, resolution, session, lowered), source: 'admission' };
  }

  /**
   * Capacity admission's ceiling for a new video encode, or null. Reads the
   * encoder's load only for a play it could lower (a video encode with no
   * quality of its own); the probe is bounded and never throws.
   */
  async #admit(item, quality, expectedConversion, remembered) {
    if (!this.admission || !item?.id) return null;
    const { probe, policy, settings } = this.admission;
    if (!admissionApplies({ policy, admission: settings, quality, expectedConversion }).applies) return null;
    let load = { activeEncodes: null, loadPerCore: null };
    try { load = await probe.read(); }
    catch (error) { this.logger.warn?.('playback.admission.read-failed', { contentId: item.id, error: error?.message }); }
    const { ceiling, reason, busy } = decideAdmission({ policy, admission: settings, quality, expectedConversion, startCeiling: remembered, load });
    const fields = { contentId: item.id, reason, busy, activeEncodes: load?.activeEncodes ?? null, loadPerCore: load?.loadPerCore ?? null, from: remembered ?? null, ceiling };
    if (ceiling) this.logger.info?.('playback.admission', fields);
    else this.logger.debug?.('playback.admission.full-rung', fields);
    return ceiling;
  }

  /**
   * The start-rung ceiling risk memory sets for this play, or null. Reads the
   * repository's in-memory snapshot only: no file I/O on the play path. The
   * ceiling then travels exactly like explicit quality (response fields, the
   * stream url, the provider's decision).
   */
  #startRung(item, quality, reported) {
    if (!this.riskMemory || !reported || !item?.id) return null;
    const { repository, policy, settings, environmentVersion } = this.riskMemory;
    if (!policy?.enabled) return null;
    const scopeKey = scopeKeyFor(reported, settings);
    if (!scopeKey) return null;
    const key = { contentId: item.id, scopeKey, environmentVersion };
    const found = repository.findEntry(key);
    if (!found) return null;
    const { ceiling, reason } = decideStartRung({ entries: [found], key, quality, policy, riskMemory: settings, now: this.nowMs() });
    if (ceiling) this.logger.info?.('playback.start-rung', { contentId: item.id, scopeKey, ceiling, reason });
    else this.logger.debug?.('playback.start-rung.skipped', { contentId: item.id, scopeKey, reason });
    return ceiling;
  }

  /**
   * Where a direct play of `compoundId` would start, read-only (nothing is
   * bookmarked or synced). `startSec` is null when it cannot be known ahead:
   * an unknown id, a missing item, or a container (its pick happens at play).
   * `lastPlayedAt`: when the title was last played (ISO), or null.
   * @returns {Promise<{ startSec: number|null, lastPlayedAt: string|null }>}
   */
  async peekStartPosition({ compoundId }) {
    const unknown = { startSec: null, lastPlayedAt: null };
    const resolved = this.contentIdResolver.resolve(compoundId);
    if (!resolved) return unknown;
    const item = await this.contentCatalog.getItem(resolved);
    if (!item || item.isContainer?.() || item.itemType === 'container') return unknown;
    const progressNamespace = await this.contentCatalog.progressNamespace(resolved, item.id);
    const watchState = await this.playResponseService.peekWatchState(item, progressNamespace, resolved.source);
    return {
      startSec: this.playResponseService.startPositionFor(item, watchState),
      lastPlayedAt: watchState?.lastPlayed ? String(watchState.lastPlayed) : null,
    };
  }

  #orderedWork(playables, failedEvent) {
    if (!this.isOrderedWork || !Array.isArray(playables) || !playables.length) return false;
    try {
      return this.isOrderedWork(playables) === true;
    } catch (error) {
      this.logger.warn?.(failedEvent, { error: error?.message });
      return false;
    }
  }

  /**
   * Where a play of an ordered work starts, or null when the container is not one
   * (or the pick fails: the watchlist pick plays it then). `item` is the catalog's
   * own playable (the queue's copy drops fields such as `fileVersion`);
   * `restarted`: a finished work starting again from part 1 at 0.
   */
  async #orderedStart(playables, source) {
    if (!this.pickOrderedStart || !this.#orderedWork(playables, 'play.ordered_work.check_failed')) return null;
    try {
      const start = await this.pickOrderedStart(playables, source);
      if (!start?.item) return null;
      // Defensive: the queue's item is always one of these playables.
      const item = playables.find((p) => p.id === start.item.id) ?? start.item;
      return { item, restarted: start.restarted === true };
    } catch (error) {
      this.logger.warn?.('play.ordered_work.start_failed', { error: error?.message });
      return null;
    }
  }

  async #response(item, resolution, { reported = null, ...options }) {
    const progressNamespace = await this.contentCatalog.progressNamespace(resolution, item.id);
    const watchState = await this.playResponseService.getWatchState(item, progressNamespace, resolution.source);
    const start = await this.#startQuality(item, resolution, options.session, options.quality, reported);
    const qualityOptions = await this.#qualityOptions(item, resolution);
    const body = this.playResponseService.toPlayResponse(item, watchState, { descriptor: start.descriptor, ...options, quality: start.quality, qualityOptions });
    return this.#withQualitySource(body, start);
  }
}

export default PlaybackReadService;
