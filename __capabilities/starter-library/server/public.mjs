export { rehearsalOrigin } from './adapters/rehearsalOrigin.mjs';
export { hasInstalledStarterLibrary, readStarterLibraryRelease } from './adapters/ReleaseFiles.mjs';
export { isId, packKey, resolvePackClosure } from './domain/StarterCatalog.mjs';
export { createEmptyStarterLibraryRouter, serveStarterAsset } from './api/assets.mjs';
export {
  createStarterLibraryInvalidation, createStarterLibraryServing,
  registerStarterContentProvider,
} from './composition.mjs';
export { createStarterPackAdminRouter } from './api/packAdmin.mjs';
export { createPackReview, reviewSelection } from './application/PackReview.mjs';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import { ReviewLedgerStore } from './adapters/ReviewLedgerStore.mjs';
import { createReviewUpdateSource } from './adapters/ReviewUpdateSource.mjs';
import { createReviewUpdates, MAX_REVIEW_BUNDLE_BYTES } from './application/ReviewUpdates.mjs';
import { createReviewUpdatesRouter } from './api/reviewUpdates.mjs';
import { encodeCanonicalJson, resolveSigningKey, verifySignedCatalog, verifySignedJson } from './adapters/CatalogSignature.mjs';
import { freezeCatalog, indexStarterCatalog, packKey } from './domain/StarterCatalog.mjs';
import { guidedAssetDenials } from './domain/guidedEligibility.mjs';
import { canonicalLicenseUrl, deny, indexReview, reviewAsset, reviewReleaseAssets } from './domain/reviewAsset.mjs';

/** @typedef {import('./domain/StarterCatalog.mjs').CatalogV1} CatalogV1 */
/** @typedef {import('./domain/reviewAsset.mjs').ReviewV1} ReviewV1 */
/** @typedef {import('./domain/reviewAsset.mjs').ReviewDecision} ReviewDecision */
/** @typedef {import('./domain/reviewAsset.mjs').ReviewContext} ReviewContext */

const emptyList = Object.freeze([]);
const unavailableCatalog = Object.freeze({ schemaVersion: 1, catalogVersion: 0, reviewSequence: 0, packs: emptyList });
const unavailable = Object.freeze({
  readCatalog: () => unavailableCatalog,
  readPinnedCatalog: () => unavailableCatalog,
  withReviewPolicy: () => unavailable,
  verifyAsset: () => deny('catalog_unavailable'),
  verifyPinnedAsset: () => deny('catalog_unavailable'),
  readCredits: () => emptyList,
});

function prepareReview(review, catalog) {
  if (review == null) return { error: 'missing_review' };
  try {
    const bytes = encodeCanonicalJson(review);
    // Use the same snapshot for policy evaluation and digest comparison.
    return {
      ...indexReview(JSON.parse(bytes.toString('utf8')), catalog.reviewSequence),
      authenticated: sha256Bytes(bytes) === catalog.reviewSha256,
    };
  } catch {
    return { error: 'invalid_review' };
  }
}

function publicCredit(record) {
  const {
    assetId, editionId, sha256, title, creator, attributionParties, notices, source, sourceUri, license,
    publicDomainBasis, attribution, modified, changes, previousChanges,
  } = record;
  return {
    assetId, editionId, sha256, title, creator, attributionParties, notices, source, sourceUri, license,
    licenseUrl: canonicalLicenseUrl(license), attribution, modified, changes: changes ?? null, previousChanges,
    ...(publicDomainBasis ? { publicDomainBasis } : {}),
  };
}

function releaseDenials({ assetOrder, packOrder }, review, territory, guideDenials) {
  const assetDecisions = reviewReleaseAssets(assetOrder, review, territory);
  const deniedPacks = new Map();
  for (const pack of packOrder) {
    const key = packKey(pack.id, pack.version);
    if (pack.requires.some(dep => deniedPacks.has(packKey(dep.packId, dep.version)))) {
      deniedPacks.set(key, 'pack_dependency_ineligible');
    } else if (pack.items.some(item => item.assets.some(asset =>
      guideDenials.has(asset.id) || !assetDecisions.get(asset.id)?.release))) {
      deniedPacks.set(key, 'pack_ineligible');
    }
  }
  return deniedPacks;
}

/**
 * Verify a release once and expose only immutable, eligible catalog entries.
 * The caller obtains publicKey from installation or build configuration.
 * Catalog bytes, detached signature and review may come from the origin.
 *
 * @param {{catalogBytes?:Uint8Array, signature?:Uint8Array,
 *   publicKey?:import('node:crypto').KeyObject|string, review?:ReviewV1, context?:ReviewContext}} options
 */
export function createStarterLibrary({ catalogBytes, signature, publicKey, review, context = {} } = {}) {
  if (catalogBytes === undefined && signature === undefined && review === undefined) return unavailable;

  const indexed = indexStarterCatalog(verifySignedCatalog(catalogBytes, signature, publicKey));
  const { catalog, assets, assetPackKeys } = indexed;
  const prepared = prepareReview(review, catalog);
  const { territory: defaultTerritory = 'WORLDWIDE', operation } = context;
  const defaultContext = { territory: defaultTerritory, operation };
  const baselineGuideDenials = guidedAssetDenials(catalog.packs);
  const baselineDenials = releaseDenials(indexed, prepared, defaultTerritory, baselineGuideDenials);

  function bind(readPolicy) {
    let cachedPolicy;
    let currentReview = prepared;
    let currentDenials = baselineDenials;
    let currentGuideDenials = baselineGuideDenials;
    let currentCatalog;

    function overlay(review, policy) {
      const aliasHashes = new Set(indexed.assetOrder
        .filter(asset => policy.isWithdrawnId(asset.id)).map(asset => asset.sha256));
      return {
        ...review,
        records: {
          get(assetId) {
            const update = review.authenticated && policy.getLatestUpdate(assetId);
            const asset = assets.get(assetId);
            // Pins can constrain one another. Only a newer signed policy record can supply a grant.
            if (update && update.sequence > catalog.reviewSequence && asset
              && update.record.editionId === asset.editionId && update.record.sha256 === asset.sha256) {
              return update.record;
            }
            return review.records?.get(assetId);
          },
        },
        isWithdrawn: asset => aliasHashes.has(asset.sha256) || policy.isWithdrawn(asset.id, asset.sha256),
        hasConflict: assetId => policy.getRecord(assetId)?.conflict,
        constraintsFor: assetId => review.authenticated ? policy.getRecord(assetId)?.constraints : undefined,
      };
    }

    function refreshPolicy() {
      if (!readPolicy) return true;
      const policy = readPolicy();
      if (!policy) return false;
      if (policy !== cachedPolicy) {
        cachedPolicy = policy;
        currentReview = overlay(prepared, policy);
        currentGuideDenials = guidedAssetDenials(catalog.packs, policy);
        currentDenials = releaseDenials(indexed, currentReview, defaultTerritory, currentGuideDenials);
        currentCatalog = undefined;
      }
      return true;
    }

    function assess(assetId, callerReview, { territory = 'WORLDWIDE', operation, bytes }, requirePack = true) {
      if (!refreshPolicy()) return deny('policy_unavailable');
      // Catalog discovery, installed reads and installer checks all use the guide decision.
      const guideDenial = currentGuideDenials.get(assetId);
      if (guideDenial) return deny(guideDenial);
      const indexedReview = callerReview === undefined ? currentReview : prepareReview(callerReview, catalog);
      const effectiveReview = callerReview !== undefined && cachedPolicy ? overlay(indexedReview, cachedPolicy) : indexedReview;
      const result = reviewAsset(assetId, assets, effectiveReview, { territory, operation });
      if (!result.allowed) return result;
      if (!effectiveReview.authenticated) return deny('review_digest_mismatch');
      const asset = assets.get(assetId);
      if (bytes !== undefined && (!(bytes instanceof Uint8Array)
        || bytes.byteLength !== asset.bytes || sha256Bytes(bytes) !== asset.sha256)) return deny('digest_mismatch');
      if (!requirePack) return result;
      // Digest-authenticated reviews share the same baseline for this pinned catalog.
      const deniedPacks = territory === defaultTerritory && prepared.authenticated
        ? currentDenials : releaseDenials(indexed, effectiveReview, territory, currentGuideDenials);
      const packDenial = deniedPacks.get(assetPackKeys.get(assetId));
      return packDenial ? deny(packDenial) : result;
    }

    return Object.freeze({
      /** @returns {CatalogV1} */
      readCatalog() {
        if (!refreshPolicy()) return unavailableCatalog;
        currentCatalog ??= freezeCatalog({
          ...catalog,
          packs: catalog.packs.filter(pack => !currentDenials.has(packKey(pack.id, pack.version))),
        });
        return currentCatalog;
      },
      /** The verified manifest for pinning. Access decisions use verifyAsset or readCatalog. */
      readPinnedCatalog: () => catalog,
      ...(!readPolicy && { withReviewPolicy: bind }),
      /**
       * Checks the requested operation and requires release eligibility for the
       * entire owning pack and its exact dependencies in the requested territory.
       * @param {string} assetId
       * @param {ReviewV1} [callerReview]
       * @param {ReviewContext & {bytes?:Uint8Array}} [options]
       * @returns {ReviewDecision}
       */
      verifyAsset(assetId, callerReview, options) {
        const { allowed, reason } = assess(assetId, callerReview, { ...defaultContext, ...options });
        return { allowed, reason };
      },
      verifyPinnedAsset(assetId, sha256) {
        if (assets.get(assetId)?.sha256 !== sha256) return deny('digest_mismatch');
        const { allowed, reason } = assess(assetId, undefined, { ...defaultContext, operation: 'release' });
        return { allowed, reason };
      },
      verifyInstalledAsset(assetId, sha256) {
        if (assets.get(assetId)?.sha256 !== sha256) return deny('digest_mismatch');
        const { allowed, reason } = assess(assetId, undefined, { ...defaultContext, operation: 'release' }, false);
        return { allowed, reason };
      },
      readInstalledCredits(assetId) {
        const result = assess(assetId, undefined, { ...defaultContext, operation: 'release' }, false);
        return result.allowed ? freezeCatalog(result.records.map(publicCredit)) : emptyList;
      },
      readCredits(assetId, options) {
        const result = assess(assetId, undefined, { ...defaultContext, ...options });
        return result.allowed ? freezeCatalog(result.records.map(record => ({
          ...publicCredit(record),
          ...(options?.includeReviewDate === true && { reviewedAt: record.reviewedAt }),
        }))) : emptyList;
      },
    });
  }

  return bind();
}

/** Only server composition supplies storage, keys and the optional downloaded update reader. */
export function createStarterLibraryRuntime({
  release, publicKey, reviewPublicKey, context, policyRoot, householdRoot, mediaRoot, readReviewUpdate,
  reviewUrl, reviewFetch, knownAssets, onChange,
}) {
  const openRelease = ({ catalogBytes, signature, review } = {}) =>
    createStarterLibrary({ catalogBytes, signature, review, publicKey, context });
  const baseRelease = openRelease(release);
  let store;
  let signing;
  if (policyRoot) {
    try {
      store = new ReviewLedgerStore({ root: policyRoot, householdRoot, mediaRoot });
      const reviewKey = resolveSigningKey(reviewPublicKey ?? publicKey, 'review');
      signing = {
        encode: encodeCanonicalJson,
        verify: (bytes, signature) => verifySignedJson(bytes, signature, reviewKey, 'review'),
      };
    } catch {
      // An unsafe policy location holds Starter Library without affecting household setup.
    }
  }
  const { reviewUpdates, registerCatalog } = createReviewUpdates({
    store, signing, catalog: release ? baseRelease.readPinnedCatalog() : undefined,
    priorReview: release?.review, knownAssets, onChange,
    verifyConfiguredAsset: assetId => starterLibrary.verifyAsset(assetId),
    readReviewUpdate: readReviewUpdate ?? createReviewUpdateSource({
      url: reviewUrl, maxBytes: MAX_REVIEW_BUNDLE_BYTES, fetch: reviewFetch,
    }),
  });
  let baseReady = false;
  const starterLibraryReady = release
    ? registerCatalog(baseRelease.readPinnedCatalog(), release.review).then(ready => { baseReady = ready; return ready; })
    : Promise.resolve(false);
  const starterLibrary = baseRelease.withReviewPolicy(() => baseReady ? reviewUpdates.readPolicy() : null);
  return {
    starterLibrary,
    starterLibraryReady,
    reviewUpdates,
    readSignedInstalledCatalog: candidate => openRelease(candidate).readPinnedCatalog(),
    openInstalledRelease(candidate) {
      const pinned = openRelease(candidate);
      const manifest = sha256Bytes(encodeCanonicalJson(pinned.readPinnedCatalog()));
      const readPolicy = () => {
        const policy = reviewUpdates.readPolicy();
        return policy?.hasCatalogPin(manifest) ? policy : null;
      };
      return readPolicy() ? pinned.withReviewPolicy(readPolicy) : null;
    },
    async openStarterLibrary(candidate) {
      const pinned = openRelease(candidate);
      const registered = await registerCatalog(pinned.readPinnedCatalog(), candidate?.review);
      return pinned.withReviewPolicy(registered ? reviewUpdates.readPolicy : () => null);
    },
    async withCurrentStarterLibraryPolicy(operation) {
      if (!store || !signing) throw new Error('Starter Library policy is unavailable');
      return reviewUpdates.withCurrentPolicy(assertCurrent => {
        assertCurrent();
        return operation(assertCurrent);
      });
    },
  };
}

export const createStarterLibraryReviewRouter = options =>
  createReviewUpdatesRouter({ ...options, maxBundleBytes: MAX_REVIEW_BUNDLE_BYTES });

// The unconfigured product has no release. Station composition binds these
// same operations to a release after an independent trust root is installed.
export const { readCatalog, verifyAsset } = unavailable;


export function snapshotStarterRelease({ catalogBytes, signature, review }) {
  return { catalogBytes: Buffer.from(catalogBytes), signature: Buffer.from(signature), review: structuredClone(review) };
}
