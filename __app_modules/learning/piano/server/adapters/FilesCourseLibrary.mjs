import path from 'node:path';
import { loadYamlSafe } from '#system/utils/FileIO.mjs';

/**
 * Video courses kept as ordinary folders in the household's media.
 *
 *   <collection>/<course>/metadata.yml      title, summary, labels, lessons: { <file name>: title }
 *   <collection>/<course>/show.jpg          the course's poster
 *   <collection>/<course>/01-first.mp4      a lesson; 01-first.jpg beside it is its picture
 *   <collection>/<course>/<unit>/01-….mp4   the same, one folder deeper, when a course has units
 *
 * Lessons and units run in file-name order. Ids are the content ids the shared
 * player already understands: `files:<path>`. Everything is read through the
 * files source, so its private-folder rules apply here too. `getPlayableEpisodes`
 * answers in the shape the Plex-backed playable service uses; `children` and
 * `metadata` answer in the shape of Piano's Plex directory client.
 */
const byName = (a, b) => a.localId.localeCompare(b.localId, 'en', { numeric: true });
const stemOf = (localId) => path.posix.basename(localId).replace(/\.[^.]+$/, '');
/** "03-hot-cross-buns" reads "Hot cross buns" until metadata.yml names it. */
const readable = (stem) => {
  const words = stem.replace(/^\d+[\s._-]*/, '').replace(/[-_]+/g, ' ').trim() || stem;
  return words[0].toUpperCase() + words.slice(1);
};

export class FilesCourseLibrary {
  #files;
  #readSettings;

  constructor({ files, readSettings = loadYamlSafe }) {
    if (!files) throw new Error('FilesCourseLibrary requires the files content source');
    this.#files = files;
    this.#readSettings = readSettings;
  }

  #settings(folderId) {
    const folder = this.#files.resolveFilePath(folderId.replace(/^files:/, ''));
    return (folder && this.#readSettings(path.join(folder, 'metadata'))) || {};
  }

  /** The folders of a collection, each one a course. */
  async children(collectionId) {
    const items = await this.#files.getList(collectionId);
    return items.filter((item) => item.itemType === 'container').sort(byName)
      .map((item) => ({ ratingKey: item.id, title: item.title, thumb: item.thumbnail ?? null }));
  }

  async metadata(courseId) {
    const item = await this.#files.getItem(courseId);
    return item ? { ratingKey: item.id, title: item.title, thumb: item.thumbnail ?? null } : null;
  }

  async getPlayableEpisodes(courseId) {
    const course = await this.#files.getItem(courseId);
    if (course?.itemType !== 'container') return { compoundId: courseId, showId: courseId, items: [], parents: null, info: null, containerItem: null };
    const settings = this.#settings(courseId);
    const contents = await this.#files.getList(courseId);
    const folders = contents.filter((item) => item.itemType === 'container').sort(byName);
    const units = [];
    if (contents.some((item) => item.mediaType === 'video')) units.push({ folder: course, contents, settings });
    for (const folder of folders) {
      const inside = await this.#files.getList(folder.id);
      if (inside.some((item) => item.mediaType === 'video')) units.push({ folder, contents: inside, settings: this.#settings(folder.id) });
    }
    const items = units.flatMap((unit, index) => this.#lessons(unit, index + 1));
    return {
      compoundId: course.id,
      showId: course.id,
      items,
      parents: units.length ? Object.fromEntries(units.map(({ folder }, index) => [folder.id, {
        index: index + 1, title: folder.title, thumbnail: folder.thumbnail ?? null, type: 'season',
      }])) : null,
      info: {
        title: course.title, image: course.thumbnail ?? null, summary: settings.summary ?? null,
        labels: Array.isArray(settings.labels) ? settings.labels.map(String) : [], type: 'show',
      },
      containerItem: null,
    };
  }

  #lessons({ folder, contents, settings }, parentIndex) {
    const pictures = new Map(contents.filter((item) => item.mediaType === 'image').map((item) => [stemOf(item.localId), item.imageUrl]));
    return contents.filter((item) => item.mediaType === 'video').sort(byName).map((item, index) => {
      const stem = stemOf(item.localId);
      const title = settings.lessons?.[stem] ?? readable(stem);
      const image = pictures.get(stem) ?? item.thumbnail ?? null;
      return {
        id: item.id, contentId: item.id, title, label: title, type: 'episode', itemType: 'leaf',
        duration: item.duration ?? null, image, thumbnail: image, itemIndex: index + 1,
        parentId: folder.id, parentIndex, parentTitle: folder.title,
      };
    });
  }
}

export default FilesCourseLibrary;
