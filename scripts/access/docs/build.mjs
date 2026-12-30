import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { permissionMatrix } from '../permission-matrix.mjs';
import { decisionParity } from '../decision-parity.mjs';
import { registeredRows, verifyMounted } from './model.mjs';
import { registeredGuides } from './guides.mjs';
import { project } from './project.mjs';
import { iamGraph } from './iam.mjs';
import { compileDocs } from './compile.mjs';
import { validateStandards } from './standards.mjs';
import { compareDocs } from './changes.mjs';
import { buildBundle, sha256 } from './bundle.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const read = path => readFileSync(path, 'utf8');
const selected = guides => [...new Set(guides.flatMap(guide => guide.operations))].sort();

export function checkout() {
  const revision = git('rev-parse', 'HEAD');
  const paths = git('ls-files', '-z', '*api.contract.yml', '*/api.docs/*.md',
    '__docs/reference/api/guides/*.md').split('\0').filter(Boolean);
  return { revision, paths, read, rows: registeredRows(paths, read) };
}

export async function compileSelection(rows, guides) {
  const operations = project(rows, selected(guides));
  const manifests = readContractManifests();
  const matrix = permissionMatrix(manifests);
  const parity = await decisionParity(manifests);
  const graph = iamGraph(operations, matrix, parity);
  const payload = compileDocs(operations, graph, guides);
  await validateStandards(payload);
  return { payload, matrix, parity };
}

export async function buildRelease({ revision, paths, read, rows }, capture, review, base, buildUtc, onCompared) {
  verifyMounted(rows, capture, revision);
  if (!review || review.sourceSha !== revision || review.beforeSha !== base || !/^[a-f0-9]{40}$/.test(base)
      || !review.before?.length || ![review.before, review.beforeIds, review.afterIds, review.approvals].every(Array.isArray)) {
    throw new Error('Missing or mismatched review');
  }
  const guides = registeredGuides(paths, read, rows);
  const afterIds = selected(guides);
  if (!afterIds.length || !isDeepStrictEqual(afterIds, review.afterIds.toSorted())) {
    throw new Error('Unreviewed guide selection');
  }
  const { payload, matrix, parity } = await compileSelection(rows, guides);
  const after = JSON.parse(JSON.stringify(rows.map(row => ({ ...row, iam: payload.iam.byOperation[row.id] }))));
  const changes = compareDocs(review.before, after, 'beta', review.approvals,
    { beforeIds: review.beforeIds, afterIds, migrationIds: guides.map(guide => guide.id) });
  // Preserve diagnostics even if the release boundary rejects the change.
  // Isolate the observer from the objects used to authorize the bundle.
  onCompared?.(structuredClone({ payload, changes }));
  const bundle = buildBundle(payload, changes, { format: 1, sourceSha: revision, docsSha: revision,
    buildUtc, softwareTag: null, workerVersion: null });
  const sources = Object.fromEntries(rows.filter(row => afterIds.includes(row.id))
    .map(({ id, owner, surfaceId }) => [id, { source: owner + '/api.contract.yml', surfaceId }]));
  return { bundle, audit: { sourceSha: revision, digest: bundle.digest, sources, matrix, parity, changes, after, afterIds } };
}

export function writeBundle({ files, manifest }, directory) {
  mkdirSync(directory);
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(directory, name), bytes);
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest));
}

function cleanRevision(expected) {
  if (git('rev-parse', 'HEAD') !== expected || git('status', '--porcelain')) {
    throw new Error('Expected a clean matching checkout');
  }
}

// The authenticated review snapshot and its independent digest are provided
// by the gate. Never look for approvals in the candidate checkout by default.
if (import.meta.main) {
  const [flag, out, ...extra] = process.argv.slice(2);
  if (flag !== '--out' || !out || extra.length) throw new Error('Usage: npm run docs:bundle -- --out <new directory>');
  const env = process.env;
  const revision = env.GITHUB_SHA ?? git('rev-parse', 'HEAD');
  cleanRevision(revision);
  if (!env.DOCS_CAPTURE || !env.DOCS_REVIEW || !env.DOCS_BUILD_UTC) throw new Error('Missing capture, review or UTC stamp');
  const review = read(env.DOCS_REVIEW);
  if (sha256(review) !== env.DOCS_REVIEW_SHA256) throw new Error('Untrusted review');
  const { bundle, audit } = await buildRelease(checkout(), JSON.parse(read(env.DOCS_CAPTURE)),
    JSON.parse(review), env.DOCS_BASE_SHA, env.DOCS_BUILD_UTC);
  cleanRevision(revision);
  mkdirSync(out, { mode: 0o700 });
  mkdirSync(join(out, 'private'), { mode: 0o700 });
  writeFileSync(join(out, 'private/audit.json'), JSON.stringify({ ...audit, reviewDigest: env.DOCS_REVIEW_SHA256 }));
  writeBundle(bundle, join(out, 'public'));
  console.log(bundle.digest);
}
