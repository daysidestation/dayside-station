/**
 * @typedef {{allowed:boolean, conditions:string[]}} Grant
 * @typedef {{assetId:string, editionId:string, sha256:string, creator:string|null, title:string|null,
 *   attributionParties:string[], notices:string[], source:string, sourceUri:string|null, previousChanges:string[],
 *   license:string, licenseUrl?:string|null, publicDomainBasis?:string, territories:string[], attribution:string,
 *   modified:boolean, changes?:string|null, modifications:Grant, redistribution:Grant, recordedUse:Grant,
 *   projectAuthored:boolean, grantEvidence?:string, reviewer:string, evidence:string[],
 *   reviewedAt:string}} ReviewRecord
 * @typedef {{schemaVersion:1, reviewSequence:number, records:ReviewRecord[]}} ReviewV1
 * @typedef {{allowed:boolean, reason:string}} ReviewDecision
 * @typedef {'release'|'redistribution'|'recordedUse'|'modifications'} Operation
 * @typedef {{territory?:string, operation?:Operation}} ReviewContext
 */

const CC_ORIGIN = 'https://creativecommons.org';
const LICENSE_PATHS = new Map([
  ['PUBLIC-DOMAIN', null],
  ['CC0-1.0', '/publicdomain/zero/1.0/'],
  ['CC-BY-3.0', '/licenses/by/3.0/'],
  ['CC-BY-4.0', '/licenses/by/4.0/'],
]);
const CONDITIONS = new Set(['attribution', 'indicate-changes']);
const OPERATIONS = new Set(['release', 'redistribution', 'recordedUse', 'modifications']);
const TERRITORY = /^(?:WORLDWIDE|[A-Z]{2})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const filled = value => typeof value === 'string' && value.trim().length > 0;
const reviewedText = value => value === null || filled(value);
const reviewedTextList = value => Array.isArray(value) && value.every(filled);
const validTerritory = value => typeof value === 'string' && value === value.trim() && TERRITORY.test(value);
const isRecording = asset => /^(audio|video)\//.test(asset.mime);
const isWebSource = source => typeof source === 'string' && /^https?:\/\//i.test(source) && URL.canParse(source);
const compatibleGrant = grant => grant.conditions.every(condition => CONDITIONS.has(condition));

export const deny = reason => ({ allowed: false, reason });

export function canonicalLicenseUrl(license) {
  const path = LICENSE_PATHS.get(license);
  return path ? CC_ORIGIN + path : null;
}

function matchesLicenseUrl(value, license) {
  const path = LICENSE_PATHS.get(license);
  if (!path) return value === null;
  if (!isWebSource(value)) return false;
  const url = new URL(value);
  if (url.hostname !== 'creativecommons.org' || url.port || url.username || url.password) return false;
  if (url.pathname === path.slice(0, -1)) return true;
  if (!url.pathname.startsWith(path)) return false;
  const suffix = url.pathname.slice(path.length);
  return suffix === '' || /^(?:deed|legalcode)(?:\.[a-z]{2,3}(?:[-_][a-z0-9]+)*)?\/?$/i.test(suffix);
}

/** Validates a reviewer's explicit credit decisions. Null and empty lists record reviewed absence. */
function validCredits(record) {
  return [record.source, record.attribution].every(filled)
    && [record.title, record.creator].every(reviewedText)
    && [record.attributionParties, record.notices, record.previousChanges].every(reviewedTextList)
    && (record.sourceUri === null || isWebSource(record.sourceUri))
    && typeof record.modified === 'boolean'
    && (record.changes == null || (record.modified && filled(record.changes)));
}

export function validReviewDate(value) {
  if (typeof value !== 'string' || !DAY.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

const validGrant = grant => typeof grant?.allowed === 'boolean'
  && Array.isArray(grant.conditions) && grant.conditions.every(filled);

export function indexReview(review, sequence) {
  if (review?.schemaVersion !== 1 || !Array.isArray(review.records)) return { error: 'invalid_review' };
  if (review.reviewSequence !== sequence) return { error: 'review_sequence_mismatch' };
  const records = new Map();
  for (const record of review.records) {
    if (!filled(record?.assetId)) return { error: 'invalid_review' };
    if (records.has(record.assetId)) return { error: 'duplicate_review_id' };
    records.set(record.assetId, record);
  }
  return { records };
}

export function hasReviewDetails(record) {
  return validCredits(record) && filled(record.reviewer)
    && ((record.license !== 'PUBLIC-DOMAIN' && record.publicDomainBasis === undefined) || filled(record.publicDomainBasis))
    && typeof record.projectAuthored === 'boolean' && validReviewDate(record.reviewedAt)
    && Array.isArray(record.evidence) && record.evidence.length > 0 && record.evidence.every(filled)
    && Array.isArray(record.territories) && record.territories.length > 0 && record.territories.every(validTerritory)
    && [record.modifications, record.redistribution, record.recordedUse].every(validGrant);
}

function checkRecord(record, asset, territory, operation, recordedRelease) {
  if (record.editionId !== asset.editionId) return 'edition_mismatch';
  if (record.sha256 !== asset.sha256) return 'digest_mismatch';
  if (!LICENSE_PATHS.has(record.license)
    || (record.licenseUrl !== undefined && !matchesLicenseUrl(record.licenseUrl, record.license))) return 'unsupported_license';
  const ccByUnported = record.license === 'CC-BY-3.0';

  const { modifications, redistribution, recordedUse } = record;
  const declaredGrants = [modifications, redistribution, recordedUse];
  if (!hasReviewDetails(record)) return 'invalid_review';

  if (ccByUnported && !isWebSource(record.source)) return 'invalid_review';
  if (ccByUnported && !declaredGrants.every(compatibleGrant)) return 'incompatible_grant';

  if (!record.territories.includes('WORLDWIDE') && !record.territories.includes(territory)) {
    return 'territory_not_granted';
  }
  if (record.projectAuthored && !filled(record.grantEvidence)) return 'missing_project_grant';

  const grants = [];
  if (record.modified || operation === 'modifications') grants.push([modifications, 'modification_not_granted']);
  if (operation === 'release' || operation === 'redistribution') grants.push([redistribution, 'redistribution_not_granted']);
  if (recordedRelease || operation === 'recordedUse') grants.push([recordedUse, 'recorded_use_not_granted']);

  for (const [grant, reason] of grants) {
    if (!grant.allowed) return reason;
    if (!compatibleGrant(grant)) return 'incompatible_grant';
  }
  if (record.modified && !filled(record.changes)) return 'invalid_review';
  return null;
}

function checkConstrainedRecord(record, asset, indexedReview, territory, operation, recordedRelease) {
  const denial = checkRecord(record, asset, territory, operation, recordedRelease);
  if (denial) return denial;
  for (const constraint of indexedReview.constraintsFor?.(asset.id) ?? []) {
    if (constraint === record) continue;
    const inheritedDenial = checkRecord(constraint, asset, territory, operation, recordedRelease);
    if (inheritedDenial) return inheritedDenial;
  }
  return null;
}

/**
 * Compiles release decisions in child-first order. The recorded decision also
 * applies when an ancestor recording includes a non-recording asset.
 */
export function reviewReleaseAssets(assetOrder, indexedReview, territory) {
  const decisions = new Map();
  if (!indexedReview.authenticated || indexedReview.error || !validTerritory(territory)) return decisions;
  for (const asset of assetOrder) {
    if (indexedReview.isWithdrawn?.(asset) || indexedReview.hasConflict?.(asset.id)) continue;
    const record = indexedReview.records.get(asset.id);
    if (!record) continue;
    const recorded = !checkConstrainedRecord(record, asset, indexedReview, territory, 'release', true)
      && asset.children.every(id => decisions.get(id)?.recorded);
    const release = isRecording(asset) ? recorded : !checkConstrainedRecord(record, asset, indexedReview, territory, 'release', false)
      && asset.children.every(id => decisions.get(id)?.release);
    decisions.set(asset.id, { release, recorded });
  }
  return decisions;
}

/** Checks one asset's rights and credits. Pack eligibility is a separate gate. */
export function reviewAsset(assetId, assets, indexedReview, { territory = 'WORLDWIDE', operation = 'release' } = {}) {
  if (!assets.has(assetId)) return deny('unknown_asset');
  if (indexedReview.error) return deny(indexedReview.error);
  if (!validTerritory(territory) || !OPERATIONS.has(operation)) return deny('invalid_review_context');

  const records = [];
  const visited = new Map();
  const pending = [{ id: assetId, inRecording: false }];
  while (pending.length) {
    const { id, inRecording } = pending.pop();
    const asset = assets.get(id);
    if (indexedReview.isWithdrawn?.(asset)) return deny('withdrawn');
    if (indexedReview.hasConflict?.(id)) return deny('review_conflict');
    const recordedRelease = inRecording || (operation === 'release' && isRecording(asset));
    const priorRecordedRelease = visited.get(id);
    if (priorRecordedRelease === true || (priorRecordedRelease === false && !recordedRelease)) continue;
    const record = indexedReview.records.get(id);
    if (!record) return deny(id === assetId ? 'missing_review' : 'missing_nested_review');
    const denial = checkConstrainedRecord(record, asset, indexedReview, territory, operation, recordedRelease);
    if (denial) return deny(denial);
    if (!visited.has(id)) records.push(record);
    visited.set(id, recordedRelease);
    for (let index = asset.children.length - 1; index >= 0; index -= 1) {
      pending.push({ id: asset.children[index], inRecording: recordedRelease });
    }
  }

  return { allowed: true, reason: 'reviewed', records };
}
