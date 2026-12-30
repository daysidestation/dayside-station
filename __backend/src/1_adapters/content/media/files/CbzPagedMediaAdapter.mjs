import { createHash } from 'node:crypto';
import { IPagedMediaGateway } from '../../../../../../__app_modules/media/media-library/server/application/agents/paged-media-toc/ports/IPagedMediaGateway.mjs';
import { CbzLibrary } from './CbzLibrary.mjs';

/** Only explicitly configured local folders can send pages to the TOC agent.
 * Unqualified addresses retain the existing remote provider's semantics. */
export class CbzPagedMediaAdapter extends IPagedMediaGateway {
  #library;
  #series;
  #remote;
  #issued = new Map();

  constructor({ mediaDir, series, remote }) {
    super();
    this.#library = new CbzLibrary(mediaDir);
    this.#series = series;
    this.#remote = remote;
  }

  async getRecentBooks(seriesId, limit) {
    if (!String(seriesId).startsWith('files:')) return this.#remote.getRecentBooks(seriesId, limit);
    if (!this.#series().includes(seriesId)) throw new Error('Unconfigured CBZ series');
    const books = await this.#library.recent(seriesId.slice(6), limit);
    return books.map(book => {
      const id = 'cbz-' + createHash('sha256').update(book.id).digest('hex');
      this.#issued.set(id, { seriesId, file: book.id });
      return { ...book, id };
    });
  }

  getPageImage(id, page) { return this.#fetch(id, page, false); }
  getPageThumbnail(id, page) { return this.#fetch(id, page, true); }

  async #fetch(id, page, thumbnail) {
    if (!String(id).startsWith('cbz-')) {
      return thumbnail ? this.#remote.getPageThumbnail(id, page) : this.#remote.getPageImage(id, page);
    }
    const issue = this.#issued.get(id);
    if (!issue || !this.#series().includes(issue.seriesId)) throw new Error('Unknown local issue');
    const { body, mimeType } = await this.#library.page(issue.file, page, thumbnail);
    return { imageDataUri: 'data:' + mimeType + ';base64,' + body.toString('base64'), sizeBytes: body.length };
  }
}
