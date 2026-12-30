import { IFactReader } from '../../../application/ports/IFactReader.mjs';
import { QueueService } from '../../../domain/services/QueueService.mjs';

/**
 * `played`: whether, when and how often the household played a title, from its watch
 * progress. Nothing is filed for one person there, so theirs is not known.
 */
export class PlayedFacts extends IFactReader {
  #catalog;
  #progress;

  /**
   * @param {Object} deps
   * @param {import('../../../application/ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
   * @param {{findProgress: Function}} deps.mediaProgressMemory
   */
  constructor({ contentCatalog, mediaProgressMemory }) {
    super();
    this.#catalog = contentCatalog;
    this.#progress = mediaProgressMemory;
  }

  async read(asks) {
    return Promise.all(asks.map(async (ask) => [ask, ask.by === 'household' ? await this.#played(ask.subject) : { known: false }]));
  }

  async #played(id) {
    try {
      const resolution = this.#catalog.resolveSource(String(id).split(':')[0], id);
      if (!resolution) return { known: false };
      const state = await this.#progress.findProgress(id, await this.#catalog.progressNamespace(resolution, id));
      return {
        known: true,
        done: Boolean(state) && QueueService.isWatched(state),
        ...(state?.lastPlayed && { at: state.lastPlayed }),
        count: state?.playCount ?? 0,
      };
    } catch {
      return { known: false, failed: true };
    }
  }
}

export default PlayedFacts;
