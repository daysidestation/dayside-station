import { Readable } from 'node:stream';
import { IPageImageSource } from "../../../../__capabilities/content-catalog/server/application/proxy/ports/IPageImageSource.mjs";

const PAGE_COUNT_TTL_MS = 5 * 60 * 1000;
const MAX_BOOKS = 500;

/**
 * Komga as the source of single book pages.
 *
 * It asks Komga directly, with the proxy adapter's address and credentials, so an
 * upstream failure arrives as a failure and never as the generic proxy's placeholder.
 */
export class KomgaPageImageSource extends IPageImageSource {
  #adapter;
  #fetch;
  #now;
  #ttlMs;
  #maxBooks;
  #counts = new Map(); // bookId -> { pageCount, expiresAt }
  #pending = new Map(); // bookId -> Promise of a pageCount answer

  constructor({ adapter = null, fetchFn = globalThis.fetch, now = Date.now, pageCountTtlMs = PAGE_COUNT_TTL_MS, maxBooks = MAX_BOOKS } = {}) {
    super();
    this.#adapter = adapter;
    this.#fetch = fetchFn;
    this.#now = now;
    this.#ttlMs = pageCountTtlMs;
    this.#maxBooks = maxBooks;
  }

  async pageCount(bookId) {
    if (!this.#adapter?.isConfigured?.()) return { kind: 'unconfigured' };
    const known = this.#counts.get(bookId);
    if (known && known.expiresAt > this.#now()) return { kind: 'found', pageCount: known.pageCount };
    this.#counts.delete(bookId);

    const pending = this.#pending.get(bookId);
    if (pending) return pending;
    const request = this.#fetchPageCount(bookId).finally(() => this.#pending.delete(bookId));
    this.#pending.set(bookId, request);
    return request;
  }

  async openPage(bookId, page, { thumbnail = false } = {}) {
    if (!this.#adapter?.isConfigured?.()) return { kind: 'unconfigured' };
    let response;
    try {
      response = await this.#request(`/api/v1/books/${bookId}/pages/${page}${thumbnail ? '/thumbnail' : ''}`, 'image/jpeg');
    } catch (error) {
      return { kind: 'failed', reason: error.message };
    }
    if (!response.ok) return this.#refusal(response);
    const length = Number.parseInt(response.headers.get('content-length'), 10);
    return {
      kind: 'page',
      contentType: (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(),
      contentLength: Number.isFinite(length) ? length : null,
      read: async () => Buffer.from(await response.arrayBuffer()),
      open: () => Readable.fromWeb(response.body),
    };
  }

  async #fetchPageCount(bookId) {
    let pageCount;
    try {
      const response = await this.#request(`/api/v1/books/${bookId}`, 'application/json');
      if (!response.ok) return this.#refusal(response);
      pageCount = (await response.json())?.media?.pagesCount;
    } catch (error) {
      return { kind: 'failed', reason: error.message };
    }
    if (!Number.isInteger(pageCount) || pageCount < 0) return { kind: 'failed', reason: 'no page count' };
    // Only a count that was read is remembered; a failure is asked again next time.
    if (this.#counts.size >= this.#maxBooks) this.#counts.delete(this.#counts.keys().next().value);
    this.#counts.set(bookId, { pageCount, expiresAt: this.#now() + this.#ttlMs });
    return { kind: 'found', pageCount };
  }

  #request(path, accept) {
    return this.#fetch(`${this.#adapter.getBaseUrl()}${path}`, {
      headers: { ...this.#adapter.getAuthHeaders(), Accept: accept },
      signal: AbortSignal.timeout(this.#adapter.getTimeout?.() ?? 60000),
    });
  }

  #refusal(response) {
    response.body?.cancel?.().catch(() => {});
    return response.status === 404 ? { kind: 'not_found' } : { kind: 'failed', reason: `HTTP ${response.status}` };
  }
}

export default KomgaPageImageSource;
