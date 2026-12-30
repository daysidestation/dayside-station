import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';
import { registryPath } from '#system/config/apiRegistry.mjs';
import { contractTree } from '../contract-tree.mjs';
import { applicableScenarios } from '../operation-evidence.mjs';
import { buildRelease, checkout } from './build.mjs';
import { sha256 } from './bundle.mjs';
import { compareDocs } from './changes.mjs';
import { checkWithheldGuides } from './guides.mjs';
import { expandBaseline, normalize, registeredRows, regressions, verifyBaseline, verifyMounted } from './model.mjs';

const dimensions = ['registration', 'implementation', 'identity', 'IAM', 'documentation', 'publication',
  'validation', 'sandbox', 'discoverability', 'compatibility', 'editorial'];
const sources = ['coverage', 'reconciliation', 'links', 'matrix', 'parity', 'http'];
const nonempty = s => typeof s === 'string' && s.trim().length > 0;
const published = row => row.publication?.visibility === 'published';
const validSha = s => /^[a-f0-9]{40}$/.test(s);
const read = file => JSON.parse(readFileSync(file, 'utf8'));
function requireProof(ok, message) {
  if (!ok) throw new Error(message);
}

function time(s) {
  const ms = Date.parse(s);
  return Number.isFinite(ms) && new Date(ms).toISOString() === String(s).replace(/(:\d\d)Z$/, '$1.000Z') ? ms : NaN;
}

export function editorialQueue(rows) {
  return rows.map(({ id, owner }) => ({ owner, id, topics: ['jargon', 'placeholders', 'examples', 'recovery'] }));
}

export function assess(rows, evidence, exemptions, now) {
  const at = time(now);
  requireProof(rows.length && Number.isFinite(at), 'Empty inventory or invalid UTC time');
  const byId = Object.create(null);
  const blocked = new Set();
  const remaining = new Set(exemptions);
  const debt = new Map();
  const measured = new Set(regressions(rows, []).map(item => JSON.stringify(item)));
  for (const { owner, id, dimension: field } of evidence.baseline ?? []) {
    const item = { owner, id, dimension: field };
    if (!measured.has(JSON.stringify(item))) continue;
    if (!debt.has(item.id)) debt.set(item.id, new Set());
    const dimension = item.dimension === 'stability' ? 'documentation' : item.dimension;
    debt.get(item.id).add(item.owner + ':' + dimension);
  }
  for (const { id, owner, ...row } of rows) {
    requireProof(id && owner && !byId[id], 'Invalid operation ' + id);
    const result = {};
    const proof = evidence.byId?.[id];
    for (const key of dimensions) {
      let status = proof?.[key] ?? 'missing';
      const scoped = exemptions.filter(e => e.id === id && e.owner === owner && e.dimension === key);
      const waiver = scoped[0];
      if (key === 'sandbox' && published(row) && status === 'missing' && scoped.length === 1 &&
          [waiver.rationale, waiver.approver, waiver.followUp].every(nonempty) && Number.isFinite(time(waiver.expires))) {
        status = at < time(waiver.expires) ? 'exempt' : 'expired';
        remaining.delete(waiver);
      } else if (status === 'inapplicable') {
        if (!(key === 'IAM' && row.access !== 'protected') &&
            !(!published(row) && ['sandbox', 'editorial', 'validation'].includes(key))) status = 'failing';
      } else if (!['confirmed', 'missing', 'failing'].includes(status)) status = 'failing';
      result[key] = status;
      const existing = status === 'missing' && !published(row) &&
        (debt.get(id)?.has(owner + ':' + key) || (key === 'implementation' && evidence.residuals?.has(id)));
      if (!existing && ['missing', 'failing', 'expired'].includes(status)) blocked.add(id);
    }
    byId[id] = { owner, dimensions: result, evidence: evidence.links?.[id] ?? [],
      ...(exemptions.some(e => e.id === id) && { exemptions: exemptions.filter(e => e.id === id) }) };
  }
  for (const e of remaining) blocked.add(e.id);
  return { revision: evidence.revision, blockedIds: [...blocked].sort(), byId };
}

// The remediation index already checks the historical scenario registrations,
// all role decisions, selector outcomes and their independently produced inputs.
// Only its specifically identified legacy mounted residuals may stay open.
export function verifyEvidence(rows, proof, revision) {
  requireProof(validSha(revision) && proof?.revision === revision && sources.every(key =>
    proof.sources?.[key]?.revision === revision && proof.sources[key].status === 'passing'), 'Invalid evidence revision or source');
  requireProof(proof.exitCode === 0 && proof.issues?.length === 0, 'Failed operation evidence');
  const pending = new Map(rows.map(row => [row.id, row]));
  const residuals = new Set();
  const links = Object.create(null);
  for (const [owner, group] of Object.entries(proof.owners)) {
    for (const entry of group.operations) {
      const { id } = entry;
      const row = pending.get(id);
      requireProof(row && row.owner === owner && ['operationId', 'operation', 'channel', 'access', 'action', 'variant']
        .every(key => (row[key] ?? '') === (entry[key] ?? '')), 'Mismatched operation ' + id);
      pending.delete(id);
      const tests = new Set();
      for (const item of entry.evidence) {
        const { testId, source, status, expected, actual } = item;
        requireProof(sources.includes(source) && testId.startsWith(id + '/') && !tests.has(testId), 'Invalid evidence ' + id);
        tests.add(testId);
        if (status === 'missing' && item.residual === true && source === 'coverage' &&
            testId.startsWith(id + '/mounted/') && actual === null) residuals.add(id);
        else if (status === 'exempt' && (item.exception || (row.access !== 'protected' && item.rationale))) {
          requireProof(!published(row) || !item.exception, 'Missing published evidence ' + id);
        } else requireProof(status === 'passing' && actual != null && isDeepStrictEqual(expected, actual),
          'Contradictory proof ' + testId);
      }
      const required = ['reference', ...['disabled', 'starter', 'reviewed', 'configured', 'single'].map(a => 'installation/' + a),
        ...applicableScenarios(row).map(name => 'mounted/' + name)];
      if (row.access === 'protected') {
        required.push('requirements', 'selection/' + row.action);
        requireProof(entry.evidence.some(item => item.source === 'parity'), 'Missing IAM decisions ' + id);
      }
      requireProof(required.every(key => tests.has(id + '/' + key)), 'Missing proof ' + id);
      links[id] = [...tests];
    }
  }
  requireProof(!pending.size, 'Missing selector ' + pending.keys().next().value);
  return { links, residuals };
}

const baselinePath = 'scripts/access/docs/baseline.json';
export function trustedSnapshot(base) {
  requireProof(validSha(base), 'Missing trusted comparison revision');
  const { paths, read } = contractTree(base);
  // The original upstream predates both registry and documentation baseline.
  // Measure those actual manifests once. Never bootstrap from the candidate.
  if (!paths.includes(registryPath)) {
    requireProof(!paths.includes(baselinePath) && !paths.includes('__backend/src/0_system/config/apiRegistry.mjs'),
      'Missing trusted registry');
    const rows = normalize(paths.filter(p => p.endsWith('/api.contract.yml')).map(path => {
      const manifest = yaml.load(read(path));
      requireProof(path === manifest.owner + '/api.contract.yml', 'Wrong historical owner');
      return manifest;
    }));
    requireProof(rows.length, 'Empty trusted snapshot');
    return { rows, baseline: regressions(rows, []) };
  }
  return { rows: registeredRows(paths, read), baseline: expandBaseline(JSON.parse(read(baselinePath))) };
}

export function independentReview(env, revision, base, now) {
  if (!env.DOCS_REVIEW_SHA256 && !env.DOCS_REVIEW) return null;
  const bytes = readFileSync(env.DOCS_REVIEW);
  requireProof(sha256(bytes) === env.DOCS_REVIEW_SHA256, 'Untrusted private review');
  const review = JSON.parse(bytes);
  requireProof(review.sourceSha === revision && review.beforeSha === base && Array.isArray(review.approvals),
    'Stale review');
  for (const item of [...review.approvals, ...review.editorial ?? []]) {
    requireProof(nonempty(item.reviewer) && time(item.acknowledgedAt) <= time(now) &&
      (item.expires === undefined || time(item.expires) > time(now)), 'Invalid or expired approval');
  }
  return review;
}

export function statuses(row, { payload, review, residuals, blocked }) {
  const { id, publication } = row;
  const selected = published(row);
  const included = payload?.operations.some(op => op.id === id);
  const examples = payload?.examples.filter(example => example.id === id);
  const validated = examples?.length && (row.channel !== 'http' || !row.http.requestBody ||
    examples.some(example => example.location === 'request'));
  const reviewed = review?.editorial?.some(entry => entry.id === id && entry.owner === row.owner);
  const state = ok => ok ? 'confirmed' : 'missing';
  return {
    registration: 'confirmed', implementation: state(!residuals.has(id)), identity: 'confirmed',
    IAM: row.access === 'protected' ? 'confirmed' : 'inapplicable',
    documentation: state(row.stability && row.documentation && (!selected || included)),
    publication: state(selected ? included : publication?.reason?.trim()),
    validation: selected ? state(validated) : 'inapplicable',
    // Until execution evidence is independently available a label gives no credit.
    sandbox: selected || !row.sandbox ? 'missing' : 'inapplicable',
    discoverability: state(!selected || payload?.search.some(entry => entry.id === id)),
    compatibility: blocked.has(id) ? 'failing' : 'confirmed',
    editorial: selected ? state(reviewed) : 'inapplicable',
  };
}

export async function runCompliance(directory, env = process.env) {
  const candidate = checkout();
  const { revision, rows, paths, read: source } = candidate;
  const base = env.DOCS_BASE_SHA;
  const now = env.DOCS_BUILD_UTC;
  requireProof(revision === env.GITHUB_SHA && validSha(base) && Number.isFinite(time(now)), 'Missing revision or UTC clock');
  const save = (name, data) => writeFileSync(join(directory, name), JSON.stringify(data));
  if (env.GITHUB_EVENT_NAME === 'schedule') save('api-editorial-queue.json', { revision, queue: editorialQueue(rows) });
  const trusted = trustedSnapshot(base);
  const baseline = expandBaseline(read(baselinePath));
  verifyBaseline(rows, trusted.baseline, baseline);
  const capture = read(env.DOCS_CAPTURE);
  verifyMounted(rows, capture, revision);
  const { links, residuals } = verifyEvidence(rows, read(join(directory, 'api-evidence.json')), revision);
  const review = independentReview(env, revision, base, now);
  const selected = rows.filter(published);
  let changes, payload, digest;
  if (selected.length || trusted.rows.some(published)) {
    const strip = list => list.map(({ iam, ...row }) => row).sort((a, b) => a.id.localeCompare(b.id));
    requireProof(review && isDeepStrictEqual(strip(review.before), strip(JSON.parse(JSON.stringify(trusted.rows)))) &&
      isDeepStrictEqual(review.beforeIds.toSorted(), trusted.rows.filter(published).map(r => r.id).sort()),
    'Unverified prior snapshot');
    const { bundle, audit } = await buildRelease(candidate, capture, review, base, now);
    changes = audit.changes;
    digest = bundle.digest;
    payload = Object.fromEntries(['operations', 'search', 'examples'].map(key => [key, JSON.parse(bundle.files[key + '.json'])]));
  } else {
    checkWithheldGuides(paths, source, rows);
    changes = compareDocs(trusted.rows, rows, 'beta', review?.approvals);
  }
  save('api-docs-changes.json', changes);
  const blocked = new Set(changes.privateChanges.filter(change => change.blocked).map(change => change.id));
  const byId = Object.fromEntries(rows.map(row =>
    [row.id, statuses(row, { payload, review, residuals, blocked })]));
  const report = assess(rows, { revision, byId, baseline, links, residuals }, review?.exemptions ?? [], now);
  save('api-docs-coverage.json', { ...report, base, now, digest });
  requireProof(!changes.blocked && !report.blockedIds.length, 'Documentation failures ' + report.blockedIds.slice(0, 10));
  console.log(JSON.stringify({ revision, base, operations: rows.length, debt: baseline.length, selected: selected.length, digest }));
  return digest;
}
