import { sha256Bytes } from '#system/utils/sha256.mjs';
import { encodeCanonicalJson } from '../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { INDEX, blobKey } from '../../../__capabilities/starter-library/services/download/Downloads.mjs';
import { releaseError, verifyReviewBundle } from './build-release.mjs';
import { patiently } from './r2-store.mjs';

/**
 * Where an approved release goes: a private bucket behind the download Worker.
 *
 * A stage only adds files under their own digest, which nobody can ask for. The commit
 * replaces the one index, on condition that it is still the index that was compared. So
 * the files, the pointer and the check of the latest review are one step.
 */
export function createR2Destination({ origin, store, reviewPublicKey, pause }) {
  async function readIndex() {
    const object = await store.get(INDEX);
    return { files: {}, pointer: null, review: null, ...(object && JSON.parse(object.bytes)), tag: object?.tag ?? null };
  }
  const writeIndex = ({ tag, ...index }) => store.put(INDEX, encodeCanonicalJson(index), tag);
  async function readBlob({ sha256 }) {
    const bytes = (await store.get(blobKey(sha256)))?.bytes;
    if (!bytes || sha256Bytes(bytes) !== sha256) throw releaseError('origin_download_failed');
    return bytes;
  }
  /**
   * Adds bytes under their digest, so a repeated write changes nothing. Answers whether
   * they may be new. After a lost reply they may be, whatever the next attempt says.
   */
  const addBlob = (sha256, bytes) => patiently(async attempt =>
    await store.put(blobKey(sha256), bytes, null) || attempt > 1, { pause });

  return {
    origin,
    async read(key) {
      const { files, pointer } = await readIndex();
      if (key === 'current.json') return pointer === null ? null : Buffer.from(pointer);
      return Object.hasOwn(files, key) ? readBlob(files[key]) : null;
    },
    async readCurrentReview() {
      const { review } = await readIndex();
      return review && readBlob(review);
    },

    /** Makes a signed review the latest one, and stops the download of what it withdraws. */
    async advanceReview(bundle) {
      const update = verifyReviewBundle(bundle, reviewPublicKey);
      const index = await readIndex();
      const sha256 = sha256Bytes(bundle);
      if (index.review?.sha256 === sha256) return true;
      if (index.review && index.review.sequence >= update.sequence) throw releaseError('stale_review');
      const withdrawn = new Set(update.withdrawnHashes);
      for (const id of update.withdrawnAssetIds) {
        const identity = index.files['asset-identities/' + id + '.json'];
        if (identity) withdrawn.add(JSON.parse(await readBlob(identity)).sha256);
      }
      const files = Object.fromEntries(Object.entries(index.files)
        .filter(([key, file]) => !key.startsWith('artifacts/') || !withdrawn.has(file.sha256)));
      await addBlob(sha256, bundle);
      return writeIndex({ ...index, files, review: { sequence: update.sequence, sha256 } });
    },

    async beginStage() {
      const staged = new Map();
      const added = new Set();
      return {
        async putIfAbsent(key, bytes) {
          if (staged.has(key)) throw releaseError('immutable_conflict');
          const sha256 = sha256Bytes(bytes);
          if (await addBlob(sha256, bytes)) added.add(sha256);
          staged.set(key, { sha256, bytes: bytes.length });
        },
        read: async key => staged.has(key) ? readBlob(staged.get(key)) : null,
        async commit({ expectedReviewBundle, expectedPointer, pointer, expectedFiles }) {
          const index = await readIndex();
          const latest = index.pointer === null ? null : Buffer.from(index.pointer);
          if (index.review?.sha256 !== sha256Bytes(expectedReviewBundle)) return false;
          if (latest ? !expectedPointer || !latest.equals(expectedPointer) : expectedPointer != null) return false;
          const same = (left, right) => left?.sha256 === right.sha256 && left.bytes === right.bytes;
          for (const [key, expected] of expectedFiles) {
            if (!same(staged.get(key), expected)) return false;
            if (Object.hasOwn(index.files, key) && !same(index.files[key], expected)) return false;
          }
          const files = { ...index.files, ...Object.fromEntries([...expectedFiles.keys()].map(key => [key, staged.get(key)])) };
          return writeIndex({ ...index, files, pointer: Buffer.from(pointer).toString() });
        },
        // After a lost reply the index may name these files already. Then they stay.
        async discard() {
          const { files, review } = await readIndex();
          const used = new Set([...Object.values(files), ...(review ? [review] : [])].map(file => file.sha256));
          for (const sha256 of added) if (!used.has(sha256)) await store.delete(blobKey(sha256));
        },
      };
    },
  };
}
