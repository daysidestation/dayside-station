import { decideStartRung, scopeKeyFor } from '../../domain/playback/decideStartRung.mjs';
import { admissionApplies, decideAdmission } from '../../domain/playback/decideAdmission.mjs';

function shuffled(items, random) {
  return items.map((item) => [random(), item]).sort(([a], [b]) => a - b).map(([, item]) => item);
}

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
   * @param {Object} [deps.openTitles] - OpenTitles with `nextOf` as its rule: opens the titles a query leaves for
   *   their turn. Absent = a query of titles plays nothing.
   * @param {(id: string) => string} [deps.nameInLog] - what the log may call an id: a person's own query keeps its name
   */
  constructor({ contentIdResolver, contentCatalog, contentQueryService = null, playResponseService, isOrderedWork = null, pickOrderedStart = null, riskMemory = null, admission = null, choiceAfter = null, openTitles = null, nameInLog = (id) => id, random = Math.random, now = () => new Date(), nowMs = () => Date.now(), logger = console }) {
    this.contentIdResolver = contentIdResolver;
    this.contentCatalog = contentCatalog;
    this.contentQueryService = contentQueryService;
    this.playResponseService = playResponseService;
    this.isOrderedWork = typeof isOrderedWork === 'function' ? isOrderedWork : null;
    this.pickOrderedStart = typeof pickOrderedStart === 'function' ? pickOrderedStart : null;
    this.riskMemory = riskMemory?.repository && riskMemory?.environmentVersion ? riskMemory : null;
    this.admission = typeof admission?.probe?.read === 'function' && admission?.policy ? admission : null;
    this.choiceAfter = typeof choiceAfter === 'function' ? choiceAfter : null;
    this.openTitles = openTitles;
    this.nameInLog = nameInLog;
    this.random = random;
    this.now = now;
    this.nowMs = nowMs;
    this.logger = logger;
  }

  async getPlexManifest(id, options) {
    return this.contentCatalog.playbackManifest('plex', id, options);
  }

  /** @param {number} [args.withinMs] - how long to wait for titles of a query to be opened; none said: as long as it takes */
  async resolve({ compoundId, shuffle = false, resume, session, bookmark = false, unplayable = false, quality = {}, reported = null, withinMs }) {
    const resolved = this.contentIdResolver.resolve(compoundId);
    if (!resolved) return { kind: 'unknown_source' };
    const { source, localId } = resolved;

    const next = unplayable ? await this.choiceAfter?.(`${source}:${localId}`) : null;
    if (next) {
      this.logger.info?.('play.next-choice', { contentId: this.nameInLog(`${source}:${localId}`), source: next.split(':')[0] });
      return this.resolve({ compoundId: next, resume, session, quality, reported, withinMs });
    }

    const list = this.#playablesOf(resolved);

    // A book is never shuffled: a random part of it is not a place to start. The
    // queue route already plays an ordered work in order (QueueService); the play
    // route does the same, so Play with shuffle on starts where the listener is.
    if (shuffle && this.#orderedWork(await list.looked(), 'play.shuffle.ordered_check_failed')) {
      this.logger.info?.('play.shuffle.ignored_ordered_work', { compoundId: this.nameInLog(compoundId) });
      shuffle = false;
    }

    if (shuffle) {
      const { parts, error } = await list.tried();
      if (error) return this.#unreachable(source, error);
      const none = () => (parts?.incomplete ? this.#unreachable(source) : { kind: 'no_playables' });
      let selectedItem;
      if (this.contentQueryService) {
        const result = await this.contentQueryService.resolve(source, localId, { now: this.now() }, { pick: 'random', allowFallback: true }, parts ? { playables: parts } : {});
        if (!result.items.length) return none();
        selectedItem = result.items[0];
      } else {
        if (!parts?.length) return none();
        selectedItem = parts[Math.floor(this.random() * parts.length)];
      }
      let from = resolved;
      if (this.openTitles?.needed([selectedItem])) {
        const others = shuffled(parts.filter(({ id }) => id !== selectedItem.id), this.random);
        const { item, unread } = await this.openTitles.first([selectedItem, ...others], { withinMs, opening: [`${source}:${localId}`] });
        if (!item) return unread ? this.#unreachable(source) : none();
        selectedItem = item;
        from = this.#ownerOf(selectedItem, resolved);
      }
      return { kind: 'found', body: await this.#response(selectedItem, from, { resume, session, quality, reported }) };
    }

    // A source with more than one file for an item gives another when the last one would not play.
    let item;
    try { item = await this.contentCatalog.getItem(resolved, null, { strict: true, ...(unplayable && { unplayable }) }); }
    catch (error) { return this.#unreachable(source, error); }
    if (!item) return { kind: 'item_not_found', source, localId, adapterSource: source };
    if (item.isContainer?.() || item.itemType === 'container') {
      const containerId = `${source}:${localId}`;
      // Where the play was started from (relations.source): this container, and the
      // picked item's place in it when known.
      const launchedFrom = (picked, parts) => {
        const at = Array.isArray(parts) ? parts.findIndex((p) => p?.id === picked?.id) : -1;
        return {
          kind: item.metadata?.type ?? item.type ?? null, id: containerId, title: item.title ?? null,
          ...(at >= 0 ? { ordinal: at + 1, count: parts.length } : {}),
        };
      };
      const start = await this.#startIn(resolved, list, { withinMs });
      if (!start.item) return start.unread ? this.#unreachable(source, start.error) : { kind: 'empty_container' };
      if (start.ordered) this.logger.debug?.('play.ordered_work.start', { compoundId: this.nameInLog(compoundId), itemId: start.item.id, restarted: start.restarted });
      return {
        kind: 'found',
        body: await this.#response(start.item, start.of ? this.#ownerOf(start.item, resolved) : resolved, {
          // A finished work starts again from the top: part 1's recorded place (near
          // its end) is not where it starts. Otherwise the part's own watch state and
          // the play's resume floor decide, as for any play.
          resume: start.restarted ? false : resume,
          session,
          quality,
          reported,
          containerId,
          launchedFrom: launchedFrom(start.of ?? start.item, start.parts),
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

  /** Nobody knows whether it plays: its source did not answer, which may be asked again. */
  #unreachable(source, error = null) {
    this.logger.warn?.('play.source.unreachable', { source, error: error?.code ?? error?.name ?? null });
    return { kind: 'unreachable', source };
  }

  /**
   * What a play of this title starts with: itself, or the part of a container that is next by
   * the rule of a play (begun before new). Null when there is none. A program's slot has another
   * rule: `nextOf` of the list source.
   * @param {string} contentId
   * @param {{opening?: string[], withinMs?: number}} [how] - `opening`: lists being opened already: one of them holds
   *   itself, and gives null
   * @returns {Promise<Object|null>} it throws when that could not be read
   */
  async nextOf(contentId, { opening = [], withinMs } = {}) {
    const resolved = this.contentIdResolver.resolve(contentId);
    if (!resolved || opening.includes(`${resolved.source}:${resolved.localId}`)) return null;
    const { item, unread, error } = await this.#startIn(resolved, this.#playablesOf(resolved), { opening, withinMs });
    if (!item && unread) throw error ?? Object.assign(new Error('Titles could not be read'), { code: 'source_unreachable' });
    return item;
  }

  /** The source that plays an opened title: its own, not that of the query it was in. */
  #ownerOf(item, resolved) { return this.contentIdResolver.resolve(item.id) ?? resolved; }

  /**
   * A container's playables, resolved at most once per play: the ordered-work check, the ordered
   * start and the watchlist pick all read the same list. The promise itself is kept, so a failed
   * resolve fails every reader with the adapter's own error. `looked` is for a reader that only
   * looks (is it a book?): it sees a failed resolve as no playables, null. `tried` gives a failed
   * resolve one more attempt (a blip), and then its error: `{parts}` or `{error}`.
   */
  #playablesOf(resolved) {
    let once = null;
    const read = () => (once ??= typeof this.contentCatalog.resolvePlayables === 'function'
      ? Promise.resolve().then(() => this.contentCatalog.resolvePlayables(resolved, null, { strict: true }))
      : Promise.resolve(null));
    const listOf = (parts) => (Array.isArray(parts) ? parts : null);
    const looked = () => read().then(listOf, () => null);
    const tried = () => read().catch(() => { once = null; return read(); }).then((parts) => ({ parts: listOf(parts) }), (error) => ({ error }));
    return { looked, tried };
  }

  /**
   * Where a play of a container starts: `{item, parts, ordered, restarted}`; `item` null when it holds nothing.
   * `of`: the title among `parts` that was opened into `item`. `unread`: some of it could not be read, so without an
   * `item` nobody knows that it holds nothing.
   */
  async #startIn({ source, localId }, list, { opening = [], withinMs } = {}) {
    // A book starts where its queue would: the part heard last at its place, and a
    // finished book from part 1 at 0. The watchlist pick below would take the part
    // furthest along and replay a finished book's part 1 at its old place.
    const { parts, error } = await list.tried();
    if (error) return { item: null, unread: true, error };
    const unread = Boolean(parts?.incomplete);
    if (this.openTitles?.needed(parts)) {
      const found = await this.openTitles.first(parts, { withinMs, opening: [...opening, `${source}:${localId}`] });
      return { item: found.item, ...(found.item && found.of !== found.item && { of: found.of }), unread: unread || found.unread, parts, ordered: false, restarted: false };
    }
    const ordered = await this.#orderedStart(parts, source);
    if (ordered) return { ...ordered, parts, ordered: true };
    let picked;
    if (this.contentQueryService) {
      try {
        // `allowFallback`: PLAY a container, never refuse it. The selection
        // strategy drops watched items, which is right for "what's next",
        // and made a season whose every episode was finished answer 404 "No
        // playable items in container". The fallback relaxes the filters only when
        // they leave nothing, so an unfinished container still resumes where it was.
        const result = await this.contentQueryService.resolve(source, localId, { now: this.now() }, { allowFallback: true }, parts ? { playables: parts } : {});
        picked = result.items;
      } catch {
        // The pick failed, the parts are there: from the first, then.
        picked = parts ?? [];
      }
    } else picked = parts ?? [];
    return { item: picked[0] ?? null, unread, parts, ordered: false, restarted: false };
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
