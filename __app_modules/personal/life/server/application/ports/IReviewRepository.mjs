/**
 * One person's reviews. An implementation is built for a single owner and has
 * no method that names another, so its caller cannot reach anyone else's files.
 * There is no delete.
 */
export class IReviewRepository {
  /** @returns {Object[]} every review document of this owner that can be read; a file that cannot is left out */
  list() { throw new Error('Not implemented'); }
  /** @returns {Object} the review document; throws code `not_found` */
  read(id) { throw new Error('Not implemented'); }
  /** Write a new review document as it is; throws code `exists` */
  create(document) { throw new Error('Not implemented'); }
  /**
   * Read, check the revision, apply `mutate` to the document read, and write
   * it back at revision + 1. Throws code `stale_revision` when the stored
   * revision differs from `expectedRevision`.
   */
  update(id, expectedRevision, mutate) { throw new Error('Not implemented'); }
}
