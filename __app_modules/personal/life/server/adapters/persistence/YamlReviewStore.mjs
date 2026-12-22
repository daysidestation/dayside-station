import path from 'path';
import { listYamlFiles, readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { IReviewRepository } from "../../application/ports/IReviewRepository.mjs";
import { isSafeSegment } from "../../domain/review/reviewRules.mjs";

export class ReviewStoreError extends Error {
  /** @param {'invalid_segment'|'not_found'|'stale_revision'|'exists'} code */
  constructor(code) {
    super(code);
    this.name = 'ReviewStoreError';
    this.code = code;
  }
}

const isMapping = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Reviews of one owner: <basePath>/<ownerKey>/life/reviews/<id>.yml.
 *
 * The owner key and every id must each be one safe path segment. A save reads
 * the file, compares the revision and writes, with no await in between, which
 * is enough inside one backend process. The document read is the document
 * written, so keys this code does not know are kept.
 */
export class YamlReviewStore extends IReviewRepository {
  #dir;

  constructor({ basePath, ownerKey }) {
    super();
    if (!isSafeSegment(ownerKey)) throw new ReviewStoreError('invalid_segment');
    this.#dir = path.join(basePath, ownerKey, 'life', 'reviews');
  }

  list() {
    return listYamlFiles(this.#dir)
      .filter(isSafeSegment)
      .map((id) => this.#load(id))
      .filter(Boolean);
  }

  read(id) {
    const document = this.#load(this.#checked(id));
    if (!document) throw new ReviewStoreError('not_found');
    return document;
  }

  create(document) {
    const id = this.#checked(document?.id);
    if (this.#load(id)) throw new ReviewStoreError('exists');
    saveYamlToPathAtomic(this.#file(id), document, { newFileMode: 0o600 });
    return document;
  }

  update(id, expectedRevision, mutate) {
    const document = this.read(id);
    if (!Number.isInteger(expectedRevision) || document.revision !== expectedRevision) {
      throw new ReviewStoreError('stale_revision');
    }
    mutate(document);
    document.revision = expectedRevision + 1;
    saveYamlToPathAtomic(this.#file(id), document, { preserveMode: true });
    return document;
  }

  #checked(id) {
    if (!isSafeSegment(id)) throw new ReviewStoreError('invalid_segment');
    return id;
  }

  #file(id) {
    return path.join(this.#dir, `${id}.yml`);
  }

  /** The document, or null when the file is absent, is not a mapping, or names another id. */
  #load(id) {
    let document;
    try {
      document = readYamlFromPath(this.#file(id));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    return isMapping(document) && document.id === id ? document : null;
  }
}
