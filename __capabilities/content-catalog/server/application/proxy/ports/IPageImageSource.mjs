/**
 * Source gateway for the pages of one book.
 *
 * pageCount(bookId) ->
 *   { kind: 'found', pageCount } | { kind: 'not_found' } | { kind: 'unconfigured' } | { kind: 'failed', reason }
 * openPage(bookId, page) ->
 *   { kind: 'page', contentType, contentLength, read(): Promise<Buffer>, open(): Readable }
 *   | { kind: 'not_found' } | { kind: 'unconfigured' } | { kind: 'failed', reason }
 *   Use read() or open() once: both consume the same response body.
 */
export class IPageImageSource {
  async pageCount(_bookId) { throw new Error('pageCount not implemented'); }
  async openPage(_bookId, _page) { throw new Error('openPage not implemented'); }
}

export default IPageImageSource;
