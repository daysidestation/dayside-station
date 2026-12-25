#!/usr/bin/env node
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { isRehearsal } from './release-approval.mjs';
import { buildStagingSet, reviewProblems, writeStagingSet } from './staging-set.mjs';

// The key holder's one step: check the proposed files and their review records, sign
// them, and write the staging set. It publishes nothing. The private keys come from the
// environment, so that a secret store can hand them over without a file on the disk.
const PACKS = new URL('../../../__capabilities/starter-library/packs/', import.meta.url);
const CHECKOUT = fileURLToPath(new URL('../../../', import.meta.url));
export const FIRST_RELEASE = ['films', 'television', 'music', 'artwork', 'books', 'sheet-music', 'school-math', 'piano-intro', 'fitness-foundations'];
export const KEYS = { catalog: 'STARTER_LIBRARY_CATALOG_SIGNING_KEY', review: 'STARTER_LIBRARY_REVIEW_SIGNING_KEY' };
const refuse = message => { throw Object.assign(new Error(message), { refusal: true }); };

/** The proposed packs with their files, read from `<folder>/packs/<pack id>/<asset path>`. Stops at the first difference. */
export async function readProposals(folder, names = FIRST_RELEASE) {
  return Promise.all(names.map(async name => {
    const pack = JSON.parse(await readFile(new URL(name + '/pack.json', PACKS)));
    if (pack.releaseStatus !== 'pending-rights') refuse(name + ' is not a pending proposal');
    const files = new Map();
    for (const asset of pack.items.flatMap(item => item.assets)) {
      const body = await readFile(join(folder, 'packs', pack.id, asset.path)).catch(() => refuse(name + '/' + asset.path + ' is missing'));
      if (body.length !== asset.bytes || createHash('sha256').update(body).digest('hex') !== asset.sha256) {
        refuse(name + '/' + asset.path + ' is not the proposed file');
      }
      files.set(asset.path, body);
    }
    return { pack, files };
  }));
}

/** The review records as a person approved them. Only the first review of a library fits a staging set. */
async function readReview(file) {
  const { records, reviewedAt, sequence, withdrawnAssetIds, withdrawnHashes, ...rest } = JSON.parse(await readFile(file));
  if (sequence !== 1 || withdrawnAssetIds?.length !== 0 || withdrawnHashes?.length !== 0 || Object.keys(rest).length) {
    refuse('The review file must be an unsigned first review without withdrawals');
  }
  return { records, reviewedAt };
}

function signingKey(env, name) {
  const pem = env[name];
  delete env[name];
  if (!pem) refuse(name + ' is not set');
  let key;
  try { key = createPrivateKey(pem); } catch { refuse(name + ' is not a private key'); }
  if (key.asymmetricKeyType !== 'ed25519') refuse(name + ' is not an Ed25519 key');
  return { publicKey: createPublicKey(key), sign: bytes => sign(null, bytes, key) };
}

async function newFolder(out) {
  const place = join(await realpath(dirname(resolve(out))).catch(() => refuse('The folder that will hold the result does not exist')), basename(resolve(out)));
  if (!relative(await realpath(CHECKOUT), place).startsWith('..')) refuse('Choose a folder outside the repository');
  await mkdir(place, { mode: 0o700 }).catch(() => refuse(place + ' exists already'));
  return place;
}

export async function main(argv, { env = process.env, say = console.log, read = readProposals } = {}) {
  const { values, positionals: [folder, out] } = parseArgs({ args: argv, allowPositionals: true, options: { review: { type: 'string' }, check: { type: 'boolean', default: false } } });
  if (!folder || !values.review || Boolean(out) === values.check) refuse('Use: sign-release.mjs <files folder> --review <file> (--check | <new folder>)');
  const proposals = await read(folder);
  const review = await readReview(values.review);
  const problems = reviewProblems(proposals, review.records);
  if (problems.length) refuse(problems.map(({ assetId, reason }) => assetId + ': ' + reason).join('\n'));
  const count = proposals.reduce((sum, { files }) => sum + files.size, 0);
  say(`${proposals.length} packs, ${count} files. Every file is the proposed one and its record allows a worldwide release.`);
  if (isRehearsal(review)) say('REHEARSAL: these records are marked, and the release cannot be published.');
  if (values.check) return;

  const catalog = signingKey(env, KEYS.catalog);
  const reviewer = signingKey(env, KEYS.review);
  if (catalog.publicKey.equals(reviewer.publicKey)) refuse('The catalog and the reviews need two different keys');
  const set = await buildStagingSet({
    proposals, ...review, trustRoot: { catalogPublicKey: catalog.publicKey, reviewPublicKey: reviewer.publicKey },
    signCatalog: catalog.sign, signReview: reviewer.sign,
  });
  const place = await newFolder(out);
  await writeStagingSet(join(place, 'set'), set);
  for (const [name, { publicKey }] of Object.entries({ catalog, review: reviewer })) {
    await writeFile(join(place, name + '-public.pem'), publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' });
  }
  say(`Signed. Nothing is published.\n  Release      ${set.release.manifestDigest}\n  Test update  ${set.updateRelease.manifestDigest}\n  Folder       ${place}`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.refusal ? error.message : error);
    process.exitCode = 1;
  });
}
