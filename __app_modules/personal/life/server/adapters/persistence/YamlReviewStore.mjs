import path from 'path';
import { listYamlFiles, readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { IReviewRepository } from "../../application/ports/IReviewRepository.mjs";
import { isReviewId, isSafeSegment } from "../../domain/review/reviewRules.mjs";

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
 * The owner key must be one safe path segment and every id must be 32
 * lowercase hex characters, the form the server makes. A save reads
 * the file, compares the revision and writes, with no await in between, which
 * is enough inside one backend process. The document read is the document
 * written, so keys this code does not know are kept.
 *
 * A listing leaves out any file it cannot use and logs how many, as a count
 * with no file name. Reading one such file by id still fails.
 */
export class YamlReviewStore extends IReviewRepository {
  #dir;
  #logger;

  constructor({ basePath, ownerKey, logger = null }) {
    super();
    if (!isSafeSegment(ownerKey)) throw new ReviewStoreError('invalid_segment');
    this.#dir = path.join(basePath, ownerKey, 'life', 'reviews');
    this.#logger = logger;
  }

  list() {
    const documents = [];
    let skipped = 0;
    for (const name of listYamlFiles(this.#dir)) {
      let document = null;
      try {
        document = isReviewId(name) ? this.#load(name) : null;
      } catch {
        // Unreadable or not YAML. The error message holds the file path, so it is not kept.
      }
      if (document) documents.push(document);
      else skipped += 1;
    }
    if (skipped) this.#logger?.warn?.('life.review.files-skipped', { count: skipped });
    return documents;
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
    if (!isReviewId(id)) throw new ReviewStoreError('invalid_segment');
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
