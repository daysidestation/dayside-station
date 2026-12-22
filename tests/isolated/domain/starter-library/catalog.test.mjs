import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';

const open = async (options = fixture.signFixture()) => {
  const { createStarterLibrary } = await import('../../../../__capabilities/starter-library/server/public.mjs');
  return createStarterLibrary(options);
};

function editReview(assetId, changes) {
  const review = structuredClone(fixture.completeReview);
  Object.assign(review.records.find(record => record.assetId === assetId), changes);
  return review;
}

function withoutReview(assetId) {
  const review = structuredClone(fixture.completeReview);
  review.records = review.records.filter(record => record.assetId !== assetId);
  return review;
}

function signedReview(review, context) {
  return open({ ...fixture.signFixture({ review }), context });
}

async function expectCatalogError(options, code) {
  await expect(open(options)).rejects.toMatchObject({ code });
}

const denied = reason => ({ allowed: false, reason });

describe('Starter Library catalog', () => {
  it('holds a reviewed episode with an unreviewed subtitle', async () => {
    const { verifyAsset } = await open();
    expect(verifyAsset('episode-v1', fixture.completeReview)).toMatchObject({ allowed: true });
    expect(verifyAsset('episode-v1', fixture.missingSubtitleReview)).toEqual(denied('missing_nested_review'));
  });

  it('keeps a signed release with a valid parent grant and no subtitle review out of the catalog', async () => {
    const { readCatalog, verifyAsset } = await signedReview(fixture.missingSubtitleReview);
    expect(verifyAsset('episode-v1')).toEqual(denied('missing_nested_review'));
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['artwork']);
  });

  it('reviews transitive children, including a subtitle’s own credit asset', async () => {
    const { verifyAsset } = await open();
    expect(verifyAsset('episode-v1', withoutReview('caption-credit-v1'))).toEqual(denied('missing_nested_review'));
  });

  it('exposes verified exact versions, byte totals and dependencies as immutable data', async () => {
    const { readCatalog } = await open();
    const catalog = readCatalog();
    expect(catalog).toMatchObject({ catalogVersion: 2, reviewSequence: 3 });
    expect(catalog.packs[0]).toMatchObject({
      id: 'episodes', version: '1', category: 'television', bytes: 97,
      requires: [{ packId: 'artwork', version: '2' }],
      items: [{ id: 'sample-episode', kind: 'episode', reader: 'media', readerVersion: '1' }],
    });
    expect(() => catalog.packs[0].items[0].assets[0].children.push('other-v1')).toThrow(TypeError);
  });

  it('returns credits for the exact edition and its nested assets', async () => {
    const { readCredits } = await open();
    expect(readCredits('episode-v1')).toMatchObject([
      { assetId: 'episode-v1', editionId: 'episode-cut-1', creator: 'Synthetic Media Workshop', license: 'CC-BY-4.0' },
      { assetId: 'sub-v1', editionId: 'sub-en-1' },
      { assetId: 'caption-credit-v1', editionId: 'caption-credit-1' },
    ]);
    expect(readCredits('episode-v1')[0]).not.toHaveProperty('reviewer');
    expect((await signedReview(fixture.missingSubtitleReview)).readCredits('episode-v1')).toEqual([]);
  });

  it('reports no eligible packs when no release has been configured', async () => {
    const { readCatalog, verifyAsset } = await import('../../../../__capabilities/starter-library/server/public.mjs');
    expect(readCatalog()).toMatchObject({ packs: [] });
    expect(verifyAsset('episode-v1', fixture.completeReview)).toEqual(denied('catalog_unavailable'));
  });

  it('composes the release with its key supplied separately by the station', async () => {
    const { createStarterLibraryStation } = await import('../../../../__backend/src/5_composition/starterLibrary.mjs');
    const roots = { dataRoot: '/unused', mediaRoot: '/unused' };
    const { publicKey, ...release } = fixture.signFixture();
    expect(createStarterLibraryStation(roots)).toBeNull();
    expect(() => createStarterLibraryStation({ ...roots, release: { ...release, publicKey } }))
      .toThrow(expect.objectContaining({ code: 'catalog_trust_unconfigured' }));
    const policyRoot = mkdtempSync(join(realpathSync(tmpdir()), 'starter-catalog-policy-'));
    try {
      const { starterLibrary, starterLibraryReady } = createStarterLibraryStation({
        ...roots, release, policyRoot,
        publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
      });
      expect(await starterLibraryReady).toBe(true);
      expect(starterLibrary.readCatalog().packs.map(pack => pack.id)).toEqual(['episodes', 'artwork']);
    } finally {
      rmSync(policyRoot, { recursive: true, force: true });
    }
  });

  it('withholds catalog entries, verification and credits when a required pack fails review', async () => {
    const { readCatalog, verifyAsset, readCredits } = await signedReview(withoutReview('poster-v1'));
    expect(readCatalog().packs).toEqual([]);
    expect(verifyAsset('episode-v1')).toEqual(denied('pack_dependency_ineligible'));
    expect(verifyAsset('episode-v1', undefined, { operation: 'recordedUse' })).toEqual(denied('pack_dependency_ineligible'));
    expect(readCredits('episode-v1')).toEqual([]);
  });

  it('checks sibling assets that are outside the requested asset’s own closure', async () => {
    const value = structuredClone(fixture.catalog);
    const { packs: [episodes, artwork] } = value;
    episodes.items.push(...artwork.items);
    episodes.bytes += artwork.bytes;
    episodes.requires = [];
    value.packs.pop();
    const { verifyAsset, readCredits } = await open(fixture.signFixture({ value, review: withoutReview('poster-v1') }));
    expect(verifyAsset('episode-v1')).toEqual(denied('pack_ineligible'));
    expect(readCredits('episode-v1')).toEqual([]);
  });

  it('checks dependencies in the requested territory even when the target has worldwide rights', async () => {
    const { readCatalog, verifyAsset, readCredits } = await signedReview(editReview('poster-v1', { territories: ['CA'] }), { territory: 'CA' });
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['episodes', 'artwork']);
    expect(verifyAsset('episode-v1', undefined, { territory: 'US' })).toEqual(denied('pack_dependency_ineligible'));
    expect(readCredits('episode-v1', { territory: 'US' })).toEqual([]);
  });

  it('compiles a chain of nested assets with a bounded number of lookups per asset', async () => {
    const value = structuredClone(fixture.catalog);
    const review = structuredClone(fixture.completeReview);
    const [pack] = value.packs;
    const [item] = pack.items;
    const sample = item.assets[0];
    const sampleRecord = review.records[0];
    const count = 200;
    item.assets = Array.from({ length: count }, (_, i) => ({
      ...sample, id: 'chain-' + i, editionId: 'edition-' + i, path: i + '.mp4',
      children: i + 1 < count ? ['chain-' + (i + 1)] : [],
    }));
    pack.bytes = item.assets.length * sample.bytes;
    review.records = [
      review.records.at(-1),
      ...item.assets.map(({ id, editionId }) => ({ ...sampleRecord, assetId: id, editionId })),
    ];
    const signed = fixture.signFixture({ value, review });
    const { createStarterLibrary } = await import('../../../../__capabilities/starter-library/server/public.mjs');
    const mapGet = Map.prototype.get;
    let lookups = 0;
    const spy = vi.spyOn(Map.prototype, 'get').mockImplementation(function (key) {
      if (typeof key === 'string' && key.startsWith('chain-')) lookups += 1;
      return mapGet.call(this, key);
    });
    let library;
    try {
      library = createStarterLibrary(signed);
    } finally {
      spy.mockRestore();
    }
    expect(library.readCatalog().packs.map(({ id }) => id)).toEqual(['episodes', 'artwork']);
    expect(lookups).toBeLessThan(20 * count);
  });

  it('rejects a signature made by a key outside the configured trust root', async () => {
    await expectCatalogError(fixture.signFixture({ wrongKey: true }), 'invalid_catalog_signature');
  });

  it('rejects objects that claim to be an Ed25519 public key', async () => {
    const signed = fixture.signFixture();
    signed.publicKey = { type: 'public', asymmetricKeyType: 'ed25519' };
    await expectCatalogError(signed, 'invalid_catalog_trust');
  });

  it('rejects signed catalog bytes with noncanonical serialization', async () => {
    const signed = fixture.signFixture({ encode: value => JSON.stringify(value, null, 2) });
    await expectCatalogError(signed, 'noncanonical_catalog');
  });

  it('rejects changes to signed bytes', async () => {
    const signed = fixture.signFixture();
    signed.catalogBytes[signed.catalogBytes.indexOf('television')] = 'X'.charCodeAt(0);
    await expectCatalogError(signed, 'invalid_catalog_signature');
  });

  it('requires a separately configured root even if a signed download declares a key', async () => {
    const { publicKey } = fixture.signFixture();
    const value = { ...fixture.catalog, publicKey: publicKey.export({ type: 'spki', format: 'pem' }) };
    const signed = fixture.signFixture({ value });
    delete signed.publicKey;
    await expectCatalogError(signed, 'catalog_trust_unconfigured');
  });

  it.each([
    ['asset ID', catalog => { catalog.packs[1].items[0].assets[0].id = 'episode-v1'; }, 'duplicate_catalog_id'],
    ['item ID', catalog => { catalog.packs[1].items[0].id = 'sample-episode'; }, 'duplicate_catalog_id'],
    ['pack version', catalog => { catalog.packs[1].id = 'episodes'; catalog.packs[1].version = '1'; }, 'duplicate_catalog_id'],
    ['pack byte count', catalog => { catalog.packs[0].bytes -= 1; }, 'invalid_catalog'],
    ['required pack version', catalog => { catalog.packs[0].requires[0].version = '3'; }, 'invalid_catalog'],
    ['asset path', catalog => { catalog.packs[0].items[0].assets[0].path = '../episode.mp4'; }, 'invalid_catalog'],
    ['asset case collision', catalog => { catalog.packs[0].items[0].assets[1].path = 'EPISODE.MP4'; }, 'invalid_catalog'],
    ['unknown child', catalog => { catalog.packs[0].items[0].assets[0].children = ['unknown-v1']; }, 'invalid_catalog'],
    ['cycle of children', catalog => { catalog.packs[0].items[0].assets[2].children = ['episode-v1']; }, 'invalid_catalog'],
    ['cycle of packs', catalog => { catalog.packs[1].requires = [{ packId: 'episodes', version: '1' }]; }, 'invalid_catalog'],
  ])('rejects a signed catalog with invalid %s', async (_, change, code) => {
    const value = structuredClone(fixture.catalog);
    change(value);
    await expectCatalogError(fixture.signFixture({ value }), code);
  });

  it('keeps unsigned changes to otherwise valid review evidence out', async () => {
    const review = editReview('episode-v1', { reviewer: 'Imposter' });
    const { readCatalog, verifyAsset } = await open({ ...fixture.signFixture(), review });
    expect(verifyAsset('episode-v1')).toEqual(denied('review_digest_mismatch'));
    expect(readCatalog().packs).toEqual([]);
  });

  it.each([
    ['different edition of the same episode', { editionId: 'episode-cut-2' }, 'edition_mismatch'],
    ['different bytes of the same edition', { sha256: '0'.repeat(64) }, 'digest_mismatch'],
    ['unsupported license', { license: 'CC-BY-NC-4.0' }, 'unsupported_license'],
    ['incompatible condition', { redistribution: { allowed: true, conditions: ['noncommercial-only'] } }, 'incompatible_grant'],
    ['missing attribution', { attribution: '' }, 'invalid_review'],
    ['structured credit metadata where change text is expected', { changes: { reviewer: 'Fixture reviewer' } }, 'invalid_review'],
    ['missing review evidence', { evidence: [] }, 'invalid_review'],
    ['impossible review date', { reviewedAt: '2026-02-31' }, 'invalid_review'],
    ['no redistribution', { redistribution: { allowed: false, conditions: [] } }, 'redistribution_not_granted'],
    ['no recorded use', { recordedUse: { allowed: false, conditions: [] } }, 'recorded_use_not_granted'],
    ['modification without permission', { modified: true, modifications: { allowed: false, conditions: [] } }, 'modification_not_granted'],
    ['project-authored recording without an explicit grant', { projectAuthored: true }, 'missing_project_grant'],
    ['foreign territory', { territories: ['CA'] }, 'territory_not_granted'],
  ])('denies the exact edition with %s', async (_, changes, reason) => {
    const { readCatalog, verifyAsset } = await signedReview(editReview('episode-v1', changes));
    expect(verifyAsset('episode-v1')).toEqual(denied(reason));
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['artwork']);
  });

  it('allows a reviewed standard CC BY 3.0 Unported edition with offline credits', async () => {
    const { readCatalog, verifyAsset, readCredits } = await signedReview(editReview('episode-v1', {
      license: 'CC-BY-3.0', licenseUrl: 'http://creativecommons.org/licenses/by/3.0/',
      modified: true, changes: 'Trimmed the title card.',
      attribution: 'Synthetic Episode by Synthetic Media Workshop. Title and copyright notice retained.',
    }));
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['episodes', 'artwork']);
    expect(verifyAsset('episode-v1')).toEqual({ allowed: true, reason: 'reviewed' });
    expect(readCredits('episode-v1')[0]).toMatchObject({
      source: 'https://example.invalid/editions/episode-cut-1',
      license: 'CC-BY-3.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
      changes: 'Trimmed the title card.',
    });
  });

  it.each([
    ['absent attribution', { attribution: '' }, 'invalid_review'],
    ['unusable source', { source: 'TBD' }, 'invalid_review'],
    ['absent adaptation credit', { modified: true }, 'invalid_review'],
    ['incompatible restrictions', { modifications: { allowed: true, conditions: ['no-redistribution'] } }, 'incompatible_grant'],
    ['a conflicting ported license URI', { licenseUrl: 'https://creativecommons.org/licenses/by/3.0/us/' }, 'unsupported_license'],
    ['a ported license identifier', { license: 'CC-BY-3.0-US' }, 'unsupported_license'],
    ['ShareAlike conditions', { license: 'CC-BY-SA-3.0' }, 'unsupported_license'],
  ])('withholds the CC BY 3.0 edition with %s', async (_, changes, reason) => {
    const { readCatalog, verifyAsset, readCredits } = await signedReview(editReview('episode-v1', { license: 'CC-BY-3.0', ...changes }));
    expect(verifyAsset('episode-v1')).toEqual(denied(reason));
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['artwork']);
    expect(readCredits('episode-v1')).toEqual([]);
  });

  it.each(['CC-BY-3.0', 'CC-BY-4.0'])('retains supplied %s credit fields offline', async license => {
    const credit = {
      title: 'Synthetic Episode',
      creator: 'Synthetic Workshop',
      attributionParties: ['Synthetic Arts Fund', 'Original Cut Editor'],
      notices: ['© Synthetic Workshop 2025', 'CC BY credit notice', 'Supplied warranty notice'],
      sourceUri: 'https://example.invalid/credits/episode-cut-1',
      previousChanges: ['Original cut remastered by Synthetic Workshop.'],
      modified: true,
      changes: 'Prepared an offline cut.',
    };
    const { verifyAsset, readCredits } = await signedReview(editReview('episode-v1', { license, ...credit }));
    expect(verifyAsset('episode-v1')).toEqual({ allowed: true, reason: 'reviewed' });
    expect(readCredits('episode-v1')[0]).toMatchObject({
      ...credit, source: 'https://example.invalid/editions/episode-cut-1',
    });
    expect(Object.isFrozen(readCredits('episode-v1')[0].notices)).toBe(true);
  });

  it('retains a reviewer’s explicit findings that no title, credit holders, notices or change history were supplied', async () => {
    const credit = { title: null, creator: null, attributionParties: [], notices: [], sourceUri: null, previousChanges: [] };
    const { verifyAsset, readCredits } = await signedReview(editReview('episode-v1', { license: 'CC-BY-3.0', ...credit }));
    expect(verifyAsset('episode-v1')).toEqual({ allowed: true, reason: 'reviewed' });
    expect(readCredits('episode-v1')[0]).toMatchObject({ ...credit, modified: false });
  });

  it.each([
    ['CC-BY-3.0', 'notices'],
    ['CC-BY-3.0', 'title'],
    ['CC-BY-3.0', 'creator'],
    ['CC-BY-3.0', 'attributionParties'],
    ['CC-BY-4.0', 'notices'],
    ['CC-BY-4.0', 'sourceUri'],
    ['CC-BY-4.0', 'previousChanges'],
  ])('withholds %s with an unrecorded %s decision', async (license, field) => {
    const review = editReview('episode-v1', { license });
    delete review.records.find(record => record.assetId === 'episode-v1')[field];
    const { readCatalog, verifyAsset, readCredits } = await signedReview(review);
    expect(verifyAsset('episode-v1')).toEqual(denied('invalid_review'));
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['artwork']);
    expect(readCredits('episode-v1')).toEqual([]);
  });

  it.each([
    ['CC-BY-4.0', 'https://creativecommons.org/licenses/by-nc/4.0/'],
    ['CC0-1.0', 'https://creativecommons.org/licenses/by/4.0/'],
    ['CC-BY-4.0', 'https://example.invalid/licenses/by/4.0/'],
    ['PUBLIC-DOMAIN', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  ])('denies a conflicting declared URI for %s', async (license, licenseUrl) => {
    const { readCatalog, verifyAsset } = await signedReview(editReview('episode-v1', {
      license, licenseUrl, ...(license === 'PUBLIC-DOMAIN' ? { publicDomainBasis: 'Reviewed synthetic basis' } : {}),
    }));
    expect(verifyAsset('episode-v1')).toEqual(denied('unsupported_license'));
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['artwork']);
  });

  it.each([
    ['CC-BY-3.0', 'https://creativecommons.org/licenses/by/3.0/legalcode.en', 'https://creativecommons.org/licenses/by/3.0/'],
    ['CC-BY-4.0', 'https://creativecommons.org/licenses/by/4.0/legalcode.en', 'https://creativecommons.org/licenses/by/4.0/'],
    ['CC0-1.0', 'http://creativecommons.org/publicdomain/zero/1.0/legalcode', 'https://creativecommons.org/publicdomain/zero/1.0/'],
    ['CC-BY-4.0', null, 'https://creativecommons.org/licenses/by/4.0/'],
    ['CC0-1.0', null, 'https://creativecommons.org/publicdomain/zero/1.0/'],
  ])('emits the canonical license URI for %s', async (license, suppliedUri, canonicalUri) => {
    const { readCredits } = await signedReview(editReview('episode-v1', {
      license, ...(suppliedUri ? { licenseUrl: suppliedUri } : {}),
    }));
    expect(readCredits('episode-v1')[0]).toMatchObject({ license, licenseUrl: canonicalUri });
  });

  it.each([
    ['empty supplied title', { title: '' }],
    ['empty supplied notice', { notices: [''] }],
    ['invalid supplied source URI', { sourceUri: 'javascript:alert(1)' }],
    ['change text on an unmodified edition', { modified: false, changes: 'Edited the text.' }],
  ])('denies %s in a reviewed credit record', async (_, fields) => {
    const { verifyAsset } = await signedReview(editReview('episode-v1', fields));
    expect(verifyAsset('episode-v1')).toEqual(denied('invalid_review'));
  });

  it('accepts a reviewed public-domain basis within the approved territory', async () => {
    const { verifyAsset, readCredits } = await signedReview(editReview('episode-v1', {
      license: 'PUBLIC-DOMAIN', publicDomainBasis: 'Synthetic example for the reviewed edition in the US', territories: ['US'],
    }), { territory: 'US' });
    expect(verifyAsset('episode-v1')).toEqual({ allowed: true, reason: 'reviewed' });
    expect(readCredits('episode-v1')[0]).toMatchObject({
      license: 'PUBLIC-DOMAIN', licenseUrl: null, publicDomainBasis: 'Synthetic example for the reviewed edition in the US',
    });
  });

  it('requires a public-domain basis for the reviewed edition', async () => {
    const { verifyAsset } = await signedReview(editReview('episode-v1', { license: 'PUBLIC-DOMAIN' }));
    expect(verifyAsset('episode-v1')).toEqual(denied('invalid_review'));
  });

  it('distinguishes redistribution for a standalone image from recording it', async () => {
    const { verifyAsset } = await signedReview(editReview('poster-v1', { recordedUse: { allowed: false, conditions: [] } }));
    expect(verifyAsset('poster-v1', undefined, { operation: 'redistribution' })).toMatchObject({ allowed: true });
    expect(verifyAsset('poster-v1', undefined, { operation: 'recordedUse' })).toEqual(denied('recorded_use_not_granted'));
  });

  it('denies a duplicate review record', async () => {
    const review = structuredClone(fixture.completeReview);
    review.records.push(review.records[0]);
    const { verifyAsset } = await signedReview(review);
    expect(verifyAsset('episode-v1')).toEqual(denied('duplicate_review_id'));
  });

  it('requires recorded-use permission beneath a recording nested under a manifest asset', async () => {
    const value = structuredClone(fixture.catalog);
    const [manifest, recording] = value.packs[0].items[0].assets;
    manifest.mime = 'application/json';
    recording.mime = 'video/mp4';
    const review = editReview('caption-credit-v1', { recordedUse: { allowed: false, conditions: [] } });
    const { readCatalog, verifyAsset } = await open(fixture.signFixture({ value, review }));
    expect(verifyAsset('episode-v1')).toEqual(denied('recorded_use_not_granted'));
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['artwork']);
  });

  it('checks the declared territory at release and again at use', async () => {
    const { readCatalog, verifyAsset } = await signedReview(editReview('episode-v1', { territories: ['CA'] }), { territory: 'CA' });
    expect(readCatalog().packs.map(pack => pack.id)).toEqual(['episodes', 'artwork']);
    expect(verifyAsset('episode-v1', undefined, { territory: 'US', operation: 'recordedUse' })).toEqual(denied('territory_not_granted'));
  });

  it('checks the bytes being used against the signed digest', async () => {
    const { verifyAsset } = await open();
    expect(verifyAsset('episode-v1', undefined, { bytes: fixture.assetBytes['episode-v1'] })).toMatchObject({ allowed: true });
    expect(verifyAsset('episode-v1', undefined, { bytes: Buffer.alloc(fixture.assetBytes['episode-v1'].length) })).toEqual(denied('digest_mismatch'));
  });
});
