import { IFitnessContentCatalog } from '../application/ports/IFitnessContentCatalog.mjs';
import { STARTER_FITNESS_LIBRARY } from '../../portable/contentScope.mjs';

const isStarter = (id) => String(id ?? '').startsWith('starter:');
const inOrder = (a, b) => a.number - b.number || a.item.id.localeCompare(b.item.id);

/**
 * Workout shows installed from the Starter Library, beside the household's own.
 *
 * Wraps the household's catalog, which may be absent, and answers for `starter:`
 * ids itself. Such an id is never shortened or given another source, so it means
 * the same thing wherever it is read back. A Fitness show is an installed show
 * whose id starts with `starter:fitness/`; its items carry the library id that
 * contentScope.mjs allows, and any other starter item carries none.
 */
export class StarterFitnessCatalog extends IFitnessContentCatalog {
  /**
   * @param {object} deps
   * @param {IFitnessContentCatalog|null} deps.household - the configured source's catalog
   * @param {{getList: Function}} deps.starters - the `starter` content source
   * @param {object|null} [deps.contentQueryService]
   * @param {Array<string|null>} [deps.wholeLibraryIds] - menu ids that list the whole Fitness library
   */
  constructor({ household = null, starters, contentQueryService = null, wholeLibraryIds = [] }) {
    super();
    if (!starters) throw new Error('StarterFitnessCatalog requires the starter source');
    this.household = household;
    this.starters = starters;
    this.contentQueryService = contentQueryService;
    this.wholeLibraryIds = new Set(wholeLibraryIds.filter(Boolean).map(String));
  }

  #own() {
    if (!this.household) throw new Error('Fitness content adapter not configured');
    return this.household;
  }

  #isWholeLibrary(id) {
    const localId = this.household ? this.household.canonicalize(id).localId : String(id);
    return this.wholeLibraryIds.has(localId.replace(/\/$/, ''));
  }

  /** What is installed now, read once so one answer never mixes two states. */
  async #installed() {
    const items = await this.starters.getList();
    const shows = new Map();
    for (const item of items) {
      if (item.metadata.type === 'show' && item.id.startsWith(`${STARTER_FITNESS_LIBRARY}/`)) shows.set(item.id, { item, seasons: new Map(), episodes: [] });
    }
    for (const item of items) {
      const show = item.metadata.type === 'season' && shows.get(item.metadata.showId);
      if (show) show.seasons.set(item.id, { item, number: item.metadata.index ?? show.seasons.size + 1 });
    }
    for (const item of items) {
      const show = item.metadata.type === 'episode' && item.mediaUrl && shows.get(item.metadata.showId);
      const { seasonId } = item.metadata;
      // An episode whose season was withdrawn has no place on the show page.
      if (show && (!seasonId || show.seasons.has(seasonId))) show.episodes.push({ item, number: item.metadata.index ?? 0 });
    }
    return { items, shows };
  }

  #show({ item, episodes }) {
    return {
      id: item.id, source: 'starter', localId: item.id, itemType: 'container',
      title: item.title, thumbnail: item.thumbnail, childCount: episodes.length,
      metadata: {
        type: 'show', summary: item.description ?? null, labels: [],
        leafCount: episodes.length, contentLibraryId: STARTER_FITNESS_LIBRARY,
      },
    };
  }

  #season(show, { item, number }) {
    const count = show.episodes.filter((episode) => episode.item.metadata.seasonId === item.id).length;
    return {
      ...this.#show(show), id: item.id, localId: item.id, title: item.title,
      thumbnail: item.thumbnail ?? show.item.thumbnail, childCount: count,
      metadata: {
        type: 'season', summary: item.description ?? null, labels: [], itemIndex: number, leafCount: count,
        parentId: show.item.id, parentTitle: show.item.title, parentType: 'show', parentThumb: show.item.thumbnail,
        contentLibraryId: STARTER_FITNESS_LIBRARY,
      },
    };
  }

  #episode(show, { item, number }) {
    const { seasonId, parentIndex, seasonTitle } = item.metadata;
    const season = show.seasons.get(seasonId);
    const seasonNumber = season?.number ?? parentIndex ?? 1;
    return {
      ...item, localId: item.id, itemType: 'leaf', thumbnail: item.thumbnail ?? show.item.thumbnail,
      metadata: {
        ...item.metadata, summary: item.description ?? null, labels: [], itemIndex: number, completedPlayCount: 0,
        // The show page draws its grid season by season, so every episode names one.
        parentId: seasonId ?? `${show.item.id}/season-${seasonNumber}`, parentIndex: seasonNumber, parentType: 'season',
        parentTitle: season?.item.title ?? seasonTitle ?? `Season ${seasonNumber}`,
        parentThumb: season?.item.thumbnail ?? show.item.thumbnail,
        grandparentId: show.item.id, grandparentTitle: show.item.title, grandparentType: 'show',
        showContentId: show.item.id, contentLibraryId: STARTER_FITNESS_LIBRARY,
      },
    };
  }

  #episodes(show, seasonId = null) {
    const seasonNumber = ({ item }) => show.seasons.get(item.metadata.seasonId)?.number ?? item.metadata.parentIndex ?? 1;
    return show.episodes.filter(({ item }) => !seasonId || item.metadata.seasonId === seasonId)
      .sort((a, b) => seasonNumber(a) - seasonNumber(b) || inOrder(a, b))
      .map((episode) => this.#episode(show, episode));
  }

  async listInstalledShows() {
    const { shows } = await this.#installed();
    return [...shows.values()].map((show) => this.#show(show)).map(({ id, title, metadata }) => (
      { id, title, type: metadata.type, episodeCount: metadata.leafCount || null }
    ));
  }

  readsLive(contentId) { return isStarter(contentId); }

  async serves(contentId = null) {
    if (this.household || isStarter(contentId)) return true;
    return contentId != null && this.#isWholeLibrary(contentId) && (await this.#installed()).shows.size > 0;
  }

  canonicalize(contentId) {
    if (isStarter(contentId)) return { contentId: String(contentId), localId: String(contentId), source: 'starter' };
    return this.#own().canonicalize(contentId);
  }

  async resolvePlayables(contentId) {
    if (!isStarter(contentId)) return this.#own().resolvePlayables(contentId);
    const { shows } = await this.#installed();
    for (const show of shows.values()) {
      if (show.item.id === contentId) return this.#episodes(show);
      if (show.seasons.has(contentId)) return this.#episodes(show, contentId);
      const episode = show.episodes.find(({ item }) => item.id === contentId);
      if (episode) return [this.#episode(show, episode)];
    }
    return [];
  }

  async enrichWatchState(items, contentId) {
    if (!isStarter(contentId)) return this.#own().enrichWatchState(items, contentId);
    return this.contentQueryService ? this.contentQueryService.enrichWithWatchState(items, 'starter', contentId) : items;
  }

  async getItem(contentId) {
    if (!isStarter(contentId)) return this.#own().getItem(contentId);
    const { items, shows } = await this.#installed();
    for (const show of shows.values()) {
      if (show.item.id === contentId) return this.#show(show);
      if (show.seasons.has(contentId)) return this.#season(show, show.seasons.get(contentId));
      const episode = show.episodes.find(({ item }) => item.id === contentId);
      if (episode) return this.#episode(show, episode);
    }
    const other = items.find((item) => item.id === contentId);
    // Installed, but not a workout: no library id, so the scope check refuses it.
    return other ? { id: other.id, source: 'starter', localId: other.id, title: other.title, metadata: { type: other.metadata.type } } : null;
  }

  async getContainerInfo(contentId) {
    if (!isStarter(contentId)) return this.#own().getContainerInfo(contentId);
    const item = await this.getItem(contentId);
    if (!item) return null;
    return {
      type: item.metadata.type, title: item.title, summary: item.metadata.summary ?? null, image: item.thumbnail,
      labels: [], childCount: item.childCount ?? null, parentContentId: item.metadata.parentId ?? null,
    };
  }

  async listConfiguredShows() { return this.#own().listConfiguredShows(); }

  async collectionShowIds(collectionId) {
    if (isStarter(collectionId)) return (await this.listCollectionItems(collectionId)).map((show) => show.id);
    return this.#own().collectionShowIds(collectionId);
  }

  /** The household's own items, then the installed shows when the menu is the whole library. */
  async listCollectionItems(collectionId) {
    const own = this.household && !isStarter(collectionId) ? await this.household.listCollectionItems(collectionId) : [];
    if (collectionId !== STARTER_FITNESS_LIBRARY && (isStarter(collectionId) || !this.#isWholeLibrary(collectionId))) return own;
    const { shows } = await this.#installed();
    return [...own, ...[...shows.values()].map((show) => this.#show(show))];
  }

  async describeItem(contentId) {
    if (!isStarter(contentId)) return this.#own().describeItem(contentId);
    return this.describeFrom(await this.getItem(contentId), null);
  }

  describeFrom(item, info) {
    if (!isStarter(item?.id)) return this.household?.describeFrom(item, info) ?? null;
    return {
      title: item.title, description: item.metadata.summary ?? null, labels: [],
      duration: item.duration ?? null, seasonIndex: item.metadata.parentIndex ?? null,
    };
  }

  async enrichConfiguredPlaylists(config) { return this.household ? this.household.enrichConfiguredPlaylists(config) : config; }
  async getGovernedItems(labels, options) { return this.#own().getGovernedItems(labels, options); }
}

export default StarterFitnessCatalog;
