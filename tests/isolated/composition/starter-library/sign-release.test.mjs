import { generateKeyPairSync } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { KEYS, main, readProposals } from '../../../../tools/scripts/starter-library/sign-release.mjs';
import { readStagingSet } from '../../../../tools/scripts/starter-library/staging-set.mjs';
import { standInProposals } from '../../../_fixtures/starter-library/offlineCatalog.mjs';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const pem = (kind = 'ed25519') => generateKeyPairSync(kind, { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
let root, out, review, proposals, env, said;

const saveReview = change => writeFile(review, JSON.stringify({
  sequence: 1, reviewedAt: '2026-12-24', withdrawnAssetIds: [], withdrawnHashes: [], records: proposals.flatMap(({ records }) => records), ...change,
}));
const run = (...args) => main([root, '--review', review, ...args], { env, say: line => said.push(line), read: async () => proposals });

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'sign-release-'));
  out = join(root, 'signed');
  review = join(root, 'review.json');
  proposals = await standInProposals();
  env = { [KEYS.catalog]: pem(), [KEYS.review]: pem() };
  said = [];
  await saveReview();
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('signs a set that the offline check can read with the public keys, and leaves no private key', async () => {
  await run(out);
  const [catalogPublicKey, reviewPublicKey] = await Promise.all(['catalog', 'review'].map(name => readFile(join(out, name + '-public.pem'), 'utf8')));
  const { release } = await readStagingSet(join(out, 'set'), { catalogPublicKey, reviewPublicKey });
  expect(said.join('\n')).toContain(release.manifestDigest);
  expect(env).toEqual({});
  for (const name of await readdir(out, { recursive: true, withFileTypes: true })) {
    if (name.isFile()) expect((await readFile(join(name.parentPath, name.name))).includes('PRIVATE KEY')).toBe(false);
  }
  expect(said.join('\n')).not.toContain('PRIVATE KEY');
  env = { [KEYS.catalog]: pem(), [KEYS.review]: pem() };
  await expect(run(out)).rejects.toThrow('exists already');
});

it('checks without keys and writes nothing', async () => {
  env = {};
  await run('--check');
  expect(said.join('\n')).toContain('allows a worldwide release');
  await expect(run(out)).rejects.toThrow(KEYS.catalog + ' is not set');
  expect(await readdir(root)).toEqual(['review.json']);
});

it('refuses an incomplete or later review, and names the file', async () => {
  const [first, ...rest] = proposals.flatMap(({ records }) => records);
  await saveReview({ records: rest });
  await expect(run(out)).rejects.toThrow(first.assetId + ': missing_review');
  await saveReview({ sequence: 2 });
  await expect(run(out)).rejects.toThrow('first review');
  await saveReview({ withdrawnAssetIds: [first.assetId] });
  await expect(run(out)).rejects.toThrow('without withdrawals');
});

it('refuses unsuitable keys without repeating them, and a folder in the repository', async () => {
  const one = pem();
  env = { [KEYS.catalog]: one, [KEYS.review]: one };
  await expect(run(out)).rejects.toThrow('two different keys');
  env = { [KEYS.catalog]: 'secret words', [KEYS.review]: one };
  await expect(run(out)).rejects.toThrow(/^STARTER_LIBRARY_CATALOG_SIGNING_KEY is not a private key$/);
  env = { [KEYS.catalog]: pem('rsa'), [KEYS.review]: one };
  await expect(run(out)).rejects.toThrow('not an Ed25519 key');
  env = { [KEYS.catalog]: one, [KEYS.review]: pem() };
  await expect(run(join(ROOT, 'signed-release'))).rejects.toThrow('outside the repository');
});

it('takes only the proposed files', async () => {
  const pack = join(root, 'packs/school-math');
  await expect(readProposals(root, ['school-math'])).rejects.toThrow('is missing');
  await mkdir(join(root, 'packs'));
  await cp(join(ROOT, '__capabilities/starter-library/packs/school-math'), pack, { recursive: true });
  const { items: [{ assets }] } = JSON.parse(await readFile(join(pack, 'pack.json')));
  for (const { path, bytes } of assets) await writeFile(join(pack, path), Buffer.alloc(bytes));
  await expect(readProposals(root, ['school-math'])).rejects.toThrow('is not the proposed file');
});
