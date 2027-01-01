// Reconcile independently produced reports. A green owner suite never fills a mounted scenario.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { contractTree, declarationsAt } from './contract-tree.mjs';
import { comparisonContexts, comparisonStatus, decisionDimensions, scenarios } from './decision-parity.mjs';
import { permissionMatrix } from './permission-matrix.mjs';
import { auditFlags, verifyHistoricalFlags } from './http-contract-review.mjs';
import { readMountedEvidence } from './mounted-evidence.mjs';

const registration = readMountedEvidence(path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));

export const baseline = '6ba6de0438e41ab9dae10a9ecc06aa0c44ba961f';
const assemblies = ['disabled', 'starter', 'reviewed', 'configured', 'single'];
const artifacts = { coverage: 'api-contract-coverage.json', reconciliation: 'api-reconciliation.json',
  links: 'api-reference-links.json', matrix: 'api-permission-matrix.json',
  parity: 'api-decision-parity.json', http: 'api-http-review.json' };
const idOf = row => row.operationId + (row.variant ? '~' + row.variant : '');
const signature = ({ owner, operationId, variant = '', surfaceId, channel, operation, access, action, selector,
  additionalActions, additionalActionConditions, installed, registeredDispatch }) =>
  JSON.stringify([owner, operationId, variant, surfaceId, channel, operation, access, action, selector,
    additionalActions, additionalActionConditions, installed, registeredDispatch?.conditionalPolicy]);
const flatten = manifests => manifests.flatMap(({ owner, operations }) => operations.map(row => ({ ...row, owner })));
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

// Parameterized tests enumerate fixed values. Never select IDs by prefix or from the current inventory.
function* registrations(tests) {
  for (const test of tests) {
    let ids = [test.id];
    for (const values of test.dimensions ?? []) {
      if (!Array.isArray(values) || !values.length || !values.every(nonempty)) throw Error('Invalid test dimension');
      ids = ids.flatMap(prefix => values.map(value => prefix + '.' + value));
    }
    for (const id of ids) yield { ...test, id };
  }
}

// These two loops assert every matching operation. Pin their scope to the
// original identities. Changes and additions still require new evidence.
function loopTest(row) {
  if (row.owner === '__app_modules/learning/school' && row.access === 'protected'
      && / \/api\/v1\/school\/(lifecycle|self-service|devices|books|book-scans|reading|debrief|gratitude)\//.test(row.operation)) {
    return {
      file: row.owner + '/api.contract.installed.test.mjs',
      fullName: 'lets nobody in without a session or a grant, except the relay, which shows its own token',
      assembly: 'configured school routers', verifySelector: true,
      cases: { denied: [403], 'invalid-context': [401] },
      descriptions: { denied: 'member without grant, HTTP 403 and zero service calls',
        'invalid-context': 'no session, HTTP 401 and zero service calls' },
    };
  }
  if (row.owner === 'tools' && row.channel === 'cli' && row.operation.startsWith('dscli ')) {
    return {
      file: 'tests/isolated/api/access/scopedCli.test.mjs',
      fullName: 'requires operator authentication and a live exact grant for each installed dscli action',
      assembly: 'installed CLI operator authorization',
      cases: { 'operator-authorization': ['unauthenticated', 'allow', 'forbidden', 'Job grant unavailable'] },
      descriptions: { 'operator-authorization': 'expired proof, authorized operator, withdrawn CLI grant and revoked workload credential' },
    };
  }
}

export function applicableScenarios(row, op) {
  const cases = row.access === 'protected' ? ['positive', 'denied', 'invalid-context'] : [row.access];
  if (row.access === 'protected' && row.channel !== 'spa' &&
      (row.channel !== 'http' || Object.keys(row.http.responses).some(code => /^50[234]$/.test(code)))) {
    cases.push('unavailable');
  }
  if (op?.secondary.some(s => s.condition) || Object.keys(row.additionalActionConditions ?? {}).length ||
      row.registeredDispatch?.conditionalPolicy) cases.push('conditional');
  return cases;
}

function targetOf(url) {
  try { return new URL(url, 'https://fixture.invalid').searchParams.get('operation'); }
  catch { return null; }
}

export function evidenceIndex({ revision, reports, manifests, historical, matrix, decisions, flags,
  registry = registration, previous, historicalMatrix = matrix, today = new Date().toISOString().slice(0, 10) }) {
  const issues = [];
  const counts = { passing: 0, missing: 0, stale: 0, skipped: 0, failing: 0, exempt: 0 };
  const issue = (code, id, status = 'failing') => issues.push({ code, id, status });
  const indexed = (name, rows, key = 'id') => {
    const index = new Map();
    for (const row of rows ?? []) {
      if (!row[key] || index.has(row[key])) issue('duplicate-or-empty-' + name, row[key]);
      index.set(row[key], row);
    }
    return index;
  };
  const { coverage, reconciliation, links, matrix: observed, parity, http } = reports;
  const sources = {};
  for (const [name, file] of Object.entries(artifacts)) {
    const report = reports[name];
    const status = !report ? 'missing' : report.revision !== revision || report.dirty ? 'stale'
      : report.complete === false || report.exitCode || report.issues?.some(i => i.severity !== 'warning' || i.code === 'missing-example')
        || report.differences?.length ? 'failing' : 'passing';
    sources[name] = { file, status, revision: report?.revision, assembly: report?.assembly };
    if (status !== 'passing') issue('artifact', file, status);
  }
  for (const name of assemblies) {
    const capture = reconciliation?.assemblies?.[name];
    if (capture?.revision !== revision || capture.status !== 'surveyed') issue('invalid-capture', name, capture ? 'stale' : 'missing');
  }
  const refs = indexed('reference', links?.rows);
  const installed = indexed('installation', reconciliation?.rows);
  const operations = indexed('matrix', observed?.operations);
  const permissions = indexed('permission', observed?.permissions);
  indexed('prior-permission', historicalMatrix.permissions);
  const expectedOps = indexed('expected-operation', matrix.operations);
  const expectedPermissions = indexed('expected-permission', matrix.permissions);
  const results = indexed('decision', parity?.results, 'testId');
  const comparisons = indexed('comparison', parity?.comparisons);
  const dispositions = indexed('disposition', http?.rows);
  const expectedFlags = new Map(flags.map(row => [idOf(row), row.flags]));
  const planned = new Map();
  for (const spec of decisions) {
    if (!planned.has(spec.id)) planned.set(spec.id, []);
    planned.get(spec.id).push(spec);
  }
  const legacy = new Map(flatten(historical).map(row => [signature(row), applicableScenarios(row)]));
  const requiredDecisions = new Set([...(registry.decisionIds ?? []), ...(previous?.decisionIds ?? [])]);
  const currentDecisions = new Set(registry.decisionIds ?? []);
  const cases = new Map();
  for (const test of registrations(registry.tests)) {
    for (const [scenario, expected] of Object.entries(test.cases)) {
      const key = test.id + '/' + scenario;
      if (cases.has(key) || !Array.isArray(expected) || !expected.length ||
          ![test.assembly, test.file, test.fullName].every(nonempty)) issue('invalid-registration', key);
      cases.set(key, { ...test, expected });
    }
  }
  const enrolled = new Set(cases.keys());
  const exceptions = indexed('exception', registry.exceptions, 'testId');
  const takeException = key => {
    const exception = exceptions.get(key);
    if (!exception) return null;
    exceptions.delete(key);
    const { rationale, approver, followUp, reviewDate } = exception;
    if (![rationale, approver, followUp].every(nonempty) || !/^\d{4}-\d{2}-\d{2}$/.test(reviewDate)
        || !Number.isFinite(Date.parse(reviewDate)) || new Date(reviewDate).toISOString().slice(0, 10) !== reviewDate
        || reviewDate <= today) {
      issue('invalid-or-expired-exception', key, 'stale');
      return null;
    }
    return exception;
  };
  const owners = Object.create(null);
  const seen = new Set();
  const verified = new Map();
  for (const [owner, service] of Object.entries(coverage?.services ?? {})) {
    for (const assertion of service.tests?.assertions ?? []) {
      for (const id of assertion.verifiedSelectors ?? []) {
        if (!verified.has(id)) verified.set(id, []);
        verified.get(id).push({ owner, file: assertion.file, assertion: assertion.fullName, status: assertion.status });
      }
    }
  }
  for (const row of flatten(manifests)) {
    const { owner, operationId, variant = '', access, action, channel, operation } = row;
    const id = idOf(row);
    if (!owner || !operationId || seen.has(id)) issue('invalid-operation', id);
    seen.add(id);
    const tests = coverage?.services?.[owner]?.tests;
    if (!owners[owner]) {
      owners[owner] = { files: tests?.files, residuals: 0, operations: [] };
      if (!tests?.passed || tests.failed || tests.pending || !tests.files?.length) issue('owner-suite', owner,
        tests?.pending ? 'skipped' : tests?.failed ? 'failing' : 'missing');
      for (const file of tests?.files ?? []) {
        if (!tests.assertions?.some(a => a.file === file && a.status === 'passed')) issue('missing-suite-file', file, 'missing');
      }
    }
    const evidence = [];
    const entry = { id, operationId, variant, channel, operation, access, action, evidence };
    owners[owner].operations.push(entry);
    const record = (scenario, source, expected, actual, { status, residual, ...detail } = {}) => {
      const testId = id + '/' + scenario;
      status ??= actual == null ? 'missing' : !isDeepStrictEqual(expected, actual) ? 'failing' : 'passing';
      if (['missing', 'stale'].includes(sources[source].status)) status = sources[source].status;
      if (status === 'passing' && sources[source].status === 'failing') status = 'failing';
      if (residual) owners[owner].residuals++;
      counts[status]++;
      evidence.push({ testId, source, expected, actual: actual ?? null, status, residual, ...detail });
      if (!residual && !['passing', 'exempt'].includes(status)) issue('scenario', testId, status);
    };
    if (verified.has(id)) {
      // One proof file may run for two owners; the other run's copy of the owner's
      // own proof is not a second, foreign claim.
      const proof = check => JSON.stringify([check.file, check.assertion]);
      const own = new Set(verified.get(id).filter(check => check.owner === owner).map(proof));
      const checks = verified.get(id).filter(check => check.owner === owner || !own.has(proof(check)));
      record('fixture-selectors', 'coverage', true, checks.every(check => check.owner === owner && check.status === 'passed'),
        { assembly: 'owner fixture', checks });
      verified.delete(id);
    }
    const ref = refs.get(id);
    refs.delete(id);
    const mount = installed.get(id);
    installed.delete(id);
    if (mount?.owner !== owner || !ref?.assemblies?.length) issue('unowned-or-unmounted', id);
    record('reference', 'links', [owner, channel, operation, variant, access, action, id],
      ref && [ref.owner, ref.channel, ref.operation, ref.variant, ref.access, ref.action,
        targetOf(ref.adminUrl)]);
    if (channel === 'http') record('response-variants', 'links', Object.keys(row.http.responses).sort(), ref?.responses);
    if (channel === 'http' && access !== 'refused') {
      record('explorer', 'links', id, targetOf(ref?.explorerUrl));
    }
    for (const assembly of assemblies) {
      const state = mount?.assemblies?.[assembly];
      record('installation/' + assembly, 'reconciliation', ref?.assemblies?.includes(assembly) ? 'mounted' : 'absent',
        state?.installation, { assembly, binding: state?.bound, admin: state?.admin, published: state?.published });
    }
    if (expectedFlags.has(id)) {
      const disposition = dispositions.get(id);
      record('historical-http', 'http', [owner, expectedFlags.get(id)], disposition && [disposition.owner, disposition.flags]);
      dispositions.delete(id);
    }
    const op = expectedOps.get(id);
    if (access === 'protected') {
      record('requirements', 'matrix', op, operations.get(id));
      operations.delete(id);
      for (const key of [action, ...(op?.secondary ?? []).map(s => s.id)]) {
        const p = permissions.get(key);
        const expected = expectedPermissions.get(key);
        if (!expected || !p || !isDeepStrictEqual(expected, p) || !p.callerKinds?.length ||
            Object.entries(p.selected).some(([role, selected]) => !selected && !nonempty(p.excluded[role]))) {
          issue('permission-constraints', id + '/' + key);
        }
        record('selection/' + key, 'matrix', expected?.selected, p?.selected, {
          exclusions: p?.excluded, target: p && [p.scope, p.resourceType, p.relationship], callers: p?.callerKinds, proof: p?.proof,
        });
      }
    } else if (!nonempty(row.reason)) issue('missing-access-rationale', id);
    else record('selection', 'links', access, ref?.access, { status: 'exempt', rationale: row.reason });
    const historicalCases = legacy.get(signature(row));
    for (const spec of planned.get(id) ?? []) {
      const testId = id + '/' + spec.name;
      if (!currentDecisions.has(testId)) issue('unregistered-decision', testId);
      requiredDecisions.delete(testId);
      const result = results.get(testId);
      const primary = result?.checks?.find(check => check.source === 'primary' && check.id === action);
      const enforced = !spec.noContext && !spec.noTarget &&
        ['allow', 'deny', 'challenge', 'unavailable'].includes(primary?.enforcement?.effect);
      if (result && Object.keys(spec).some(key => !isDeepStrictEqual(spec[key], result[key]))) issue('decision-context', testId);
      else if (!enforced && result && !spec.noContext && !spec.noTarget) issue('missing-primary-enforcement', testId, 'missing');
      results.delete(testId);
      record('decision/' + spec.name, 'parity', [spec.expected, spec.expected], result && [result.actual, result.explanation],
        { assertion: testId, enforcement: enforced ? primary.enforcement.effect : null,
          role: primary?.selectedRole, caller: spec.kind ?? 'account', target: primary?.resource });
    }
    planned.delete(id);
    for (const prior of requiredDecisions) {
      if (!prior.startsWith(id + '/')) continue;
      requiredDecisions.delete(prior);
      const key = 'decision/' + prior.slice(id.length + 1);
      const exception = currentDecisions.has(prior) && takeException(id + '/' + key);
      record(key, 'parity', 'registered decision', null, exception ? { status: 'exempt', exception } : {});
    }
    // Agreement on primary policy is independent of pinned joint answers and mounted behavior.
    const permission = expectedPermissions.get(action);
    if (permission && access === 'protected') {
      const account = permission.callerKinds.includes('account');
      const personal = permission.scope === 'person' || permission.relationship;
      const required = decisionDimensions(permission);
      if (!account) entry.roleRationale = 'The permission accepts no accounts. Check its declared caller kinds.';
      if (!personal) entry.ownershipRationale = 'The permission has no person scope or ownership relationship.';
      if (permission.scope === 'system' && account) entry.roleRationale =
        'System policy ignores household roles. These accounts have no installation authority.';
      const comparison = comparisons.get(id);
      comparisons.delete(id);
      const observed = comparison?.observations ?? [];
      const contexts = [...comparisonContexts(permission)];
      const matched = new Set();
      const checks = contexts.map(context => {
        const index = observed.findIndex(row => isDeepStrictEqual(row.context, context));
        if (index < 0) return { context, status: 'missing' };
        matched.add(index);
        const row = observed[index];
        const status = comparison.primary === action && row.status === 'agreement'
          && comparisonStatus(row) === 'agreement' ? 'agreement' : 'failing';
        return { context, status, index };
      });
      if (matched.size !== observed.length) issue('unexpected-comparison-context', id);
      for (const [dimension, values] of Object.entries(required)) {
        for (const value of values) {
          const key = 'decision-' + dimension + '/' + value;
          const rows = checks.filter(check => check.context[dimension] === value);
          const status = rows.some(row => row.status === 'failing') ? 'failing'
            : !rows.length || rows.some(row => row.status === 'missing') ? 'missing' : 'passing';
          const exception = status === 'missing' && takeException(id + '/' + key);
          record(key, 'parity', 'agreement', status === 'passing' ? 'agreement' : status === 'missing' ? null : 'invalid',
            { status: exception ? 'exempt' : status, exception: exception || undefined,
              assembly: 'synthetic primary policy', observations: rows.map(row => row.index ?? null) });
        }
      }
    }
    const applicable = applicableScenarios(row, op);
    if (access !== 'protected') entry.accessRationale = row.reason;
    else if (channel === 'spa') entry.unavailableRationale = 'The page declares an entry guard. Test service outages at its backing operation.';
    else if (channel === 'http' && !Object.keys(row.http.responses).some(code => /^50[234]$/.test(code))) {
      entry.unavailableRationale = 'No 502, 503 or 504 response declared. Review possible outages separately from published responses.';
    }
    const loop = legacy.has(signature(row)) ? loopTest(row) : null;
    if (loop?.cases['operator-authorization']) applicable.push('operator-authorization');
    for (const scenario of applicable) {
      const key = id + '/' + scenario;
      const test = cases.get(key) ?? (loop?.cases[scenario] ? { ...loop, expected: loop.cases[scenario] } : null);
      cases.delete(key);
      const exception = !test && takeException(key);
      if (exception) {
        record('mounted/' + scenario, 'coverage', scenario, null, { status: 'exempt', exception });
        continue;
      }
      const matches = test && tests?.assertions?.filter(a => a.file === test.file && a.fullName === test.fullName
        && (!test.verifySelector || a.verifiedSelectors?.includes(id)));
      const actual = matches?.[0]?.outcomes?.[key];
      const status = !matches?.length ? 'missing' : matches.length !== 1 ? 'failing'
        : matches[0].status === 'passed' ? undefined
        : ['pending', 'skipped', 'todo'].includes(matches[0].status) ? 'skipped' : 'failing';
      const name = scenario === 'operator-authorization' ? scenario : 'mounted/' + scenario;
      record(name, 'coverage', test?.expected ?? scenario, actual,
        { status, residual: !test && Boolean(historicalCases?.includes(scenario)), assembly: test?.assembly,
          file: test?.file, assertion: test?.fullName, description: test?.descriptions?.[scenario] });
    }
  }
  for (const testId of requiredDecisions) if (currentDecisions.has(testId)) issue('orphan-decision', testId);
  for (const test of registrations(previous?.tests ?? [])) {
    if (!seen.has(test.id)) continue;
    for (const scenario of Object.keys(test.cases)) {
      const key = test.id + '/' + scenario;
      if (!enrolled.has(key)) issue('removed-test', key, 'missing');
    }
  }
  for (const owner of Object.values(owners)) {
    if (owner.residuals) owner.next = 'Add missing decision fixtures and register exact mounted observations in mounted-evidence.json';
  }
  if (!seen.size) issue('empty-inventory');
  for (const index of [refs, installed, operations, dispositions, results, comparisons, planned, cases, exceptions, verified]) {
    for (const key of index.keys()) issue('orphan-evidence', key);
  }
  return { revision, baseline, sources, counts, owners, issues, exitCode: Number(issues.length > 0),
    complete: !issues.length && !counts.missing };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) throw Error('Expected a directory of API reports');
  const reports = {};
  for (const [name, file] of Object.entries(artifacts)) {
    try { reports[name] = JSON.parse(readFileSync(join(dir, file), 'utf8')); }
    catch { /* A failed producer leaves missing evidence. Continue indexing the other reports. */ }
  }
  const declarations = ref => {
    const { paths, read } = contractTree(ref);
    return declarationsAt(paths, read);
  };
  const manifests = readContractManifests();
  const matrix = JSON.parse(JSON.stringify(permissionMatrix(manifests)));
  const flags = auditFlags(declarations('ea7b0546fe'));
  const ref = process.env.API_CONTRACT_BASELINE_REF;
  let previous;
  if (ref && !/^0+$/.test(ref)) {
    if (!/^[a-f0-9]{40}$/.test(ref)) throw Error('Invalid baseline revision');
    previous = readMountedEvidence(contractTree(ref).read, { optional: true });
  }
  const historical = declarations(baseline);
  const historicalMatrix = permissionMatrix(historical);
  if (historicalMatrix.issues.length) throw Error('Incomplete historical permission matrix');
  const report = evidenceIndex({ previous, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    reports, manifests, historical, historicalMatrix, matrix, decisions: scenarios(matrix), flags });
  report.issues.push(...verifyHistoricalFlags(reports.http?.rows ?? [], flags));
  if (report.issues.length) Object.assign(report, { complete: false, exitCode: 1 });
  writeFileSync(join(dir, 'api-evidence.json'), JSON.stringify(report) + '\n');
  console.log(JSON.stringify({ counts: report.counts, issues: report.issues.length, first: report.issues.slice(0, 5) }));
  process.exitCode = report.exitCode;
}
