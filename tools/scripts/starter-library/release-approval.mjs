import { isPrivateHost } from '#system/utils/privateHost.mjs';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import { encodeCanonicalJson, verifySignedJson } from '../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { isSha256, isStarterAlias } from '../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';
import { assertReceipt, assertReviewContinuity, checkLocalCandidate, checkPublication, releaseError } from './build-release.mjs';

const activities = new Map([
  ['fitness', 'workout'], ['piano', 'course'], ['movies', 'movie'], ['tv', 'episode'], ['music', 'track'],
  ['sheet-music', 'score'], ['school', 'lesson'], ['artwork', 'artwork'], ['books', 'book'],
]);
// A rehearsal says so inside its signed review, so no report or folder name can drop the mark.
export const REHEARSAL_MARK = 'REHEARSAL ONLY';
export const isRehearsal = update => update.records.some(({ reviewer }) => reviewer.startsWith(REHEARSAL_MARK));
const positive = value => Number.isSafeInteger(value) && value > 0;
const requireMatch = condition => { if (!condition) throw releaseError('approval_mismatch'); };

function checkOrigin(origin, decision) {
  const url = new URL(origin);
  requireMatch(origin === url.href && origin.endsWith('/') && !url.username && !url.password
    && !url.search && !url.hash && !url.pathname.includes('%'));
  if (decision === 'rehearse') requireMatch(url.protocol === 'http:' && url.hostname === '127.0.0.1');
  else requireMatch(decision === 'publish' && url.protocol === 'https:' && !isPrivateHost(url.hostname));
}

export function assertReaderRows(catalog, rows) {
  requireMatch(Array.isArray(rows) && rows.length === activities.size);
  const remaining = new Map(activities);
  for (const { category, itemId, credits, passed } of rows) {
    const kind = remaining.get(category);
    requireMatch(passed === true && remaining.delete(category) && Array.isArray(credits));
    const items = catalog.packs.filter(pack => pack.category === category).flatMap(pack => pack.items);
    const item = items.find(item => item.kind === kind && (item.alias ?? 'starter:' + item.id) === itemId);
    requireMatch(item && item.assets.length > 0 && credits.length === item.assets.length);
    for (const asset of item.assets) {
      requireMatch(credits.some(credit => credit.assetId === asset.id && credit.editionId === asset.editionId
        && credit.sha256 === asset.sha256));
    }
  }
}

function checkOfflineActions(candidate, updated, { browser, readers, afterUpdate, withdrawnEpisode, withdrawnArtwork, withdrawnBook }) {
  requireMatch(browser.externalRequests === 0 && browser.pageErrors === 0);
  for (const run of [browser.installed, browser.afterUpdate]) {
    requireMatch(Array.isArray(run) && run.length === activities.size
      && [...activities.keys()].every(category => run.includes(category)));
  }
  requireMatch(withdrawnEpisode.play === 404 && withdrawnEpisode.current === 404
    && withdrawnEpisode.oldPin === 404 && withdrawnEpisode.nextEpisode === 200);
  requireMatch(withdrawnArtwork.current === 404 && withdrawnArtwork.oldPin === 404 && withdrawnArtwork.secondWork === 200);
  for (const [catalog, rows, observation] of [[candidate.catalog, readers, withdrawnBook.oldPin],
    [updated.catalog, afterUpdate, withdrawnBook.current]]) {
    const { itemId } = rows.find(row => row.category === 'books');
    const book = catalog.packs.filter(pack => pack.category === 'books').flatMap(pack => pack.items)
      .find(item => (item.alias ?? 'starter:' + item.id) === itemId);
    const pageCount = book.assets.filter(asset => asset.role === 'page' || asset.role === 'cover').length;
    requireMatch(positive(pageCount) && observation.play === 404 && observation.manifest === 404 && observation.cover === 404
      && Array.isArray(observation.pages) && observation.pages.length === pageCount
      && observation.pages.every(status => status === 404));
  }
}

function checkHeldProposal(catalog, observation) {
  const { itemId, eligibleItemId, releaseDenial, search, catalog: visible, eligibleSearch, eligibleCatalog } = observation;
  const items = new Set(catalog.packs.flatMap(pack => pack.items.map(item => item.alias ?? 'starter:' + item.id)));
  requireMatch(isStarterAlias(itemId) && itemId !== eligibleItemId
    && !items.has(itemId) && items.has(eligibleItemId) && releaseDenial === 'missing_review'
    && search === false && visible === false && eligibleSearch === true && eligibleCatalog === true);
}

function checkEvidence(candidate, updated, evidence) {
  const { manifestDigest, catalog } = candidate;
  const newKeys = [...updated.assets.keys()].filter(key => !candidate.assets.has(key));
  requireMatch(evidence.manifestDigest === manifestDigest && evidence.updateManifestDigest === updated.manifestDigest
    && updated.catalog.catalogVersion > catalog.catalogVersion && updated.update.sequence >= candidate.update.sequence
    && (updated.update.sequence !== candidate.update.sequence || updated.reviewBundle.equals(candidate.reviewBundle))
    && newKeys.length > 0 && evidence.startupRequests === 0 && evidence.unexpectedNetworkRequests === 0
    && Number.isSafeInteger(evidence.verifiedDownloads)
    && evidence.verifiedDownloads >= candidate.assets.size + newKeys.length
    && evidence.withdrawnUrlStatus === 404 && evidence.heldTitleVisible === false
    && evidence.staleReview?.accepted === false && evidence.staleReview.reason === 'stale_sequence'
    && positive(evidence.staleReview.sequence) && evidence.staleReview.sequence > updated.update.sequence);
  assertReviewContinuity(candidate.update, updated.update);
  for (const [key, bytes] of candidate.files) {
    const unchanged = updated.files.get(key);
    requireMatch(unchanged === undefined || bytes.equals(unchanged));
  }
  checkHeldProposal(catalog, evidence.heldProposal);
  const { before, after } = evidence.personalFileDigests;
  const counts = evidence.progressCounts;
  requireMatch(Array.isArray(before) && Array.isArray(after) && before.length > 0 && before.length === after.length
    && before.every((hash, i) => isSha256(hash) && hash === after[i])
    && positive(counts.before) && counts.before === counts.after);
  assertReaderRows(catalog, evidence.readers);
  assertReaderRows(updated.catalog, evidence.afterUpdate);
  checkOfflineActions(candidate, updated, evidence);
}

// The operator decision, current policy, evidence and trust roots come from
// independent local inputs. Release files cannot supply or override them.
function prepared(release, approval, { origin, trustRoot, currentReviewBundle, evidence, updateRelease, territory }) {
  requireMatch(approval && approval.origin === origin && approval.manifestDigest === release.manifestDigest);
  checkOrigin(origin, approval.decision);
  // The public origin has no geographic access controls. A regional review
  // may support a local rehearsal but cannot authorize a public download.
  if (approval.decision === 'publish') requireMatch(territory === undefined || territory === 'WORLDWIDE');
  requireMatch((approval.territory ?? 'WORLDWIDE') === (territory ?? 'WORLDWIDE'));
  requireMatch(evidence.source === 'reviewed-staging'
    || (evidence.source === 'synthetic' && approval.decision === 'rehearse'));
  const candidate = checkPublication(release, trustRoot, territory);
  requireMatch(approval.catalogVersion === candidate.catalog.catalogVersion
    && approval.reviewSequence === candidate.update.sequence
    && currentReviewBundle instanceof Uint8Array && candidate.reviewBundle.equals(currentReviewBundle)
    && approval.evidenceSha256 === sha256Bytes(encodeCanonicalJson(evidence)));
  const updated = checkPublication(updateRelease, trustRoot, territory);
  if (approval.decision === 'publish') requireMatch(!isRehearsal(candidate.update) && !isRehearsal(updated.update));
  for (const { catalog: { packs } } of [candidate, updated]) {
    requireMatch(new Set(packs.map(pack => pack.id)).size === packs.length);
  }
  checkEvidence(candidate, updated, evidence);
  return candidate;
}

export function canPublishRelease(release, approval, policy) {
  try { prepared(release, approval, policy); return true; }
  catch { return false; }
}

function verifiedReadback(receipt, candidate, origin) {
  requireMatch(receipt?.verified === true && receipt.origin === origin);
  assertReceipt(receipt, candidate);
  return receipt;
}

export function verifyReleasePointer(bytes, origin, key) {
  const { signature, ...pointer } = JSON.parse(bytes);
  if (typeof signature !== 'string' || Object.keys(pointer).length !== 4
    || !encodeCanonicalJson({ ...pointer, signature }).equals(bytes) || pointer.origin !== origin
    || !positive(pointer.catalogVersion) || !positive(pointer.reviewSequence) || !isSha256(pointer.manifestDigest)) {
    throw releaseError('invalid_current_pointer');
  }
  const signed = Buffer.from(signature, 'base64');
  if (signed.toString('base64') !== signature) throw releaseError('invalid_current_pointer');
  verifySignedJson(encodeCanonicalJson(pointer), signed, key, 'pointer');
  return pointer;
}

/** Publish from a private stage through the destination's atomic policy and pointer commit. */
export async function publishApprovedRelease(release, approval, policy, destination) {
  let candidate, origin, trustRoot;
  try {
    candidate = prepared(release, approval, policy);
    ({ origin, trustRoot } = policy);
    requireMatch(destination.origin === origin && typeof policy.signPointer === 'function'
      && typeof policy.readCurrentReview === 'function' && typeof policy.exerciseOffline === 'function'
      && typeof destination.read === 'function' && typeof destination.beginStage === 'function');
  } catch {
    return { status: 'held' };
  }
  const { catalog: { catalogVersion }, manifestDigest, update, files, inventoryKey } = candidate;
  const identity = Object.freeze({ origin, catalogVersion, manifestDigest, reviewSequence: update.sequence });
  const assertCurrent = async () => {
    const bytes = await policy.readCurrentReview();
    requireMatch(bytes instanceof Uint8Array && candidate.reviewBundle.equals(bytes) && destination.origin === origin);
  };
  let stage;
  let commitMayHaveSucceeded = false;
  try {
    await assertCurrent();
    const observed = await destination.read('current.json');
    requireMatch(observed == null || observed instanceof Uint8Array);
    const previous = observed == null ? null : Buffer.from(observed);
    if (previous) {
      const prior = verifyReleasePointer(previous, origin, trustRoot.catalogPublicKey);
      requireMatch(prior.reviewSequence <= update.sequence);
    }
    await checkLocalCandidate(candidate, key => key === 'current.json' ? previous : destination.read(key), trustRoot);
    await assertCurrent();
    const signature = Buffer.from(await policy.signPointer(encodeCanonicalJson(identity))).toString('base64');
    const pointer = encodeCanonicalJson({ ...identity, signature });
    verifyReleasePointer(pointer, origin, trustRoot.catalogPublicKey);
    await assertCurrent();

    stage = await destination.beginStage(identity);
    requireMatch(stage && ['read', 'putIfAbsent', 'commit', 'discard'].every(key => typeof stage[key] === 'function'));
    const entries = [...files].filter(([key]) => key !== inventoryKey).concat([[inventoryKey, files.get(inventoryKey)]]);
    for (const [key, bytes] of entries) {
      await assertCurrent();
      await stage.putIfAbsent(key, Buffer.from(bytes));
      await assertCurrent();
      const stored = await stage.read(key);
      requireMatch(stored instanceof Uint8Array && bytes.equals(stored));
    }
    const expectedFiles = new Map(entries.map(([key, bytes]) => [key, { bytes: bytes.length, sha256: sha256Bytes(bytes) }]));
    await assertCurrent();
    // The destination serializes review advancement, immutable object visibility
    // and pointer CAS. A lost acknowledgement can follow a successful commit.
    commitMayHaveSucceeded = true;
    const committed = await stage.commit({
      expectedReviewBundle: Buffer.from(candidate.reviewBundle), expectedPointer: previous,
      pointer: Buffer.from(pointer), expectedFiles,
    });
    if (committed === false) commitMayHaveSucceeded = false;
    requireMatch(committed === true);
    await assertCurrent();
    const current = await destination.read('current.json');
    requireMatch(current instanceof Uint8Array && pointer.equals(current));
    const { verifyApprovedRelease } = await import('./verify-release.mjs');
    const receipt = verifiedReadback(await verifyApprovedRelease(release, approval, policy, pointer), candidate, origin);
    await assertCurrent();
    return { status: approval.decision === 'rehearse' ? 'rehearsed' : 'published', ...identity, receipt };
  } catch {
    const status = commitMayHaveSucceeded ? 'readback_required' : 'stopped';
    return { status, catalogVersion, manifestDigest };
  } finally {
    // A staging handle never owns the public objects, including after a lost reply.
    try { await stage?.discard(); } catch { /* Private stages also expire at the destination. */ }
  }
}
