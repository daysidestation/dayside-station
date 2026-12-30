// A review packet, never authority to sign off a deployment.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { surveyKey } from '../../shared/contracts/accessSurvey.mjs';
import { applicableScenarios } from './operation-evidence.mjs';

const samples = ['iam.policy.inspect', 'iam.access.section', 'socket.subscribe.instruct.media',
  'cli.concierge.satellites', 'job.ambient-tv', 'nfc.admin~map', 'nfc.taps', 'supervision.bootstrap.get', 'platform.test.refused'];
const assemblies = ['disabled', 'starter', 'reviewed', 'configured', 'single'];
const expectedFilters = [
  ['http', 'personal', 'person'], ['http', '', 'person'], ['http', '', 'household'], ['http', '', 'system'],
  ['', '', 'person'], ['', '', 'household'], ['', '', 'system'], ['', '', 'none'],
];
const validDate = date => typeof date === 'string' && Number.isFinite(Date.parse(date)) && date.endsWith('Z');

export function releaseReview({ revision, dirty, manifests, index, links, reconciliation, walk }) {
  const issues = [];
  const check = (testId, expected, actual) => {
    if (!equal(expected, actual)) issues.push({ testId, expected, actual: actual ?? null });
  };
  check('clean-checkout', false, dirty);
  for (const [name, source] of Object.entries({ index, links, reconciliation, walk })) {
    check(name + '/revision', revision, source?.revision);
    if (source?.dirty) check(name + '/dirty', false, source.dirty);
    if (name !== 'walk') check(name + '/complete', true, source?.complete);
  }
  for (const key of ['coverage', 'reconciliation', 'links', 'matrix', 'parity', 'http']) {
    const source = index?.sources?.[key];
    check(key + '/source', [revision, 'passing'], [source?.revision, source?.status]);
  }
  for (const name of assemblies) {
    const capture = reconciliation?.assemblies?.[name];
    check(name + '/survey', [revision, 'surveyed', true], [capture?.revision, capture?.status, validDate(capture?.capturedAt)]);
  }
  check('index/issues', 0, index?.issues?.length);
  check('links/issues', 0, links?.issues?.length);
  check('reconciliation/differences', 0, reconciliation?.differences?.length);
  const navigation = { adminNavigation: true, restrictedDenied: true, partial: false, invalid: 0,
    assembly: 'serve.mjs', dirty: false, reads: { admin: 200, resident: 403, anonymous: 401 } };
  for (const [key, expected] of Object.entries(navigation)) check('walk/' + key, expected, walk?.[key]);
  check('walk/build', true, /^[a-f0-9]{64}$/.test(walk?.build));
  check('walk/time', true, validDate(walk?.capturedAt));
  check('walk/policy-unchanged', true, walk?.policyRevision != null && walk.policyRevision === walk.afterRevision);
  const catalog = walk?.catalog ?? [];
  check('walk/total', catalog.length, walk?.total);
  check('walk/survey', { undeclared: 0, withoutRule: 0,
    routes: new Set(catalog.filter(r => r.unchecked && r.channel === 'http').map(r => r.operation)).size }, walk?.survey);
  check('walk/surveyReads', navigation.reads, walk?.surveyReads);
  const hasRows = Array.isArray(walk?.discrepancies);
  const hasCount = Number.isSafeInteger(walk?.discrepancyCount) && walk.discrepancyCount >= 0;
  const discrepancies = hasRows ? walk.discrepancies : [];
  const identities = discrepancies.map(surveyKey);
  check('walk/selector-total', true, hasCount && hasRows && walk.discrepancyCount === discrepancies.length);
  check('walk/selector-unique', identities.length, new Set(identities).size);
  check('walk/selector-navigation', identities.sort(), walk?.rendered?.slice().sort());
  check('walk/selector-open', 0, discrepancies.length);
  check('walk/selector-owners', 0, discrepancies.filter(row => !row.owner).length);
  const surveyDetails = { discrepancies, discrepancyCount: walk?.discrepancyCount,
    next: 'Verify unbound terminals after activation, resolve ambiguous registrations and obtain owner review' };
  for (const reason of ['undeclared', 'withoutRule']) {
    const groups = new Map();
    for (const selector of discrepancies) {
      if (!selector.causes?.includes(reason)) continue;
      const key = selector.operation ?? selector.unresolvedRoute;
      const [method, path] = selector.operation?.split(' ') ?? [null, null];
      if (!groups.has(key)) groups.set(key, { method, path, selectors: [] });
      groups.get(key).selectors.push(selector);
    }
    const routes = [...groups.values()];
    const total = walk?.survey?.[reason];
    const reported = routes.length;
    check('walk/' + reason + '/complete', total, reported);
    surveyDetails[reason] = { total, reported, unknown: Number.isInteger(total) ? Math.max(0, total - reported) : null,
      next: 'Identify every omitted route, verify each selector binding and obtain owner review before release',
      prefixes: [...new Set(routes.map(row => row.path).filter(Boolean))],
      disposition: total === 0 && reported === 0 ? 'clear' : 'open', routes };
  }
  const filters = expectedFilters.map(([channel, domain, scope]) => {
    const expected = catalog.filter(r => (!channel || channel === r.channel) && (!domain || domain === r.group)
      && scope === r.scope).map(r => r.id).sort();
    const ids = walk?.observations?.find(r => r.channel === channel && r.domain === domain && r.scope === scope)?.ids ?? [];
    const testId = ['filter', channel || 'all', domain || 'all', scope].join('/');
    check(testId + '/populated', true, expected.length > 0);
    check(testId, expected, [...ids].sort());
    return { testId, expected: expected.length, actual: ids.length };
  });
  check('walk/filters', filters.length, walk?.observations?.length);
  function keyed(name, rows = []) {
    const map = new Map();
    for (const row of rows) {
      if (!row.id || map.has(row.id)) check(name + '/duplicate', 'unique id', row.id);
      map.set(row.id, row);
    }
    return map;
  }
  const sources = {
    reference: keyed('reference', links?.rows), installed: keyed('installed', reconciliation?.rows),
    admin: keyed('admin', catalog),
    tests: keyed('tests', Object.entries(index?.owners ?? {}).flatMap(([owner, group]) =>
      group.operations.map(op => ({ ...op, owner })))),
  };
  const owners = {};
  const traces = {};
  const exceptions = [];
  const seen = new Set();
  let open = 0;
  for (const { owner, operations } of manifests) {
    const group = owners[owner] = { individual: null, decision: 'pending', open: 0, operations: [],
      next: 'Review exact variant gaps in api-evidence.json, retest and record a named decision' };
    if (!operations?.length) check(owner + '/operations', 'nonempty', 0);
    for (const op of operations ?? []) {
      const id = op.operationId + (op.variant ? '~' + op.variant : '');
      const start = issues.length;
      if (seen.has(id)) check('manifest/duplicate', 'unique id', id);
      seen.add(id);
      const { reference, installed, admin, tests } = Object.fromEntries(Object.entries(sources).map(([name, rows]) => {
        const row = rows.get(id);
        rows.delete(id);
        const fields = r => [r.owner, r.channel, r.operation, r.variant || '', r.access, r.action ?? null];
        check(id + '/' + name, fields({ ...op, owner }), row && fields(row));
        return [name, row];
      }));
      check(id + '/scope', reference?.scope ?? 'none', admin?.scope);
      const evidence = tests?.evidence ?? [];
      const byTest = new Map(evidence.map(test => [test.testId, test]));
      const requirements = byTest.get(id + '/requirements')?.expected;
      const scenarios = applicableScenarios(op, Array.isArray(requirements?.secondary) ? requirements : undefined);
      const required = ['reference', ...assemblies.map(a => 'installation/' + a),
        ...(op.access === 'protected' ? ['requirements', 'selection/' + op.action] : ['selection']),
        ...scenarios.map(name => 'mounted/' + name)];
      check(id + '/unique-tests', evidence.length, byTest.size);
      const gaps = required.map(key => id + '/' + key).filter(key => !byTest.has(key));
      for (const test of evidence) {
        if (test.exception) exceptions.push({ id, ...test.exception });
        if (!test.testId.startsWith(id + '/') || !(test.status === 'passing' && test.actual != null && equal(test.expected, test.actual)
            || test.status === 'exempt' && (test.rationale || test.exception))) gaps.push(test.testId);
      }
      for (const name of assemblies) {
        const state = installed?.assemblies?.[name];
        const observed = byTest.get(id + '/installation/' + name);
        const testId = id + '/installation/' + name;
        // A single-household router has no independent Admin server. Reconciliation
        // records this explicitly, even for absent operations.
        const complete = typeof state?.bound === 'boolean' && Array.isArray(state.published)
          && (name === 'single' ? state.admin === 'not-applicable' : [op.access, 'unchecked'].includes(state.admin));
        check(testId + '/complete', true, complete);
        check(testId, [reference?.assemblies?.includes(name) ? 'mounted' : 'absent',
          state?.installation, state?.bound, state?.admin, state?.published],
          [state?.installation, observed?.actual, observed?.binding, observed?.admin, observed?.published]);
      }
      const differences = issues.slice(start).map(i => i.testId);
      const disposition = gaps.length || differences.length ? 'open' : 'awaiting owner';
      if (disposition === 'open') { open++; group.open++; }
      const row = { id, disposition, gaps, differences, access: op.access, channel: op.channel,
        action: op.action, scope: admin?.scope, unchecked: admin?.unchecked, installed: reference?.assemblies,
        adminUrl: reference?.adminUrl, explorerUrl: reference?.explorerUrl, alias: reference?.optionalId };
      group.operations.push(row);
      if (samples.includes(id)) traces[id] = { owner, ...row, assemblies: installed?.assemblies,
        selector: reference?.selector, conditions: reference?.additionalActionConditions,
        dispatch: reference?.dispatch, rationale: reference?.reason, evidence };
    }
  }
  for (const [name, rows] of Object.entries(sources)) check(name + '/orphans', [], [...rows.keys()]);
  for (const id of samples) check(id + '/trace', true, !!traces[id]);
  for (const [scenario, expected] of Object.entries({ positive: [200], denied: [403], conditional: [403, 200] })) {
    const testId = 'nfc.taps/mounted/' + scenario;
    const test = traces['nfc.taps']?.evidence.find(t => t.testId === testId);
    check(testId, ['passing', expected], [test?.status, test?.actual]);
  }
  check('operations/populated', true, seen.size > 0);
  check('operations/open', 0, open);
  return { revision, generatedAt: new Date().toISOString(), decision: 'blocked', reviewer: null, reviewedAt: null,
    deployment: { name: null, revision: null, enabledServices: null, aliases: null, capturedAt: null },
    outstanding: ['Authorized read-only deployment walk and service inventory', 'Deployment survey and log review',
      'Verify unchanged production grants and personal records', 'Retest differences and obtain named owner and reviewer decisions'],
    synthetic: { walkAssembly: 'serve.mjs pre-promotion household (separate from installed union)', surveyDetails,
      assemblies: reconciliation?.assemblies, build: walk?.build, capturedAt: walk?.capturedAt,
      survey: walk?.survey, expected: navigation, reads: walk?.reads, filters },
    counts: { owners: Object.keys(owners).length, operations: seen.size, open, evidence: index?.counts },
    sources: index?.sources, issues, indexIssues: index?.issues, exceptions, traces, owners };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) throw Error('Expected a directory of API reports');
  const read = name => {
    try { return JSON.parse(readFileSync(join(dir, 'api-' + name + '.json'), 'utf8')); }
    catch { return null; }
  };
  const { readContractManifests } = await import('#composition/access/accessModelSources.mjs');
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const result = releaseReview({ revision: git('rev-parse', 'HEAD'), dirty: !!git('status', '--porcelain', '--untracked-files=no'),
    manifests: readContractManifests(), index: read('evidence'), links: read('reference-links'),
    reconciliation: read('reconciliation'), walk: read('release-walk') });
  writeFileSync(join(dir, 'api-release-review.json'), JSON.stringify(result) + '\n');
  console.log(JSON.stringify({ revision: result.revision, decision: result.decision, counts: result.counts, issues: result.issues.length }));
  process.exitCode = 1;
}
