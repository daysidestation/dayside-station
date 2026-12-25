import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import { encodeCanonicalJson } from '../../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { canPublishRelease, REHEARSAL_MARK } from '../../../../tools/scripts/starter-library/release-approval.mjs';
import { buildStagingSet, readStagingSet, reviewProblems, writeStagingSet } from '../../../../tools/scripts/starter-library/staging-set.mjs';
import { openSignedLibrary, standInProposals } from '../../../_fixtures/starter-library/offlineCatalog.mjs';
import { createOfflineStation } from '../../../_lib/starter-library/offlineOrigin.mjs';
import { verifyInstalledLibrary } from '../../../_lib/starter-library/installMatrix.mjs';

const activities = ['artwork', 'books', 'fitness', 'movies', 'music', 'piano', 'school', 'sheet-music', 'tv'];
let root, folder, proposals, keys, trustRoot;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'station-offline-readers-'));
  folder = join(root, 'signed');
  await mkdir(join(root, 'origin'), { mode: 0o700 });
  proposals = await standInProposals();
  keys = { catalog: generateKeyPairSync('ed25519'), review: generateKeyPairSync('ed25519') };
  trustRoot = { catalogPublicKey: keys.catalog.publicKey, reviewPublicKey: keys.review.publicKey };
});
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const recordsFrom = reviewer => proposals.flatMap(entry => entry.records).map(record => ({ ...record, reviewer }));
const buildSet = records => buildStagingSet({
  proposals, records, reviewedAt: '2026-12-24', trustRoot,
  signCatalog: bytes => sign(null, bytes, keys.catalog.privateKey), signReview: bytes => sign(null, bytes, keys.review.privateKey),
});

function decide(decision, proof, { release, updateRelease }) {
  const evidence = { ...proof, browser: { installed: activities, afterUpdate: activities, externalRequests: 0, pageErrors: 0 } };
  const origin = decision === 'publish' ? 'https://media.example.invalid/' : 'http://127.0.0.1/';
  return canPublishRelease(release, {
    decision, origin, catalogVersion: release.catalog.catalogVersion, reviewSequence: release.catalog.reviewSequence,
    manifestDigest: release.manifestDigest, evidenceSha256: sha256Bytes(encodeCanonicalJson(evidence)),
  }, { origin, trustRoot, currentReviewBundle: release.reviewBundle, evidence, updateRelease });
}

it('runs the offline check on a release signed elsewhere and holds a rehearsal back from the public', async () => {
  await writeStagingSet(folder, await buildSet(recordsFrom(REHEARSAL_MARK + ', throwaway keys')));
  const library = await openSignedLibrary(folder, trustRoot, { standIns: true });
  const station = await createOfflineStation({ root, origin: join(root, 'origin'), trustRoot, expected: library.expected });
  const proof = await verifyInstalledLibrary(library, station);
  expect(proof).toMatchObject({ source: 'reviewed-staging', scope: expect.stringContaining('throwaway keys'),
    staleReview: { accepted: false, sequence: 2, reason: 'stale_sequence' } });
  const set = await readStagingSet(folder, trustRoot);
  expect(decide('rehearse', proof, set)).toBe(true);
  expect(decide('publish', proof, set)).toBe(false);
  // The same observations pass once a person's review is signed in place of the mark.
  const reviewed = await buildSet(recordsFrom('Example reviewer'));
  const restated = { ...proof, manifestDigest: reviewed.release.manifestDigest, updateManifestDigest: reviewed.updateRelease.manifestDigest };
  expect(decide('publish', restated, reviewed)).toBe(true);
  expect(decide('publish', { ...restated, source: 'synthetic' }, reviewed)).toBe(false);
}, 60_000);

it('refuses missing records before asking for a signature', async () => {
  const records = recordsFrom('Example reviewer');
  const signer = vi.fn();
  expect(reviewProblems(proposals, records)).toEqual([]);
  const [{ assetId }] = records;
  expect(reviewProblems(proposals, records.slice(1))).toContainEqual({ assetId, reason: 'missing_review' });
  expect(reviewProblems(proposals, [...records, { ...records[0], assetId: 'stranger' }])).toContainEqual({ assetId: 'stranger', reason: 'unknown_asset' });
  await expect(buildStagingSet({ proposals, records: records.slice(1), reviewedAt: '2026-12-24', trustRoot, signCatalog: signer, signReview: signer }))
    .rejects.toMatchObject({ code: expect.stringMatching(/^missing_/) });
  expect(signer).not.toHaveBeenCalled();
});

it('reads only a complete set that matches the separately supplied keys', async () => {
  await writeStagingSet(folder, await buildSet(recordsFrom('Example reviewer')));
  const other = generateKeyPairSync('ed25519').publicKey;
  await expect(readStagingSet(folder, { ...trustRoot, catalogPublicKey: other })).rejects.toMatchObject({ code: 'invalid_catalog_signature' });
  await expect(readStagingSet(folder, { ...trustRoot, reviewPublicKey: other })).rejects.toMatchObject({ code: 'invalid_review_signature' });
  const changed = join(folder, 'artifacts/films/1', (await readdir(join(folder, 'artifacts/films/1')))[0]);
  await writeFile(changed, Buffer.concat([await readFile(changed), Buffer.from('x')]));
  await expect(readStagingSet(folder, trustRoot)).rejects.toMatchObject({ code: 'asset_digest_mismatch' });
});
