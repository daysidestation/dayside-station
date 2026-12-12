/**
 * Whether a Library shelf's art exists under the media image folder (the
 * folder `/api/v1/static/img/` serves).
 */
export class ILibraryArtLocator {
  /**
   * @param {string} _relativePath - e.g. `library/shelves/movies.png`
   * @returns {boolean}
   */
  exists(_relativePath) { throw new Error('ILibraryArtLocator.exists() not implemented'); }
}

export default ILibraryArtLocator;
