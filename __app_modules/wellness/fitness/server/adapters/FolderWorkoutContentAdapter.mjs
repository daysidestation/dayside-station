import path from 'node:path';
import { fileExists, loadYamlSafe } from '#system/utils/FileIO.mjs';

const strip = (id) => String(id ?? '').replace(/^files:/, '');
const clean = (id) => path.posix.normalize(strip(id)).replace(/\/$/, '');
const titleFrom = (file) => path.posix.basename(file, path.posix.extname(file))
  .replace(/^\d+[-_. ]+/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const labelsOf = (settings) => (Array.isArray(settings?.labels) ? settings.labels.map(String) : []);

/** Which season each named video is in, and its place there. */
function seasonsOf(settings) {
  const seasons = Array.isArray(settings.seasons) ? settings.seasons : [];
  const placed = new Map();
  let number = 0;
  for (const season of seasons) {
    const title = season?.title ? String(season.title) : null;
    const index = title?.toLowerCase() === 'specials' ? 0 : (number += 1);
    (season?.episodes ?? []).forEach((name, at) => placed.set(String(name), { index, title: title ?? `Season ${index}`, itemIndex: at + 1 }));
  }
  return placed;
}

/**
 * Workout videos kept in the household's own media folder, seen as Fitness
 * shows. Wraps the `files` content source: each folder inside the library
 * folder is a show, and each video in it is an episode, in name order. A folder
 * that holds only folders is a category: its shows are listed with the rest.
 *
 * A show folder may hold `show.jpg` (its poster), `<video name>.jpg` (an
 * episode's picture) and `metadata.yml`:
 *   title, summary, labels: [...], episodes: { <video name>: { title, summary } }
 *   seasons: [{ title, episodes: [<video name>, ...] }]
 * Without `seasons`, and for a video none of them names, it is all one season.
 * One called Specials is season 0, which every season list puts last.
 *
 * Items inside the library folder carry `metadata.contentLibraryId`, which
 * contentScope.mjs checks. Anything outside carries none, so it is refused.
 */
export class FolderWorkoutContentAdapter {
  source = 'files';

  constructor({ files, library }) {
    if (!files) throw new Error('FolderWorkoutContentAdapter requires the files source');
    this.files = files;
    this.library = library ? clean(library) : null;
  }

  #libraryOf(localId) {
    return this.library && localId.startsWith(`${this.library}/`) ? this.library : null;
  }

  #settings(folder) {
    const full = this.files.getFullPath(folder);
    return (full && loadYamlSafe(path.join(full, 'metadata'))) || {};
  }

  #show(item) {
    const localId = clean(item.localId);
    const settings = this.#settings(localId);
    return {
      id: `files:${localId}`, source: 'files', localId, itemType: 'container',
      title: settings.title || item.title, thumbnail: item.thumbnail, childCount: item.childCount,
      metadata: {
        type: 'show', summary: settings.summary ?? null, labels: labelsOf(settings),
        leafCount: item.childCount, contentLibraryId: this.#libraryOf(localId),
      },
    };
  }

  #episode(item, { folder, settings, seasons, index }) {
    const localId = clean(item.localId);
    const name = path.posix.basename(localId, path.posix.extname(localId));
    const own = settings.episodes?.[name] || {};
    const picture = `${path.posix.dirname(localId)}/${name}.jpg`;
    const pictureFile = this.files.getFullPath(picture);
    const season = seasons.get(name) ?? { index: 1, title: 'Season 1', itemIndex: index + 1 };
    const poster = `${folder}/show.jpg`;
    const posterFile = this.files.getFullPath(poster);
    return {
      ...item, id: `files:${localId}`, localId, itemType: 'leaf',
      title: own.title || titleFrom(localId),
      thumbnail: pictureFile && fileExists(pictureFile)
        ? `/api/v1/proxy/media/stream/${encodeURIComponent(picture)}` : item.thumbnail,
      metadata: {
        type: 'episode', summary: own.summary ?? null, itemIndex: season.itemIndex, labels: labelsOf(settings),
        // The show page draws its grid season by season, so every episode names one.
        parentId: `files:${folder}/season-${season.index}`, parentIndex: season.index, parentTitle: season.title, parentType: 'season',
        parentThumb: posterFile && fileExists(posterFile) ? `/api/v1/proxy/media/stream/${encodeURIComponent(poster)}` : null,
        // With its source, so whoever draws the show's picture asks the right one.
        grandparentId: `files:${folder}`, grandparentTitle: settings.title || titleFrom(folder), grandparentType: 'show',
        contentLibraryId: this.#libraryOf(localId),
      },
    };
  }

  async #episodesIn(folder) {
    const videos = (await this.files.resolvePlayables(folder)).filter((item) => item.mediaType === 'video');
    videos.sort((a, b) => a.localId.localeCompare(b.localId, 'en', { numeric: true }));
    const settings = this.#settings(folder);
    const seasons = seasonsOf(settings);
    return videos.map((item, index) => this.#episode(item, { folder, settings, seasons, index }));
  }

  async getItem(id) {
    const localId = clean(id);
    const item = await this.files.getItem(localId);
    if (!item) return null;
    if (item.itemType === 'container') return this.#show(item);
    if (item.mediaType !== 'video') return null;
    return (await this.#episodesIn(path.posix.dirname(localId))).find((episode) => episode.localId === clean(item.localId)) ?? null;
  }

  /** The shows in a folder. A collection is the library folder, or a folder inside it. */
  async getList(id) {
    const items = await this.files.getList(clean(id));
    return items.filter((item) => item.itemType === 'container').map((item) => this.#show(item));
  }

  async listShows() {
    if (!this.library) return [];
    const shows = [];
    for (const show of await this.getList(this.library)) {
      const inside = await this.files.getList(show.localId);
      if (inside.length && inside.every((item) => item.itemType === 'container')) shows.push(...await this.getList(show.localId));
      else shows.push(show);
    }
    return shows;
  }

  async resolvePlayables(id) {
    const item = await this.files.getItem(clean(id));
    if (!item) return [];
    if (item.itemType === 'container') return this.#episodesIn(clean(id));
    const episode = await this.getItem(id);
    return episode ? [episode] : [];
  }

  async getContainerInfo(id) {
    const item = await this.getItem(id);
    if (!item) return null;
    return {
      type: item.metadata.type, title: item.title, summary: item.metadata.summary, image: item.thumbnail,
      labels: item.metadata.labels, childCount: item.childCount ?? null,
    };
  }
}

export default FolderWorkoutContentAdapter;
