import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRealPacks } from '../../../_fixtures/starter-library/realPacks.mjs';
import { FIRST_RELEASE, readProposals } from '../../../../tools/scripts/starter-library/sign-release.mjs';
import { reviewProblems, rightsNotes } from '../../../../tools/scripts/starter-library/staging-set.mjs';
import { expect, it } from 'vitest';
import source from '../../../../__capabilities/starter-library/packs/first-activities/source.json';
import { activityPages, buildActivityBook } from '../../../../tools/scripts/starter-library/first-activities.mjs';

it('covers four activities in five pages', () => {
  const pages = activityPages(source);
  expect(pages.map(p => p.topic)).toEqual(['cover', 'games', 'household', 'money', 'personal']);
  expect(pages.map(p => p.index)).toEqual([1, 2, 3, 4, 5]);
  expect(pages[0].title).toBe('Four things to try today');
  for (const page of pages) {
    expect(page.text).not.toMatch(/https?:|sign in|account number|send money/i);
    expect(page).toEqual({ ...source[page.index - 1], index: page.index });
  }
});

it('requires descriptions', () => {
  const copy = structuredClone(source);
  copy[2].description = '';
  expect(() => activityPages(copy)).toThrow(/description/);
});

it('rejects a missing, extra or misplaced page', () => {
  const copy = structuredClone(source);
  expect(() => activityPages(copy.slice(0, 4))).toThrow(/five/);
  expect(() => activityPages([...copy, copy[0]])).toThrow(/five/);
  [copy[1], copy[2]] = [copy[2], copy[1]];
  expect(() => activityPages(copy)).toThrow(/games/);
});

it.each([
  ['title', ' '],
  ['text', null],
  ['description', undefined],
  ['description', '   '],
  ['description', source[3].text],
  ['text', '<form></form>'],
  ['title', 'https://example.org'],
])('rejects invalid %s content (%s)', (field, value) => {
  const copy = structuredClone(source);
  copy[3][field] = value;
  expect(() => activityPages(copy)).toThrow(new RegExp(field));
});

it('rejects embedded actions', () => {
  const copy = structuredClone(source);
  copy[4].action = 'save';
  expect(() => activityPages(copy)).toThrow(/action/);
});

const fontPath = '__backend/assets/fonts/atkinson-hyperlegible/AtkinsonHyperlegible-Regular.ttf';

it('holds all sixteen reproducible assets and refuses changed or missing files', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'activity-book-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const outputRoot = join(root, 'media/img/first');
  const second = join(root, 'media/img/second');
  await mkdir(outputRoot, { recursive: true });
  await mkdir(second);
  await expect(buildActivityBook(source, { outputRoot, fontPath: 'package.json' })).rejects.toThrow(/font/i);
  const { pack, manifest } = await buildActivityBook(source, { outputRoot, fontPath });
  await expect(buildActivityBook(source, { outputRoot, fontPath })).rejects.toThrow(/exist/i);
  expect(await buildActivityBook(source, { outputRoot: second, fontPath })).toEqual({ pack, manifest });
  expect(pack).toMatchObject({ id: 'first-activities', version: '1', releaseStatus: 'pending-rights' });
  expect(FIRST_RELEASE).not.toContain(pack.id);
  const names = [pack.id];
  const proposals = await readProposals(outputRoot, names);
  expect(proposals[0].pack).toEqual(pack);
  expect((await readProposals(second, names))[0].pack).toEqual(pack);
  expect(reviewProblems(proposals, [])).toHaveLength(16);
  const [{ records }] = await readRealPacks(outputRoot, names);
  const incomplete = records.filter(record => record.assetId !== 'first-activities-description-2');
  expect(reviewProblems(proposals, incomplete)).toEqual(expect.arrayContaining([
    { assetId: 'first-activities-pages', reason: 'missing_nested_review' },
    { assetId: 'first-activities-image-2', reason: 'missing_nested_review' },
    { assetId: 'first-activities-description-2', reason: 'missing_review' },
  ]));
  const { assets } = pack.items[0];
  expect(assets).toHaveLength(16);
  for (const asset of assets) {
    expect(rightsNotes(pack, asset)).toMatchObject({ reviewStatus: 'pending-grant', grantEvidence: null });
  }
  expect(manifest).toEqual(JSON.parse(await readFile('__capabilities/starter-library/packs/first-activities/pages.json')));
  expect(manifest.pages).toHaveLength(5);
  expect(assets.find(a => a.role === 'manifest').children).toEqual(manifest.pages.map(p => p.imageId));
  const asset = id => assets.find(a => a.id === id);
  for (const page of manifest.pages) {
    const image = asset(page.imageId);
    expect(image.children).toEqual([page.descriptionId, page.transcriptionId]);
    const png = proposals[0].files.get(image.path);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 1600]);
  }
  const file = id => join(outputRoot, 'packs', pack.id, asset(id).path);
  const image = file(manifest.pages[1].imageId);
  const bytes = await readFile(image);
  bytes[100] ^= 1;
  await writeFile(image, bytes);
  await expect(readProposals(outputRoot, names)).rejects.toThrow(/not the proposed file/);
  await unlink(join(second, 'packs', pack.id, asset(manifest.pages[0].descriptionId).path));
  await expect(readProposals(second, names)).rejects.toThrow(/missing/);
});
