import { sha256Bytes } from '#system/utils/sha256.mjs';
import { freezeCatalog, isId, isSha256 } from '../domain/StarterCatalog.mjs';
import { deny, hasReviewDetails, indexReview, validReviewDate } from '../domain/reviewAsset.mjs';

/** @typedef {import('../domain/StarterCatalog.mjs').CatalogV1} CatalogV1 */
/** @typedef {import('../domain/reviewAsset.mjs').ReviewV1} ReviewV1 */
/** @typedef {import('../domain/reviewAsset.mjs').ReviewRecord} ReviewRecord */
/** @typedef {{sequence:number, reviewedAt:string, records:ReviewRecord[], withdrawnAssetIds:string[],
 *   withdrawnHashes:string[], signature:string}} SignedReviewUpdateV1 */
/** @typedef {{accepted:boolean, sequence:number, reason:string}} ReviewUpdateResult */

export const MAX_REVIEW_BUNDLE_BYTES = 8 * 1024 * 1024;
const EMPTY_REVIEW = freezeCatalog({ schemaVersion: 1, reviewSequence: 0, records: [] });
const EMPTY_LEDGER = freezeCatalog({
  schemaVersion: 2, baselines: [], updates: [], withdrawnHashes: [], catalogPins: [],
});
const UPDATE_FIELDS = new Set(['sequence', 'reviewedAt', 'records', 'withdrawnAssetIds', 'withdrawnHashes', 'signature']);

const validSequence = sequence => Number.isSafeInteger(sequence) && sequence >= 0;
const refusal = (sequence, reason) => ({ accepted: false, sequence, reason });
const invalidBundle = () => Object.assign(new Error('Invalid Starter Library review bundle'), { code: 'invalid_review_bundle' });
const validUniqueList = (list, validate) =>
  Array.isArray(list) && list.every(validate) && new Set(list).size === list.length;

function verifyEnvelope(bundle, signing) {
  if (!bundle || Array.isArray(bundle) || typeof bundle !== 'object'
    || Object.keys(bundle).length !== UPDATE_FIELDS.size || Object.keys(bundle).some(name => !UPDATE_FIELDS.has(name))) {
    throw invalidBundle();
  }

  const { signature, ...payload } = bundle;
  if (typeof signature !== 'string') throw invalidBundle();
  const signatureBytes = Buffer.from(signature, 'base64');
  if (signatureBytes.length !== 64 || signatureBytes.toString('base64') !== signature) throw invalidBundle();
  const verified = signing.verify(signing.encode(payload), signatureBytes);
  const { sequence, reviewedAt, records, withdrawnAssetIds, withdrawnHashes } = verified;
  if (!validSequence(sequence) || sequence === 0 || !validReviewDate(reviewedAt)
    || !validUniqueList(withdrawnAssetIds, isId) || !validUniqueList(withdrawnHashes, isSha256)
    || !Array.isArray(records) || records.some(record => !isId(record?.assetId) || !isId(record.editionId)
      || !isSha256(record.sha256) || typeof record.license !== 'string' || !hasReviewDetails(record)
      || record.reviewedAt > reviewedAt)
    || new Set(records.map(record => record.assetId)).size !== records.length) throw invalidBundle();
  return { ...verified, signature };
}

export function decodeSignedReviewBundle(bytes, signing) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > MAX_REVIEW_BUNDLE_BYTES) {
    throw invalidBundle();
  }
  let bundle;
  try {
    const input = Buffer.from(bytes);
    bundle = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input));
    if (!input.equals(signing.encode(bundle))) throw invalidBundle();
  } catch {
    throw invalidBundle();
  }
  return verifyEnvelope(bundle, signing);
}

function authenticatedBaseline(catalog, priorReview, encode) {
  if (!catalog || priorReview == null || !encode) return null;
  try {
    const bytes = encode(priorReview);
    if (sha256Bytes(bytes) !== catalog.reviewSha256) return null;
    const review = JSON.parse(bytes.toString('utf8'));
    if (!indexReview(review, catalog.reviewSequence).error) return freezeCatalog(review);
  } catch {
    // A catalog-bound baseline may be held until its authentic review is available.
  }
  return null;
}

function baselineAssets(catalog) {
  return new Map((catalog?.packs ?? []).flatMap(pack =>
    pack.items.flatMap(item => item.assets.map(asset => [asset.id, asset]))));
}

function validPin(pin) {
  return isSha256(pin?.manifestSha256) && validSequence(pin.reviewSequence) && Array.isArray(pin.assetDigests)
    && pin.assetDigests.every(asset => isId(asset?.id) && isSha256(asset.sha256));
}

function checkLedger(state, signing) {
  const validVersion = state.schemaVersion === 1
    || (state.schemaVersion === 2 && Array.isArray(state.catalogPins) && state.catalogPins.every(validPin));
  if (!validVersion || !Array.isArray(state.baselines) || !Array.isArray(state.updates)
    || !validUniqueList(state.withdrawnHashes, isSha256)
    || state.baselines.some(review => !validSequence(review?.reviewSequence)
      || indexReview(review, review.reviewSequence).error)) throw invalidBundle();
  let sequence = 0;
  for (const bundle of state.updates) {
    const update = verifyEnvelope(bundle, signing);
    if (update.sequence <= sequence) throw invalidBundle();
    sequence = update.sequence;
  }
}

function compileRecords(history, latestUpdates, encode) {
  const observations = new Map();
  for (const { reviewSequence, records } of history) {
    for (const record of records) {
      const { assetId } = record;
      // Only a signed policy update can retire older restrictions for this asset.
      if (reviewSequence < (latestUpdates.get(assetId)?.sequence ?? 0)) continue;
      const encoded = encode(record).toString('utf8');
      const previous = observations.get(assetId);
      const versions = previous?.versions ?? new Map();
      versions.set(encoded, record);
      observations.set(assetId, {
        sequence: reviewSequence, encoded, versions,
        conflict: previous?.conflict || (previous?.sequence === reviewSequence && previous.encoded !== encoded),
      });
    }
  }
  return new Map(Array.from(observations, ([assetId, { versions, conflict }]) => [
    assetId, Object.freeze({ constraints: Object.freeze([...versions.values()]), conflict }),
  ]));
}

function compileLedger(state, baseline, catalog, knownDigests, encode) {
  const baselineKnown = baseline && state.baselines.some(entry =>
    entry.reviewSequence === baseline.reviewSequence && sha256Bytes(encode(entry)) === catalog.reviewSha256);
  const baselines = baseline && !baselineKnown ? [...state.baselines, baseline] : state.baselines;
  const catalogPins = state.schemaVersion === 2 ? state.catalogPins : EMPTY_LEDGER.catalogPins;
  const history = [...baselines, ...state.updates.map(({ sequence, records }) => ({
    schemaVersion: 1, reviewSequence: sequence, records,
  }))].sort((left, right) => left.reviewSequence - right.reviewSequence);
  const latestUpdates = new Map();
  for (const { sequence, records } of state.updates) {
    for (const record of records) latestUpdates.set(record.assetId, Object.freeze({ sequence, record }));
  }
  const records = compileRecords(history, latestUpdates, encode);

  const observedDigests = new Map(Array.from(knownDigests, ([id, digests]) => [id, new Set(digests)]));
  function rememberDigest(id, sha256) {
    if (!isSha256(sha256)) return;
    if (!observedDigests.has(id)) observedDigests.set(id, new Set());
    observedDigests.get(id).add(sha256);
  }
  for (const review of history) {
    for (const record of review.records) rememberDigest(record.assetId, record.sha256);
  }
  for (const pin of catalogPins) {
    for (const { id, sha256 } of pin.assetDigests) rememberDigest(id, sha256);
  }

  const withdrawnIds = new Set();
  const withdrawnHashes = new Set(state.withdrawnHashes);
  for (const update of state.updates) {
    for (const assetId of update.withdrawnAssetIds) withdrawnIds.add(assetId);
    for (const sha256 of update.withdrawnHashes) withdrawnHashes.add(sha256);
  }
  for (const assetId of withdrawnIds) {
    for (const digest of observedDigests.get(assetId) ?? []) withdrawnHashes.add(digest);
  }

  let reviewSequence = Math.max(catalog?.reviewSequence ?? 0, history.at(-1)?.reviewSequence ?? 0);
  for (const pin of catalogPins) reviewSequence = Math.max(reviewSequence, pin.reviewSequence);
  const currentReview = freezeCatalog({
    schemaVersion: 1, reviewSequence,
    records: Array.from(records.values(), entry => !entry.conflict && entry.constraints.length === 1
      ? entry.constraints[0] : null).filter(record =>
      record && !withdrawnIds.has(record.assetId) && !withdrawnHashes.has(record.sha256)),
  });
  const pinnedManifests = new Set(catalogPins.map(pin => pin.manifestSha256));
  const dates = [
    ...state.updates.filter(update => update.sequence === reviewSequence).map(update => update.reviewedAt),
    ...baselines.filter(review => review.reviewSequence === reviewSequence)
      .flatMap(review => review.records.map(record => record.reviewedAt).filter(validReviewDate)),
  ];
  const status = Object.freeze({
    sequence: reviewSequence,
    reviewedAt: dates.sort().at(-1) ?? null,
    revision: sha256Bytes(encode(state)),
  });
  return {
    baselines, catalogPins, withdrawnHashes, currentReview, status, history: freezeCatalog(history),
    latestUpdates, lastUpdateSequence: state.updates.at(-1)?.sequence ?? 0,
    policy: Object.freeze({
      hasCatalogPin: manifest => pinnedManifests.has(manifest),
      hasAssetPin: (assetId, sha256) => catalogPins.some(pin =>
        pin.assetDigests.some(asset => asset.id === assetId && (sha256 === undefined || asset.sha256 === sha256))),
      isSingleAssetDigest: (assetId, sha256) => observedDigests.get(assetId)?.size === 1 && observedDigests.get(assetId).has(sha256),
      getRecord: assetId => records.get(assetId),
      getLatestUpdate: assetId => latestUpdates.get(assetId),
      isWithdrawnId: assetId => withdrawnIds.has(assetId),
      isWithdrawn: (assetId, sha256) => {
        if (withdrawnIds.has(assetId)) return true;
        if (sha256 !== undefined) return withdrawnHashes.has(sha256);
        return Array.from(observedDigests.get(assetId) ?? []).some(digest => withdrawnHashes.has(digest));
      },
    }),
  };
}

/** Merge signed review decisions over a separately verified, digest-bound catalog baseline. */
export function createReviewUpdates({
  store, signing, catalog, priorReview, readReviewUpdate, verifyConfiguredAsset, knownAssets = [], onChange = () => {},
} = {}) {
  const baseline = authenticatedBaseline(catalog, priorReview, signing?.encode);
  const assets = baselineAssets(catalog);
  const knownDigests = new Map();
  for (const { id, sha256 } of [...assets.values(), ...knownAssets]) {
    if (isSha256(sha256)) knownDigests.set(id, [...(knownDigests.get(id) ?? []), sha256]);
  }
  let cached;

  function readLedger() {
    if (!store || !signing) return null;
    try {
      const state = store.read() ?? EMPTY_LEDGER;
      if (cached?.state !== state) {
        checkLedger(state, signing);
        cached = { state, ...compileLedger(state, baseline, catalog, knownDigests, signing.encode) };
      }
      return cached;
    } catch {
      // Corrupt or inaccessible policy must hold Starter Library assets.
      return null;
    }
  }

  function publish(save, current, changes) {
    const next = {
      schemaVersion: 2, baselines: current.baselines, updates: current.state.updates,
      withdrawnHashes: current.state.withdrawnHashes, catalogPins: current.catalogPins, ...changes,
    };
    const { withdrawnHashes } = compileLedger(next, baseline, catalog, knownDigests, signing.encode);
    save({ ...next, withdrawnHashes: [...withdrawnHashes].sort() });
  }

  /** Record identities from a verified pinned manifest before exposing its assets. */
  async function registerCatalog(pinnedCatalog, pinnedReview) {
    if (!pinnedCatalog?.catalogVersion || !signing) return false;
    const manifestSha256 = sha256Bytes(signing.encode(pinnedCatalog));
    const initial = readLedger();
    if (!initial) return false;
    const review = authenticatedBaseline(pinnedCatalog, pinnedReview, signing.encode);
    const hasPin = current => current.catalogPins.some(pin => pin.manifestSha256 === manifestSha256);
    const hasReview = baselines => !review || baselines.some(entry =>
      sha256Bytes(signing.encode(entry)) === pinnedCatalog.reviewSha256);
    if (hasPin(initial) && hasReview(initial.state.baselines)) return true;

    try {
      let changed = false;
      const registered = await store.transact(save => {
        const current = readLedger();
        if (!current) return false;
        const catalogPins = hasPin(current) ? current.catalogPins : [...current.catalogPins, {
          manifestSha256, reviewSequence: pinnedCatalog.reviewSequence,
          assetDigests: Array.from(baselineAssets(pinnedCatalog).values(), ({ id, sha256 }) => ({ id, sha256 })),
        }];
        const baselines = hasReview(current.baselines) ? current.baselines : [...current.baselines, review];
        if (current.catalogPins !== catalogPins || current.state.baselines !== baselines) {
          publish(save, current, { catalogPins, baselines });
          changed = true;
        }
        return true;
      });
      if (changed) onChange();
      return registered;
    } catch {
      return false;
    }
  }

  /** @returns {Promise<ReviewUpdateResult>} */
  async function importReviewBundle(bytes, { authorize } = {}) {
    const initial = readLedger();
    if (!initial) return refusal(0, 'policy_unavailable');
    let update;
    try {
      update = decodeSignedReviewBundle(bytes, signing);
    } catch (error) {
      const reason = error.code === 'invalid_review_signature' ? error.code : 'invalid_review_bundle';
      return refusal(initial.lastUpdateSequence, reason);
    }

    try {
      const result = await store.transact(async save => {
        // Check again under the writer lock after any download, body read or writer wait.
        if (authorize && !await authorize()) {
          return refusal(readLedger()?.lastUpdateSequence ?? 0, 'authority_required');
        }
        const current = readLedger();
        if (!current) return refusal(0, 'policy_unavailable');
        const sequence = current.lastUpdateSequence;
        if (update.sequence <= sequence) return refusal(sequence, 'stale_sequence');
        for (const record of update.records) {
          const previous = current.latestUpdates.get(record.assetId)?.record;
          if (previous && (record.editionId !== previous.editionId || record.sha256 !== previous.sha256)) {
            return refusal(sequence, 'review_asset_identity_changed');
          }
        }
        publish(save, current, { updates: [...current.state.updates, update] });
        return { accepted: true, sequence: update.sequence, reason: 'accepted' };
      });
      if (result.accepted) onChange();
      return result;
    } catch (error) {
      return refusal(readLedger()?.lastUpdateSequence ?? 0,
        error.code === 'policy_busy' ? 'policy_busy' : 'policy_unavailable');
    }
  }

  /** Only a server-composed reader chooses the source. No update is fetched on startup or asset reads. */
  async function refreshReview(options) {
    const initial = readLedger();
    if (!initial) return refusal(0, 'policy_unavailable');
    const sequence = initial.lastUpdateSequence;
    if (typeof readReviewUpdate !== 'function') return refusal(sequence, 'review_source_unconfigured');
    let bytes;
    try {
      bytes = await readReviewUpdate();
    } catch {
      return refusal(sequence, 'review_source_unavailable');
    }
    return importReviewBundle(bytes, options);
  }

  function checkCurrentAsset(assetId, sha256, verifyPinnedAsset) {
    const current = readLedger();
    if (!current) return deny('policy_unavailable');
    if (current.policy.isWithdrawn(assetId, sha256)) return deny('withdrawn');
    if (verifyPinnedAsset) return verifyPinnedAsset(assetId, sha256);
    const asset = assets.get(assetId);
    if (!asset) return deny('catalog_context_required');
    if (asset.sha256 !== sha256) return deny('digest_mismatch');
    return verifyConfiguredAsset(assetId);
  }

  const reviewUpdates = Object.freeze({
    importReviewBundle,
    refreshReview,
    checkCurrentAsset,
    async withCurrentPolicy(operation) {
      if (!store) throw Object.assign(new Error('Starter Library policy unavailable'), { code: 'policy_unavailable' });
      return store.transact((_publish, assertWriter) => operation(() => {
        assertWriter();
        if (!readLedger()) throw Object.assign(new Error('Starter Library policy unavailable'), { code: 'policy_unavailable' });
      }));
    },
    isKnownWithdrawal: (assetId, sha256) => readLedger()?.policy.isWithdrawn(assetId, sha256) ?? true,
    /** @returns {ReviewV1} */
    readCurrentReview: () => readLedger()?.currentReview ?? EMPTY_REVIEW,
    readReviewStatus: () => readLedger()?.status ?? null,
    readReviewHistory: () => readLedger()?.history ?? EMPTY_LEDGER.baselines,
    readPolicy: () => readLedger()?.policy ?? null,
  });
  return { reviewUpdates, registerCatalog };
}
