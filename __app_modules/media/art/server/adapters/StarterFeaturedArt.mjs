/** The collection name that asks for installed Starter Library artwork. */
export const STARTER_COLLECTION = 'starter';

/**
 * Featured artwork with the installed Starter Library behind the household's own.
 * Starter art shows when the household has no artwork, or when a screen asks for
 * the `starter` collection. A household collection with that name wins.
 */
export class StarterFeaturedArt {
  #library; #art; #ownsName; #lastId = null;

  constructor({ library, artSource, collections = {} }) {
    this.#library = library;
    this.#art = artSource;
    this.#ownsName = Object.hasOwn(collections, STARTER_COLLECTION);
  }

  async selectFeatured(options = {}) {
    if (options.collection === STARTER_COLLECTION && !this.#ownsName) {
      const starter = await this.#next();
      if (!starter) throw new Error('No artwork available');
      return starter;
    }
    try {
      return await this.#art.selectFeatured(options);
    } catch (error) {
      const starter = await this.#next();
      if (!starter) throw error;
      return starter;
    }
  }

  // In order, one after the other: a small set should not repeat a picture.
  async #next() {
    const works = (await this.#library.listInstalledItems('artwork'))
      .map(item => ({ item, image: item.assets.find(asset => asset.role === 'artwork' && asset.mime?.startsWith('image/')) }))
      .filter(work => work.image);
    if (!works.length) return null;
    const { item, image } = works[(works.findIndex(work => work.item.id === this.#lastId) + 1) % works.length];
    this.#lastId = item.id;
    const { title, artist, creator, date, year, width, height } = item.metadata;
    return {
      mode: 'single',
      panels: [{ image: image.url, meta: { title, artist: artist ?? creator, date: date ?? year, width, height } }],
      starter: { id: item.id, metadata: item.metadata, credits: item.credits },
    };
  }
}
