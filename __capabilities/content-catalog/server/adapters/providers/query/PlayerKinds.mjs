import path from 'path';
import { fileExists } from '#system/utils/FileIO.mjs';
import { localDay } from '#shared/calendar/seasonCalendar.mjs';
import { ItemSelectionService } from "../../../domain/services/ItemSelectionService.mjs";
import { PlayableItem } from "../../../items.mjs";
import { rotateGroups } from "../../../domain/services/reviewedRotation.mjs";
import { avoidNeighbourRepeats, segmentItems } from "../../../domain/services/surroundSegments.mjs";
import { mixBursts } from "../../../domain/services/burstMix.mjs";

/** Percentage threshold above which a video is considered "watched". */
const WATCHED_THRESHOLD = 90;

/** A list of pictures shows a different one each time; a single one is itself. */
export const pickOne = (value, random) => (Array.isArray(value) ? value[Math.floor(random() * value.length)] : value);

/**
 * The kinds of a saved query's entries that play: each entry becomes the items of
 * its kind, whole, with its own filters and order. QueryAdapter asks it for a queue,
 * and the sources of the query model (playerSources.mjs) ask it for a query's titles.
 */
export class PlayerKinds {
  #savedQueryService;
  #fileAdapter;
  #mediaProgressMemory;
  #registry;
  #surroundSegments;
  #rotationStore;
  #random;

  /** @param {Object} deps - as QueryAdapter's */
  constructor({ savedQueryService, fileAdapter, mediaProgressMemory, registry, surroundSegments, rotationStore, random = Math.random } = {}) {
    this.#savedQueryService = savedQueryService;
    this.#fileAdapter = fileAdapter || null;
    this.#mediaProgressMemory = mediaProgressMemory || null;
    this.#registry = registry || null;
    this.#surroundSegments = surroundSegments || null;
    this.#rotationStore = rotationStore || null;
    this.#random = random;
  }

  /**
   * Build a synthetic PlayableItem for a title card entry.
   * @param {Object} entry - Title card entry from items array
   * @param {string} place - `<query>:<index in the items array>`
   * @returns {PlayableItem}
   */
  titleCard(entry, place) {
    const image = pickOne(entry.image, this.#random);
    const imageUrl = image ? this.#resolveImageUrl(image) : null;

    const item = new PlayableItem({
      id: `titlecard:${place}`,
      source: 'titlecard',
      title: entry.text?.title || 'Title Card',
      mediaType: 'image',
      duration: entry.duration || 5,
      metadata: {
        contentFormat: 'titlecard',
      },
    });

    // Attach slideshow and titlecard as runtime properties
    // (same pattern as immich items — these are stamped post-construction)
    item.slideshow = {
      duration: entry.duration || 5,
      ...(entry.effect != null && { effect: entry.effect }),
      ...(entry.zoom != null && { zoom: entry.zoom }),
    };

    item.titlecard = {
      template: entry.template || 'centered',
      text: entry.text || {},
      ...(entry.theme != null && { theme: entry.theme }),
      ...(entry.css != null && { css: entry.css }),
      ...(imageUrl != null && { imageUrl }),
    };

    return item;
  }

  /**
   * Resolve an image content ID to a proxy URL.
   * @param {string} contentId - e.g. "immich:assetId"
   * @returns {string|null}
   */
  #resolveImageUrl(contentId) {
    const match = contentId.match(/^immich:(.+)$/);
    if (match) return `/api/v1/proxy/immich/assets/${match[1]}/original`;
    return null;
  }

  /**
   * Resolve a single content entry from the items array.
   * Dispatches by source type (freshvideo, immich, plex, surround-segments).
   * @param {Object} entry - Content entry with source, params, etc.
   * @param {{now: Date, limit?: number, fail?: Function}} options - `limit`: surround-segments
   *   only, the clips wanted. `fail(source, id)`: told of each part that could not be read;
   *   the rest is answered all the same
   * @returns {Promise<Array>}
   */
  async resolve(entry, { now, limit, fail = () => {} }) {
    // Composite items use `type`, flat-normalized items use `source`
    const src = entry.source || entry.type;

    if (src === 'reviewed-rotation') {
      return this.#resolveReviewedRotation(entry, { now, fail });
    }

    if (src === 'freshvideo') {
      return this.#resolveFreshVideo(entry, { now, fail });
    }

    if (src === 'immich') {
      return this.#resolveImmichQuery(entry, { now, fail });
    }

    if (src === 'surround-segments') {
      return this.#resolveSurroundSegments(entry, { limit, fail });
    }

    if (src === 'plex') {
      return this.#resolvePlexEntry(entry, { fail });
    }

    console.warn(`[QueryAdapter] Unknown content source: ${src}`);
    return [];
  }

  async #resolveReviewedRotation(entry, { now, fail }) {
    const { program, profile, timeZone } = entry.params || {};
    if (typeof profile !== 'string' || !profile || typeof timeZone !== 'string') return [];
    let day;
    try { day = localDay(now, timeZone).num; } catch { return []; }
    const rotation = this.#rotationStore?.read(program);
    if (!Array.isArray(rotation?.groups)) return [];
    const recordings = new Map();
    const recording = async (id) => {
      if (!recordings.has(id)) recordings.set(id, (async () => {
        try {
          const resolved = this.#registry?.resolve?.(id);
          const item = await resolved?.adapter?.getItem?.(resolved.localId);
          if (!item || item.id !== id || !['video','hls_video','dash_video'].includes(item.mediaType) || item.itemType === 'container') return null;
          // Plex plays the first media/part. Explicit streams take precedence;
          // older metadata without stream details may report an audio codec.
          const media = item.metadata?.Media?.[0];
          const part = media?.Part?.[0];
          const streams = Array.isArray(part?.Stream) ? part.Stream : [];
          const hasAudio = streams.length
            ? streams.some(stream => Number(stream?.streamType) === 2)
            : typeof media?.audioCodec === 'string' && !!media.audioCodec.trim();
          if (!part || !hasAudio) return null;
          return { item, timeline: this.#recordingTimeline(resolved.adapter, item) };
        } catch { fail('plex', id); return null; }
      })());
      return recordings.get(id);
    };
    const groups = [];
    for (const group of rotation.groups) {
      if (!group || !group.items || typeof group.items !== 'object' || Array.isArray(group.items)) continue;
      const approved = Object.entries(group.items).filter(([id, review]) =>
        /^plex:[0-9]+(?:#[0-9]+)?$/.test(id) && review?.status === 'approved' &&
        Array.isArray(review.profiles) && review.profiles.includes(profile) &&
        ['reviewer','reviewedAt','evidence'].every(key => typeof review[key] === 'string' && review[key].trim()));
      const output = [];
      if (group.source === 'video') {
        for (const [id] of approved) {
          if (id.includes('#')) continue;
          const resolved = await recording(id);
          if (resolved) {
            try {
              const source = this.#registry?.resolve?.(id);
              const playables = await source?.adapter?.resolvePlayables?.(source.localId);
              if (Array.isArray(playables) && playables.length === 1 && playables[0]?.id === id &&
                  ['video','hls_video','dash_video'].includes(playables[0].mediaType) && !playables.audio) output.push(playables[0]);
            } catch { fail('plex', id); /* unavailable recording */ }
          }
        }
      } else if (typeof group.source === 'string' && /^query:[a-z0-9-]+$/.test(group.source)) {
        const query = this.#savedQueryService.getQuery(group.source.slice(6));
        const source = query?.items?.length === 1 && query.items[0];
        if (!source || (source.source || source.type) !== 'surround-segments' || query.audio || source.audio || !this.#surroundSegments) continue;
        const allowed = new Map(approved);
        let sidecars;
        try { sidecars = this.#surroundSegments.read(source.params?.works); } catch { fail('surround-segments', null); continue; }
        const clips = segmentItems({ sidecars, params: { ...source.params, noRepeatSong: false, noRepeatRecording: false } });
        for (const clip of clips) {
          const review = allowed.get(clip.id);
          if (!review || review.segment?.start !== clip.segment.start || review.segment?.end !== clip.segment.end) continue;
          const resolved = await recording(clip.contentId);
          if (resolved) output.push({ ...resolved.item, ...clip, ...(resolved.timeline ? {contentTimeline:resolved.timeline} : {}), resumable:false, resumePosition:null });
        }
        if (source.params?.noRepeatSong || source.params?.noRepeatRecording) {
          // Apply the source's spacing policy after day rotation below.
          output.spacing = source.params;
        }
      }
      groups.push(output);
    }
    let result = rotateGroups(groups, day);
    const rules = groups.map(g => g.spacing).filter(Boolean);
    if (rules.length) result = avoidNeighbourRepeats(result, (a,b) => rules.some(rule =>
      (rule.noRepeatSong && a.song && a.song === b.song) ||
      (rule.noRepeatRecording && a.segment && b.segment && a.contentId === b.contentId)));
    return result;
  }

  /**
   * Resolve one named Plex item (episode, movie, playlist, show) to its
   * playables: `- type: plex, contentId: plex:663034`. Lets a saved list hold a
   * single known video, e.g. a fireplace with the root-level `audio:` playing
   * under it.
   * @param {Object} entry - `{ type: 'plex', contentId }`
   * @returns {Promise<Array>}
   */
  async #resolvePlexEntry(entry, { fail }) {
    const contentId = entry.contentId;
    if (typeof contentId !== 'string' || !/^plex:.+/.test(contentId)) {
      console.warn(`[QueryAdapter] plex entry needs contentId "plex:<id>", got: ${contentId}`);
      return [];
    }
    try {
      const resolved = this.#registry?.resolve?.(contentId);
      if (!resolved?.adapter?.resolvePlayables) {
        console.warn(`[QueryAdapter] plex entry not resolvable: ${contentId}`);
        return [];
      }
      return await resolved.adapter.resolvePlayables(resolved.localId) || [];
    } catch (err) {
      console.warn(`[QueryAdapter] plex entry failed: ${contentId}`, err.message);
      fail('plex', contentId);
      return [];
    }
  }

  /**
   * Resolve a freshvideo query to a single playable item.
   * Lists videos from each source, adds sourcePriority and date,
   * enriches with watch state, then applies freshvideo strategy.
   * @param {Object} query - Normalized query definition
   * @returns {Promise<Array>}
   */
  async #resolveFreshVideo(query, { now, fail }) {
    const sources = query.filters?.sources || [];
    if (sources.length === 0) return [];

    if (!this.#fileAdapter) {
      console.warn('[QueryAdapter] FileAdapter not available for freshvideo query');
      fail('files', null);
      return [];
    }

    const allItems = [];

    for (let i = 0; i < sources.length; i++) {
      const sourcePath = sources[i];
      const videoPath = `video/${sourcePath}`;

      try {
        const items = await this.#fileAdapter.getList(videoPath);

        for (const item of items) {
          if (item.itemType === 'container') continue;

          // Extract date from filename (YYYYMMDD.mp4 -> YYYYMMDD)
          const filename = item.localId?.split('/').pop() || '';
          const dateMatch = filename.match(/^(\d{8})/);
          const date = dateMatch ? dateMatch[1] : '00000000';

          const fullItem = await this.#fileAdapter.getItem(item.localId);
          if (!fullItem) continue;

          allItems.push({
            ...fullItem,
            date,
            sourcePriority: i,
            metadata: {
              ...fullItem.metadata,
              querySource: sourcePath,
              date,
            },
          });
        }
      } catch (err) {
        console.warn(`[QueryAdapter] Failed to list freshvideo source ${sourcePath}:`, err.message);
        fail('files', `files:${videoPath}`);
      }
    }

    if (allItems.length === 0) return [];

    // Enrich with watch state
    let enrichedItems = allItems;
    if (this.#mediaProgressMemory) {
      enrichedItems = await Promise.all(allItems.map(async (item) => {
        const mediaKey = item.localId || item.id?.replace(/^(files|media):/, '');
        const state = await this.#mediaProgressMemory.findProgress(mediaKey, 'files');
        const percent = state?.percent || 0;
        return {
          ...item,
          percent,
          watched: percent >= WATCHED_THRESHOLD,
        };
      }));
    }

    // Apply freshvideo strategy
    const context = {
      containerType: 'freshvideo',
      now,
    };

    const selected = ItemSelectionService.select(enrichedItems, context);

    // Use parent folder's show.jpg as thumbnail (channel branding > video frame)
    for (const item of selected) {
      const querySource = item.metadata?.querySource;
      if (!querySource || !this.#fileAdapter) continue;
      const folderPath = path.join(this.#fileAdapter.mediaBasePath, 'video', querySource);
      if (fileExists(path.join(folderPath, 'show.jpg'))) {
        item.thumbnail = `/api/v1/proxy/media/stream/${encodeURIComponent(`video/${querySource}/show.jpg`)}`;
      }
    }

    return selected;
  }

  /**
   * Resolve a surround-segments query: one clip per timed segment of the
   * sidecars in `params.works`, filtered and shuffled by segmentItems, each
   * played from the recording it was cut from with only its own window.
   *
   * The recording's own item supplies the transport (mediaUrl, mediaType,
   * thumbnail); the clip supplies identity (`<contentId>#<n>`), title and
   * window. `contentId` names the recording, so playback can find its
   * surround. A clip never resumes: the recording's saved position belongs to
   * the whole concert, not to any one piece of it.
   *
   * @param {Object} entry - Normalized query entry with params
   * @returns {Promise<Array>}
   */
  async #resolveSurroundSegments(entry, { limit, fail }) {
    if (!this.#surroundSegments) {
      console.warn('[QueryAdapter] Surround segment reader not available for surround-segments query');
      fail('surround-segments', null);
      return [];
    }
    const params = entry.params || {};
    const sidecars = this.#surroundSegments.read(params.works);
    const clips = segmentItems({ sidecars, params, rng: this.#random }).slice(0, limit);
    if (!clips.length) return [];

    const recordings = new Map();
    await Promise.all([...new Set(clips.map((clip) => clip.contentId))].map(async (contentId) => {
      try {
        const resolved = this.#registry?.resolve?.(contentId);
        const item = resolved?.adapter?.getItem ? await resolved.adapter.getItem(resolved.localId) : null;
        if (item) recordings.set(contentId, { item, contentTimeline: this.#recordingTimeline(resolved.adapter, item) });
        else console.warn(`[QueryAdapter] surround-segments recording not found: ${contentId}`);
      } catch (err) {
        console.warn(`[QueryAdapter] surround-segments recording failed: ${contentId}`, err.message);
        fail('surround-segments', contentId);
      }
    }));

    return clips.flatMap((clip) => {
      const recording = recordings.get(clip.contentId);
      if (!recording) return [];
      return [{
        ...recording.item,
        ...clip,
        description: clip.segment.description,
        clipSource: {
          contentId: clip.contentId,
          title: recording.item.title,
          duration: recording.item.duration,
          artist: recording.item.artist ?? recording.item.metadata?.artist ?? recording.item.metadata?.grandparentTitle,
          album: recording.item.album ?? recording.item.metadata?.album ?? recording.item.metadata?.parentTitle,
          description: recording.item.description ?? recording.item.metadata?.summary ?? recording.item.summary,
          thumbnail: recording.item.thumbnail,
        },
        ...(recording.contentTimeline ? { contentTimeline: recording.contentTimeline } : {}),
        resumable: false,
        resumePosition: null,
      }];
    });
  }

  /**
   * The recording's playback timeline, as `/play` would describe it: the
   * source's renderer/content origins (Plex: both 0 for these streams) and the
   * catalog end. A clip's window is in the recording's clock, so without the
   * origins the player cannot map position to it and the clip never ends.
   * Null when the source describes none (the player then defaults a direct
   * clip's origins itself).
   */
  #recordingTimeline(adapter, item) {
    if (!['video', 'hls_video', 'dash_video'].includes(item?.mediaType)) return null;
    const described = adapter?.describePlayback?.(item)?.contentTimeline;
    if (!described) return null;
    const known = Number.isFinite(item.duration) && item.duration > 0;
    return {
      expectedEndSeconds: known ? item.duration : null,
      provenance: known ? 'catalog' : 'unknown',
      clipStartSeconds: null,
      clipEndSeconds: null,
      rendererStartSeconds: described.rendererStartSeconds ?? null,
      contentStartSeconds: described.contentStartSeconds ?? null,
    };
  }

  /**
   * Resolve an immich query.
   * Date mode loops from yearFrom to the current year, searching each year for the
   * given month/day. People mode (`params.personIds`) gathers every photo of the
   * listed people. Tag mode (`params.tags`) gathers a hand-picked set: only the
   * assets carrying one of those tags. `query.instance` picks the Immich server (default `immich`).
   * @param {Object} query - Normalized query definition with params
   * @returns {Promise<Array>}
   */
  async #resolveImmichQuery(query, { now, fail }) {
    if (!this.#registry) {
      console.warn('[QueryAdapter] Registry not available for immich query');
      fail('immich', null);
      return [];
    }

    const instance = query.instance || 'immich';
    const adapter = this.#registry.get(instance);
    if (!adapter) {
      console.warn(`[QueryAdapter] Immich instance not registered: ${instance}`);
      fail(instance, null);
      return [];
    }

    const { mediaType, month, day, yearFrom, yearTo, tags = [], includeTags = [], personIds = [] } = query.params || {};
    let timeFiltered;
    if (tags.length) timeFiltered = await this.#searchImmichTags(adapter, query.params, () => fail(instance, null));
    else if (personIds.length) timeFiltered = await this.#searchImmichPeople(adapter, query.params, () => fail(instance, null));
    else timeFiltered = await this.#searchImmichDates(adapter, query, now, () => fail(instance, null));
    if (!timeFiltered) return [];

    // Tags are explicit inclusions (OR), independent of every date/time filter.
    // Merge before sorting/segmentation so overlap never creates duplicate clips.
    if (includeTags.length) {
      const taggedResults = await Promise.all(includeTags.map(tag =>
        adapter.search({ tags: [tag], mediaType: mediaType || undefined })
      ));
      const includedIds = new Set(timeFiltered.map(item => item.id));
      for (const result of taggedResults) {
        for (const item of result.items || []) {
          if (includedIds.has(item.id)) continue;
          includedIds.add(item.id);
          timeFiltered.push(item);
        }
      }
    }

    // Filter by mediaType if specified
    let filtered = mediaType
      ? timeFiltered.filter(item => item.mediaType === mediaType)
      : timeFiltered;

    // Exclude specific asset IDs
    if (query.exclude?.length > 0) {
      const excludeSet = new Set(query.exclude);
      const prefix = `${instance}:`;
      filtered = filtered.filter(item => {
        const assetId = item.id?.startsWith(prefix) ? item.id.slice(prefix.length) : item.id;
        return !excludeSet.has(assetId);
      });
    }

    return this.#finishImmichItems(filtered, query);
  }

  /**
   * People mode: every photo of the listed Immich people (person ids, as in the
   * Immich people URL). `match: any` (default) unions one search per person;
   * Immich itself ANDs a personIds list, which is what `match: all` sends.
   * Optional `yearFrom`/`yearTo` bound the capture year.
   * @returns {Promise<Array>}
   */
  async #searchImmichPeople(adapter, params, fail) {
    const { personIds, match = 'any', mediaType, yearFrom, yearTo } = params;
    const searches = match === 'all' ? [personIds] : personIds.map(id => [id]);
    const results = await Promise.all(searches.map(ids =>
      adapter.search({ personIds: ids, mediaType: mediaType || undefined }).catch(err => {
        console.warn(`[QueryAdapter] Immich people search failed for ${ids.join(',')}:`, err.message);
        fail();
        return { items: [] };
      })
    ));
    const seen = new Set();
    return results.flatMap(r => r.items || []).filter(item => {
      if (item.itemType === 'container' || !item.mediaType) return false;
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      const year = Number((item.metadata?.localDateTime || item.metadata?.capturedAt || '').slice(0, 4));
      if (yearFrom && !(year >= yearFrom)) return false;
      if (yearTo && !(year <= yearTo)) return false;
      return true;
    });
  }

  /**
   * Tag mode: only the assets carrying one of the listed tags, within the
   * optional `yearFrom`/`yearTo` capture years. A tag that does not exist (or a
   * failed search) contributes nothing; it never widens the selection.
   * @returns {Promise<Array>}
   */
  async #searchImmichTags(adapter, params, fail) {
    const { tags, mediaType, yearFrom, yearTo } = params;
    const results = await Promise.all(tags.map(tag =>
      adapter.search({ tags: [tag], mediaType: mediaType || undefined }).catch(err => {
        console.warn(`[QueryAdapter] Immich tag search failed for ${tag}:`, err.message);
        fail();
        return { items: [] };
      })
    ));
    const byId = new Map();
    for (const item of results.flatMap(r => r.items || [])) {
      if (item.itemType === 'container' || !item.mediaType) continue;
      const year = Number((item.metadata?.localDateTime || item.metadata?.capturedAt || '').slice(0, 4));
      if (yearFrom && !(year >= yearFrom)) continue;
      if (yearTo && !(year <= yearTo)) continue;
      byId.set(item.id, item);
    }
    return [...byId.values()];
  }

  /**
   * Date mode: assets captured on month/day in each year from yearFrom.
   * @returns {Promise<Array|null>} null when the query lacks its date params
   */
  async #searchImmichDates(adapter, query, now, fail) {
    const { mediaType, month, day, yearFrom, yearTo } = query.params;
    if (!month || !day || !yearFrom) {
      console.warn('[QueryAdapter] Immich query missing required params (month, day, yearFrom) or personIds');
      return null;
    }

    const lastYear = yearTo || now.getFullYear();
    const paddedMonth = String(month).padStart(2, '0');
    const paddedDay = String(day).padStart(2, '0');
    const targetDate = `${paddedMonth}-${paddedDay}`;

    // Search each year with a ±1 day UTC window to cover all timezones,
    // then post-filter by the asset's local date (from filename)
    const yearPromises = [];
    for (let year = yearFrom; year <= lastYear; year++) {
      const dayBefore = new Date(Date.UTC(year, month - 1, day - 1));
      const dayAfter = new Date(Date.UTC(year, month - 1, day + 1, 23, 59, 59, 999));
      yearPromises.push(
        adapter.search({
          mediaType: mediaType || undefined,
          dateFrom: dayBefore.toISOString(),
          dateTo: dayAfter.toISOString(),
        }).catch(err => {
          console.warn(`[QueryAdapter] Immich search failed for ${year}:`, err.message);
          fail();
          return { items: [] };
        })
      );
    }

    const results = await Promise.all(yearPromises);
    const allItems = results.flatMap(r => r.items || []);

    // Dedupe by ID
    const seen = new Set();
    const deduped = allItems.filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });

    // Post-filter by the capture-place calendar date, never by the UTC instant.
    // Immich's localDateTime is a wall clock serialized with a misleading Z;
    // normalized filenames are the fallback for older imports that lost timezone.
    const dateFiltered = deduped.filter(item => {
      const localDate = item.metadata?.localDateTime?.slice(0, 10);
      const filenameDate = (item.title || '').match(/(\d{4}-\d{2}-\d{2})/)?.[1];
      const captureDate = localDate || filenameDate;
      return captureDate?.slice(5) === targetDate;
    });

    // Apply date-specific time filters (e.g. timeFilter: { "2021-03-04": { from: "20:00" } })
    // Parses date and HH.MM from filename since immich search doesn't return EXIF capturedAt
    let timeFiltered = dateFiltered;
    if (query.timeFilter) {
      timeFiltered = dateFiltered.filter(item => {
        const titleMatch = (item.title || '').match(/(\d{4}-\d{2}-\d{2})[\s_](\d{2})[.](\d{2})/);
        if (!titleMatch) return true;
        const itemDate = titleMatch[1];
        const rule = query.timeFilter[itemDate];
        if (!rule) return true; // no rule for this date — keep it
        const hhmm = `${titleMatch[2]}:${titleMatch[3]}`;
        if (rule.from && hhmm < rule.from) return false;
        if (rule.to && hhmm > rule.to) return false;
        return true;
      });
    }

    return timeFiltered;
  }

  /**
   * Shared tail for every Immich entry: slideshow stamp, sort, video rules.
   * @returns {Array}
   */
  #finishImmichItems(filtered, query) {
    // Stamp slideshow config on all items (images and videos)
    if (query.slideshow) {
      for (const item of filtered) {
        item.slideshow = query.slideshow;
      }
    }

    // Sort if specified
    const getDate = (item) => item.metadata?.localDateTime
      || item.metadata?.capturedAt || item.title || '';
    if (query.sort) {
      const getDay = (item) => getDate(item).slice(0, 10);
      const getTime = (item) => getDate(item).slice(10);

      if (query.sort === 'random') {
        filtered = mixBursts(filtered, { dateOf: getDate, random: this.#random });
      } else if (query.sort === 'date_desc') {
        filtered.sort((a, b) => getDate(b).localeCompare(getDate(a)));
      } else if (query.sort === 'date_asc') {
        filtered.sort((a, b) => getDate(a).localeCompare(getDate(b)));
      } else if (query.sort === 'day_desc_time_asc') {
        filtered.sort((a, b) => {
          const dayCmp = getDay(b).localeCompare(getDay(a));
          return dayCmp !== 0 ? dayCmp : getTime(a).localeCompare(getTime(b));
        });
      } else if (query.sort === 'day_asc_time_desc') {
        filtered.sort((a, b) => {
          const dayCmp = getDay(a).localeCompare(getDay(b));
          return dayCmp !== 0 ? dayCmp : getTime(b).localeCompare(getTime(a));
        });
      }
    }

    // `mixWithin: month` (or year, or season) keeps those in order and shuffles inside
    // each, so near-identical shots of one sequence do not play back to back.
    if (query.mixWithin && query.sort !== 'random') {
      filtered = mixBursts(filtered, { dateOf: getDate, within: query.mixWithin, random: this.#random });
    }

    // Named windows (`clips`) play one chosen part of a video. They are set
    // before videoRules, whose even sampling then leaves those videos alone.
    if (query.clips) filtered = filtered.map(item => this.#applyClip(item, query.clips));

    // Expand long videos into segments if videoRules specified
    if (query.videoRules) {
      const { maxDuration, segmentCount, segmentLength, shader } = query.videoRules;
      if (shader) {
        for (const item of filtered) {
          if (item.mediaType === 'video') item.shader = shader;
        }
      }
      if (maxDuration && segmentCount && segmentLength) {
        const expanded = [];
        for (const item of filtered) {
          if (item.segment || item.mediaType !== 'video' || !item.duration || item.duration <= maxDuration * 1.1) {
            expanded.push(item);
            continue;
          }
          const zoneDuration = item.duration / segmentCount;
          for (let i = 0; i < segmentCount; i++) {
            const start = Math.floor(i * zoneDuration);
            const end = Math.min(start + segmentLength, item.duration);
            expanded.push({
              ...item,
              id: `${item.id}#seg${i}`,
              duration: end - start,
              clipSource: {
                contentId: item.id, duration: item.duration, title: item.title,
                thumbnail: item.thumbnail, description: item.description,
              },
              segment: { start, end, index: i, total: segmentCount },
            });
          }
        }
        filtered = expanded;
      }
    }

    return filtered;
  }

  /**
   * Cut a video to the window the query names for it: `clips: { <asset>: { start, end } }`,
   * in seconds of the recording. A window that is not inside the video is ignored,
   * so a typo plays the whole video instead of nothing.
   */
  #applyClip(item, clips) {
    const assetId = item.id?.slice(item.id.indexOf(':') + 1);
    const clip = clips[assetId];
    if (!clip || item.mediaType !== 'video') return item;
    const start = Number(clip.start ?? 0);
    const end = Math.min(Number(clip.end ?? item.duration), item.duration || Infinity);
    if (!(start >= 0) || !Number.isFinite(end) || !(end > start)) {
      console.warn(`[QueryAdapter] Ignoring clip window for ${item.id}: ${clip.start}-${clip.end}`);
      return item;
    }
    return {
      ...item,
      id: `${item.id}#clip`,
      duration: end - start,
      clipSource: {
        contentId: item.id, duration: item.duration, title: item.title,
        thumbnail: item.thumbnail, description: item.description,
      },
      segment: { start, end, index: 0, total: 1 },
    };
  }
}
