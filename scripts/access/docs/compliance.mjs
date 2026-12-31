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
import { checkWithheldGuides, GuideReferenceErrors } from './guides.mjs';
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
      } else if (['exempt', 'expired'].includes(status) &&
          evidence.exceptions?.[id]?.some(item => item.dimension === key)) {
        if (published(row)) blocked.add(id);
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
      ...(evidence.exceptions?.[id] && { historicalExceptions: evidence.exceptions[id] }),
      ...(exemptions.some(e => e.id === id) && { exemptions: exemptions.filter(e => e.id === id) }) };
  }
  for (const e of remaining) blocked.add(e.id);
  return { revision: evidence.revision, blockedIds: [...blocked].sort(), byId };
}

// The remediation index already checks the historical scenario registrations,
// all role decisions, selector outcomes and their independently produced inputs.
// Only its specifically identified legacy mounted residuals may stay open.
const dimensionOf = { coverage: 'implementation', reconciliation: 'identity', matrix: 'IAM', parity: 'IAM',
  links: 'discoverability', http: 'validation' };
const rank = { exempt: 1, missing: 2, expired: 3, failing: 4 };

export function measureEvidence(rows, proof, revision, now) {
  const issues = [];
  const byId = Object.create(null);
  const links = Object.create(null);
  const exceptions = Object.create(null);
  const residuals = new Set();
  const current = validSha(revision) && proof?.revision === revision;
  if (!current) issues.push('Invalid evidence revision');
  if (proof?.exitCode !== 0 || proof.issues?.length !== 0) issues.push('Failed operation evidence');
  // Some producer failures concern the context rather than the decision
  // value itself. A matching answer cannot establish the wrong context.
  const failures = Map.groupBy(current ? proof.issues ?? [] : [], issue =>
    issue.code === 'owner-suite' ? issue.id : issue.id?.split('/')[0]);
  const entries = new Map();
  for (const [owner, group] of Object.entries(current ? proof.owners ?? {} : {})) {
    for (const entry of group.operations ?? []) {
      if (entries.has(entry.id)) issues.push('Duplicate operation ' + entry.id);
      entries.set(entry.id, { owner, entry });
    }
  }
  for (const row of rows) {
    const { id } = row;
    const observations = {};
    const mounted = [];
    const tests = new Set();
    byId[id] = { observations, mounted };
    const record = (dimension, status, error) => {
      if (!observations[dimension] || rank[status] > rank[observations[dimension]]) observations[dimension] = status;
      if (error) issues.push(error);
    };
    for (const source of sources) {
      const input = proof?.sources?.[source];
      if (!current || input?.revision !== revision || input.status !== 'passing') {
        record(dimensionOf[source], input?.status === 'failing' ? 'failing' : 'missing', 'Invalid evidence revision or source ' + source);
      }
    }
    for (const issue of [...failures.get(id) ?? [], ...failures.get(row.owner) ?? []]) {
      const state = ['missing', 'stale', 'skipped'].includes(issue.status) ? 'missing' : 'failing';
      if (['permission-constraints', 'missing-access-rationale', 'unregistered-decision', 'decision-context',
        'missing-primary-enforcement', 'unexpected-comparison-context'].includes(issue.code)) record('IAM', state);
      if (['owner-suite', 'removed-test', 'invalid-registration'].includes(issue.code)) record('implementation', state);
      if (['invalid-operation', 'unowned-or-unmounted'].includes(issue.code)) record('identity', state);
    }
    const { owner, entry } = entries.get(id) ?? {};
    entries.delete(id);
    if (!entry || owner !== row.owner || !['operationId', 'operation', 'channel', 'access', 'action', 'variant']
      .every(key => (row[key] ?? '') === (entry[key] ?? ''))) {
      record('identity', entry ? 'failing' : 'missing', (entry ? 'Mismatched operation ' : 'Missing selector ') + id);
      for (const key of ['implementation', 'IAM', 'discoverability']) record(key, 'missing');
      continue;
    }
    for (const item of entry.evidence ?? []) {
      const { testId, source, status, expected, actual, exception } = item;
      const dimension = dimensionOf[source];
      if (!sources.includes(source) || !testId?.startsWith(id + '/') || tests.has(testId)) {
        record('identity', 'failing', 'Invalid evidence ' + id);
        continue;
      }
      tests.add(testId);
      if (status === 'missing' && item.residual === true && source === 'coverage' &&
          testId.startsWith(id + '/mounted/') && actual === null) {
        residuals.add(id);
        record(dimension, 'missing');
      } else if (status === 'exempt' && exception && ['coverage', 'parity'].includes(source)) {
        const scope = source === 'coverage' ? testId.replace('/mounted/', '/') : testId;
        const expiry = time(exception.reviewDate + 'T00:00:00Z');
        const valid = scope === exception.testId && [exception.rationale, exception.approver, exception.followUp].every(nonempty)
          && Number.isFinite(expiry) && Number.isFinite(time(now));
        const result = !valid ? 'failing' : time(now) >= expiry ? 'expired' : 'exempt';
        (exceptions[id] ??= []).push({ dimension, testId, ...exception });
        record(dimension, result, (published(row) || result !== 'exempt') && 'Missing published or expired proof ' + testId);
      } else if (status === 'exempt' && row.access !== 'protected' && testId === id + '/selection' && item.rationale) {
        // The owner documents why no permission applies.
      } else if (status !== 'passing' || actual == null || !isDeepStrictEqual(expected, actual)) {
        record(dimension, ['missing', 'stale', 'skipped'].includes(status) ? 'missing' : 'failing', 'Contradictory proof ' + testId);
      } else if (source === 'coverage' && testId.startsWith(id + '/mounted/')) mounted.push(item);
    }
    const requireTest = (dimension, name) => {
      if (!tests.has(id + '/' + name)) record(dimension, 'missing', 'Missing proof ' + id + '/' + name);
    };
    requireTest('discoverability', 'reference');
    for (const assembly of ['disabled', 'starter', 'reviewed', 'configured', 'single']) requireTest('identity', 'installation/' + assembly);
    for (const scenario of applicableScenarios(row)) requireTest('implementation', 'mounted/' + scenario);
    if (row.access === 'protected') {
      requireTest('IAM', 'requirements');
      requireTest('IAM', 'selection/' + row.action);
      if (!entry.evidence?.some(item => item.source === 'parity')) record('IAM', 'missing', 'Missing IAM decisions ' + id);
    }
    links[id] = [...tests];
  }
  if (entries.size) issues.push('Unknown operation ' + entries.keys().next().value);
  return { byId, links, exceptions, residuals, issues: [...new Set(issues)] };
}

export function verifyEvidence(rows, proof, revision, now = new Date().toISOString()) {
  const result = measureEvidence(rows, proof, revision, now);
  requireProof(!result.issues.length, result.issues[0]);
  return result;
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
    if (nonempty(item.reviewer) && time(item.acknowledgedAt) <= time(now) &&
        (item.expires === undefined || time(item.expires) > time(now))) continue;
    const error = new Error('Invalid or expired approval');
    if (review.editorial?.includes(item)) error.editorial = { owner: item.owner, id: item.id };
    throw error;
  }
  return review;
}

function checkedExamples(row, operation, examples, mounted) {
  if (!operation) return false;
  const scenario = row.access === 'protected' ? 'positive' : row.access;
  const outcome = mounted.find(test => test.testId === row.id + '/mounted/' + scenario &&
    test.source === 'coverage' && test.status === 'passing' && [test.assembly, test.file, test.assertion].every(nonempty) &&
    Array.isArray(test.actual) && test.actual.length && isDeepStrictEqual(test.expected, test.actual));
  if (!outcome) return false;
  if (row.channel !== 'http') return examples.length > 0;
  const { requestBody, responses, optionalPath } = operation.http;
  const head = row.operation.startsWith('HEAD ');
  if (!head && requestBody && !examples.some(example => example.location === 'request')) return false;
  function checkedResponses(items, prefix = '') {
    const expected = Object.entries(items).filter(([code]) => (row.access === 'refused' ? /^4\d\d$/ : /^2\d\d$/).test(code));
    return expected.length && expected.every(([code, response]) => outcome.actual.includes(Number(code)) &&
      (head || Object.keys(response.content ?? {}).every(type =>
        examples.some(example => example.location === prefix + code && example.mediaType === type))));
  }
  return checkedResponses(responses) && (!optionalPath || checkedResponses(optionalPath.responses, optionalPath.operationId + ':'));
}

export function statuses(row, { payload, review, blocked, observations, mounted = [] }) {
  const { id, publication } = row;
  const selected = published(row);
  const included = payload?.operations.find(op => op.id === id);
  const validated = checkedExamples(row, included, payload?.examples.filter(example => example.id === id), mounted);
  const reviewed = review?.editorial?.some(entry => entry.id === id && entry.owner === row.owner);
  const state = ok => ok ? 'confirmed' : 'missing';
  return {
    registration: 'confirmed', implementation: 'confirmed', identity: 'confirmed',
    IAM: row.access === 'protected' ? 'confirmed' : 'inapplicable',
    documentation: state(row.stability && row.documentation && (!selected || included)),
    publication: state(selected ? included : publication?.reason?.trim()),
    validation: selected ? state(validated) : 'inapplicable',
    // Until execution evidence is independently available a label gives no credit.
    sandbox: selected || !row.sandbox ? 'missing' : 'inapplicable',
    discoverability: state(!selected || payload?.search.some(entry => entry.id === id)),
    compatibility: !blocked ? 'missing' : blocked.has(id) ? 'failing' : 'confirmed',
    editorial: selected ? state(reviewed) : 'inapplicable',
    ...observations,
  };
}

// Keep independent checks independent. A draft guide failure must not hide
// an otherwise measurable comparison or invalidate unrelated operation IDs.
export async function assessBuild(candidate, trusted, capture, review, base, now, measured) {
  const { revision, rows, paths, read: source } = candidate;
  const issues = [...measured.issues];
  const release = rows.some(published) || trusted.rows.some(published);
  let changes, payload, digest;
  let referencesChecked = false;
  const failures = new Map();
  function affected(ids, dimensions) {
    for (const id of ids ?? []) {
      if (!failures.has(id)) failures.set(id, {});
      for (const key of dimensions) failures.get(id)[key] = 'failing';
    }
  }
  let mounted = false;
  try {
    verifyMounted(rows, capture, revision);
    mounted = true;
  } catch (error) {
    issues.push(error.message);
    if (capture?.revision === revision) affected(capture.differences?.map(item => item.id), ['identity']);
  }
  const compared = result => {
    referencesChecked = true;
    changes = result.changes;
    payload = result.payload;
  };
  if (release) {
    try {
      const strip = list => list.map(({ iam, ...row }) => row).sort((a, b) => a.id.localeCompare(b.id));
      requireProof(review && isDeepStrictEqual(strip(review.before), strip(JSON.parse(JSON.stringify(trusted.rows)))) &&
        isDeepStrictEqual(review.beforeIds.toSorted(), trusted.rows.filter(published).map(r => r.id).sort()),
      'Unverified prior snapshot');
      if (mounted) {
        const { bundle } = await buildRelease(candidate, capture, review, base, now, compared);
        digest = bundle.digest;
      }
    } catch (error) {
      issues.push(error.message);
      affected(error.operationIds, ['documentation', 'discoverability']);
    }
  } else {
    try {
      checkWithheldGuides(paths, source, rows);
      referencesChecked = true;
    } catch (error) {
      referencesChecked = error instanceof GuideReferenceErrors;
      for (const failure of referencesChecked ? error.errors : [error]) {
        issues.push(failure.message);
        affected(failure.operationIds, ['documentation', 'discoverability']);
      }
    }
    try { changes = compareDocs(trusted.rows, rows, 'beta', review?.approvals); }
    catch (error) { issues.push(error.message); }
  }
  const blocked = changes && new Set(changes.privateChanges.filter(change => change.blocked).map(change => change.id));
  const byId = Object.fromEntries(rows.map(row => {
    const checks = statuses(row, { payload, review, blocked, ...measured.byId[row.id] });
    if (!mounted && checks.identity === 'confirmed') checks.identity = 'missing';
    if (!referencesChecked && (row.documentation?.guide || row.documentation?.related?.length)) {
      for (const key of ['documentation', 'discoverability']) {
        if (checks[key] === 'confirmed') checks[key] = 'missing';
      }
    }
    return [row.id, { ...checks, ...failures.get(row.id) }];
  }));
  const result = assess(rows, { revision, ...measured, byId }, review?.exemptions ?? [], now);
  return { changes, digest, report: { ...result, base, now, digest, issues } };
}

export async function runCompliance(directory, env = process.env) {
  const candidate = checkout();
  const { revision, rows } = candidate;
  const base = env.DOCS_BASE_SHA;
  const now = env.DOCS_BUILD_UTC;
  requireProof(revision === env.GITHUB_SHA && validSha(base) && Number.isFinite(time(now)), 'Missing revision or UTC clock');
  const save = (name, data) => writeFileSync(join(directory, name), JSON.stringify(data));
  if (env.GITHUB_EVENT_NAME === 'schedule') save('api-editorial-queue.json', { revision, queue: editorialQueue(rows) });
  const trusted = trustedSnapshot(base);
  const baseline = expandBaseline(read(baselinePath));
  verifyBaseline(rows, trusted.baseline, baseline);
  let proof, capture, review;
  try { proof = read(join(directory, 'api-evidence.json')); }
  catch { /* Missing or unreadable evidence must still produce an operation report. */ }
  const measured = measureEvidence(rows, proof, revision, now);
  measured.baseline = baseline;
  try { capture = read(env.DOCS_CAPTURE); }
  catch (error) { measured.issues.push(error.message); }
  try { review = independentReview(env, revision, base, now); }
  catch (error) {
    measured.issues.push(error.message);
    const { owner, id } = error.editorial ?? {};
    if (rows.some(row => row.owner === owner && row.id === id)) measured.byId[id].observations.editorial = 'failing';
  }
  const { changes, digest, report } = await assessBuild(candidate, trusted, capture, review, base, now, measured);
  if (changes) save('api-docs-changes.json', changes);
  save('api-docs-coverage.json', report);
  requireProof(!report.issues.length, report.issues[0]);
  requireProof(!changes.blocked && !report.blockedIds.length, 'Documentation failures ' + report.blockedIds.slice(0, 10));
  console.log(JSON.stringify({ revision, base, operations: rows.length, debt: baseline.length, selected: rows.filter(published).length, digest }));
  return digest;
}
