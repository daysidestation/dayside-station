#!/usr/bin/env node
// A disposable verification report. Only the existing checkers, rehearsals
// and mounted tests make decisions. This command never approves a rollout.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installedBuild } from '../../__backend/src/1_adapters/auth/InstalledBuild.mjs';

const upgrade = '__backend/src/5_composition/access/newActionAcceptance.test.mjs';
const phone = 'tests/isolated/composition/nfcContract.test.mjs';
const trace = 'tests/isolated/api/access/decisionTrace.test.mjs';
const explorer = 'frontend/src/modules/Admin/Explorer/ApiExplorer.test.jsx';

// A green file with its denial case deleted is insufficient. Key proof by
// file and test title so an unrelated passing suite cannot stand in for it.
export const requiredChecks = {
  upgrade: [upgrade, 'carries a new laundry action from release to use, denial, revocation and restart'],
  nfcUpgrade: [upgrade, 'carries a new nfc action from release to use, denial, revocation and restart'],
  mandatory: [upgrade, 'keeps an explicit denial above the default an administrator receives'],
  scope: ['tests/isolated/api/access/accessMatrix.test.mjs', 'only offers routers that serve this household, even for the other household’s owner'],
  unclassifiedMethod: ['__backend/src/5_composition/access/inheritedHttp.test.mjs', 'lets HEAD skip earlier unsupported command layers but refuses a supported unclassified method'],
  unknownOperation: ['__backend/src/5_composition/access/contractDispatch.test.mjs', 'rejects unknown operations even without CI'],
  unknownVariant: ['__backend/src/5_composition/access/contractDispatch.test.mjs', 'dispatches actual mounted variants once against the compiled action and refuses an unknown selector'],
  targetSelection: ['frontend/src/modules/Admin/Household/TargetPicker.test.jsx', 'offers the eligible label and clears selection when the subject changes'],
  enrolledPhones: ['tests/isolated/api/access/assignmentTargets.test.mjs', 'lists and publishes only currently verified enrolled NFC phones in composition'],
  missingTarget: ['tests/isolated/api/access/assignmentTargets.test.mjs', 'deleted target never becomes household scope'],
  groupChange: ['frontend/src/modules/Admin/Household/RoleAssignments.test.jsx', 'sends group changes through shared preview and publication with support reference'],
  workloadReview: ['frontend/src/modules/Admin/Household/RoleAssignments.test.jsx', 'publishes a workload revocation through the shared review and reloads the assignments'],
  agentRevocation: ['tests/isolated/api/access/workloadRoles.test.mjs', 'limited agent loses next call with the same credential'],
  serviceRevocation: ['tests/isolated/api/access/workloadRoles.test.mjs', 'an enrolled service shows its limits, hides its credential and loses its next call on revoke'],
  deviceRevocation: ['tests/isolated/api/access/workloadRoles.test.mjs', 'an enrolled device shows its limits, hides its credential and loses its next call on revoke'],
  workloadKinds: ['frontend/src/modules/Admin/Household/RoleAssignments.test.jsx', 'tells devices, services and agents apart with their limits and revokes the chosen assignment'],
  contentLimits: ['frontend/src/modules/Admin/Access/AccessGaps.test.jsx', 'edits a role’s content limits, and the review names the people whose view changes'],
  phoneEnforced: [phone, 'preserves NFC rollout modes and rechecks exact permissions after revocation (enforce=true)'],
  phoneOptional: [phone, 'preserves NFC rollout modes and rechecks exact permissions after revocation (enforce=false)'],
  parity: [trace, 'reports the same decision for the same owner in Admin, Explorer and dispatch'],
  explorerCoverage: [trace, 'lists for the owner every running HTTP operation their household role covers, and nothing else'],
  reviewedExplorerCoverage: [trace, 'lists exactly the eligible owner documents and variants after empty-fleet device review'],
  concurrent: [trace, 'keeps opposite decisions separate when the same operation is requested concurrently'],
  revocation: [trace, 'answers the simulated, denied, allowed and revoked request as the policy says'],
  simulation: [trace, 'says what it cannot know yet when an operation names a target'],
  correlation: [trace, 'finds each one in the log by the request ID the server chose'],
  redaction: [trace, 'keeps what the caller sent out of the log'],
  evaluatorRecovery: [trace, 'fails closed when the evaluator loses its policy, alerts, and checks the restored policy again'],
  auditFailure: [trace, 'refuses a policy change while the audit store is out, and raises the alert'],
  auditRecovery: [trace, 'accepts the change once the store is back, with no alert'],
  isolation: ['tests/isolated/api/access/testHarness.test.mjs', 'has no harness endpoints and accepts neither a run token nor a persona'],
  discovery: ['scripts/access/check-api-contracts.test.mjs', 'accepts a clean fixture and identifies a new operation and selector separately'],
  scaffold: ['scripts/access/scaffold-api-contract.test.mjs', 'reports source and preserves both edited files byte for byte on repeat'],
  explorer: [explorer, 'browses permissions by keyboard and binds confirmation to token edits'],
  credentials: [explorer, 'clears credentials and cancels pending execution on identity change'],
  staleEdit: ['tests/isolated/api/access/policyRecovery.test.mjs', 'binds competing previews to revision, actor and session and requires recent proof'],
  failedSave: ['tests/isolated/api/access/policyRecovery.test.mjs', 'failed write leaves no committed history'],
  policyRestore: ['tests/isolated/api/access/policyRecovery.test.mjs', 'reopens stored history and recovers a prior revision through a fresh preview'],
  roleRetirement: ['tests/isolated/api/access/roleChanges.test.mjs', 'protects active assignment and child references, built-ins, household and harness roles'],
  selfElevation: ['tests/isolated/api/access/personRoles.test.mjs', 'indirect self elevation refused including parent widening and restore'],
  ownerAuthority: ['tests/isolated/api/access/personRoles.test.mjs', 'projects the verified household roster and denies owner authority mutation, nesting and foreign members'],
  lastOwner: ['tests/isolated/api/access/membershipChanges.test.mjs', 'refuse a child, a person with no password, the owner’s own role, and a handover that is not confirmed (warn)'],
  futureGrants: ['tests/isolated/api/access/roleGrants.test.mjs', 'extends existing admin only; fixed direct selections stay fixed'],
  assumption: ['__capabilities/iam/server/application/ExplorerAssumption.test.mjs', 'scope or revision changes invalidate assumption'],
  metrics: ['__backend/src/3_applications/auth/AccessTelemetry.test.mjs', 'aggregates only enumerated dimensions and alerts on the observation window'],
  effectsNotMethod: ['__capabilities/iam/server/application/HarnessRuns.test.mjs', 'goes by what an action does, not by the HTTP method in front of it'],
  onePolicyWriter: ['tests/isolated/composition/iamAdministration.test.mjs', 'allows only the mounted policy writer'],
  throwingLogRefuses: ['__backend/src/3_applications/auth/AccessTelemetry.test.mjs', 'decides the same when the log throws: a refusal stays one, and a permitted action runs once'],
  rejectingLogRefuses: ['__backend/src/3_applications/auth/AccessTelemetry.test.mjs', 'decides the same when the log rejects: a refusal stays one, and a permitted action runs once'],
  exampleRedaction: ['__backend/src/5_composition/access/contractCatalog.test.mjs', 'redacts sensitive named examples, header and cookie examples without removing usable example objects'],
  credentialExamples: ['__backend/src/5_composition/access/contractCatalog.test.mjs', 'redacts credential-shaped example values without redacting unrelated bodies on session routes'],
  generatedFiles: ['scripts/access/api-inventory.test.mjs', 'keeps what a household configured and what its callers sent out of every generated file'],
  undeclaredJob: ['__backend/src/5_composition/access/contractDispatch.test.mjs', 'never runs a job that no contract declares, whatever the policy would answer'],
  undeclaredTopic: ['__backend/src/5_composition/access/contractDispatch.test.mjs', 'never runs a broker topic that no contract declares, whatever the policy would answer'],
  undeclaredCommand: ['__backend/src/5_composition/access/contractDispatch.test.mjs', 'never runs a command that no contract declares, whatever the policy would answer'],
  undeclaredSocket: ['tests/isolated/api/access/scopedWebSocket.test.mjs', 'never carries a topic that nobody declared, even when the policy would allow it'],
  undeclaredPage: ['tests/isolated/api/access/browserSurfaceInventory.test.mjs', 'blocks a release whose shipped pages include one that nobody declared'],
  deniedEverywhere: [trace, 'refuses the same denied owner in Admin, Explorer and dispatch'],
  limitedAgent: ['tests/isolated/api/access/workloadRoles.test.mjs', 'a limited agent stays limited when a release adds an action to its lens service'],
  limitedNfcAgent: ['tests/isolated/api/access/workloadRoles.test.mjs', 'a limited agent stays limited when a release adds an action to its nfc service'],
  undecidedStub: ['__backend/src/5_composition/access/contractDispatch.test.mjs', 'does not run a generated stub before somebody has decided its access'],
  tokenForwarding: ['frontend/src/modules/Admin/Explorer/request.test.mjs', 'prevents token forwarding and export'],
  browser: ['tests/isolated/e2e/apiIamAcceptance.runtime.test.mjs', 'same context same decision'],
  memberSession: ['tests/isolated/e2e/iamAdmin.runtime.test.mjs', 'applies a role and its revocation to the next request in one member session'],
  actions: ['tests/isolated/e2e/iamActions.runtime.test.mjs', 'checks Actions against one member session through review, publication, revocation and Explorer'],
};
export const requiredDocs = [
  '__docs/runbooks/api-contract-playbook.md', '__docs/runbooks/iam-observability.md',
  '__docs/reference/iam/administration.md', '__docs/reference/iam/test-harness.md',
];
const requiredScenarios = [
  'meal-capture', 'shared-tv', 'shared-screen', 'visiting-child', 'idle-piano',
  'sole-owner-repair', 'on-off-on', 'post-revocation-delivery', 'bridge-parity',
];

const browserFile = file => file.endsWith('.runtime.test.mjs');

function browserPassed(report, file, title) {
  if (!report?.config?.rootDir || report.errors?.length !== 0) return false;
  const specs = report.suites.flatMap(suite => suite.specs).filter(spec =>
    resolve(report.config.rootDir, spec.file) === resolve(file) && spec.title === title);
  if (specs.length !== 1 || specs[0].tests.length !== 1) return false;
  const [test] = specs[0].tests;
  return test.projectName === 'default' && test.expectedStatus === 'passed' && test.status === 'expected'
    && test.results.length === 1 && test.results[0].status === 'passed';
}

export function proofResults(suites, browser) {
  return Object.fromEntries(Object.entries(requiredChecks).map(([id, [file, title]]) => {
    if (browserFile(file)) return [id, browserPassed(browser, file, title)];
    const matches = suites.filter(row => resolve(row.name) === resolve(file))
      .flatMap(row => row.assertionResults).filter(test => test.title === title);
    return [id, matches.length === 1 && matches[0].status === 'passed'];
  }));
}

const exact = (row, keys) => row && typeof row === 'object' && !Array.isArray(row)
  && Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key));
const count = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => count(value) && value > 0;
const failed = failures => ({ ready: false, failures, summary: null });

export function coverageIssues(inventory, contracts) {
  if (!Array.isArray(inventory.issues) || !Array.isArray(contracts.issues)
      || !Array.isArray(contracts.roleDeltas) || !Array.isArray(contracts.permissionDeltas)
      || !contracts.services || typeof contracts.services !== 'object' || Array.isArray(contracts.services)) {
    throw new Error('Incomplete coverage evidence');
  }
  const missingExamples = contracts.issues.filter(issue =>
    issue?.code === 'missing-example' && issue.severity === 'warning').length;
  const owners = Object.values(contracts.services);
  const reviewed = contracts.reviewRequired === false
    && contracts.roleDeltas.every(row => row?.reviewRequired === false)
    && contracts.permissionDeltas.every(row => row?.reviewRequired === false);
  const issues = inventory.issues.length + contracts.issues.length - missingExamples
    + Number(inventory.coverage?.ok !== true || contracts.exitCode !== 0 || !reviewed || owners.length === 0)
    + owners.filter(owner => !positive(owner?.tests?.passed) || owner.tests.failed !== 0 || owner.tests.pending !== 0).length;
  return { issues, missingExamples };
}

export function assessRelease(evidence) {
  if (!exact(evidence, ['build', 'coverage', 'journeys', 'observations', 'docs'])) return failed(['evidence']);
  const { build, coverage, journeys, observations, docs } = evidence;
  const failures = [];
  if (typeof build !== 'string' || !/^[a-f0-9]{64}$/.test(build)
      || [coverage, journeys, observations].some(row => row?.build !== build)) failures.push('build');
  if (!exact(coverage, ['build', 'operations', 'owners', 'tests', 'issues', 'comparison', 'unknown', 'unchecked', 'other'])
      || ![coverage.operations, coverage.owners, coverage.tests, coverage.comparison].every(positive)
      || !count(coverage.unchecked) || !count(coverage.other) || coverage.unchecked + coverage.other > coverage.comparison
      || coverage.issues !== 0 || coverage.unknown !== 0) failures.push('coverage');
  if (!exact(journeys, ['build', 'scenarios', 'passed', 'restart', 'anonymousChanges'])
      || !exact(journeys.scenarios, requiredScenarios) || requiredScenarios.some(id => journeys.scenarios[id] !== true)
      || journeys.passed !== true || journeys.restart !== true
      || journeys.anonymousChanges !== 0) failures.push('rehearsal');
  const checks = Object.keys(requiredChecks);
  if (!exact(observations, ['build', 'checks']) || !exact(observations.checks, checks)) failures.push('observations');
  else failures.push(...checks.filter(id => observations.checks[id] !== true));
  if (!Array.isArray(docs) || docs.length !== requiredDocs.length || !requiredDocs.every(doc => docs.includes(doc))) failures.push('docs');
  if (failures.length) return failed(failures);

  // Never forward arbitrary input, request records or test failure messages.
  const { operations, owners, tests, comparison, unchecked, other } = coverage;
  return { ready: true, failures, summary: { build, operations, owners, tests, comparison, unchecked, other,
    scenarios: requiredScenarios.length, checks, docs: requiredDocs } };
}

function collect() {
  let directory, phase = 'setup';
  const run = (step, command, ...args) => {
    phase = step;
    process.stderr.write('Checking ' + step + '\n');
    const child = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, VITEST_MAX_WORKERS: '1' } });
    if (child.status !== 0) throw new Error(step);
    return child.stdout;
  };
  try {
    if (process.platform !== 'linux' || existsSync('.env') || !existsSync('frontend/dist/index.html')) return failed([phase]);
    directory = mkdtempSync(join(tmpdir(), 'dayside-acceptance-'));
    const path = name => join(directory, name + '.json');
    const read = name => JSON.parse(readFileSync(path(name), 'utf8'));
    const build = installedBuild();
    const installer = 'scripts/access/rehearse-installed.mjs';
    run('capture', process.execPath, installer, '--capture-only', path('capture'));
    run('inventory', 'npm', 'run', 'api:inventory', '--', '--capture', path('capture'), '--out', path('inventory'));
    const inventory = read('inventory');
    run('contracts', 'npm', 'run', 'api:contracts:ci', '--', '--inventory', path('inventory'), '--out', path('contracts'));
    const contracts = read('contracts');
    const { issues, missingExamples } = coverageIssues(inventory, contracts);
    if (missingExamples) {
      process.stderr.write('missing-example warnings: ' + (missingExamples > 9999 ? '9999+' : missingExamples) + '\n');
    }
    const owners = Object.values(contracts.services);

    const rehearsal = JSON.parse(run('rehearsal', process.execPath, installer, '--verify-scenarios'));
    run('comparison', 'npm', 'run', 'access:differential', '--', '--out', path('comparison'));
    const comparison = read('comparison');
    const files = [...new Set(Object.values(requiredChecks).map(([file]) => file))];
    run('journeys', 'npm', 'run', 'test:file', '--', '--maxWorkers=1', '--no-file-parallelism',
      ...files.filter(file => !browserFile(file)),
      '--reporter=json', '--outputFile=' + path('journeys'));
    const results = read('journeys');
    if (!results.success || results.numFailedTests || results.numPendingTests) return failed(['journeys']);
    // These tests start their own isolated backends. Keep Playwright off the dev
    // server and keep its private report inside the temporary directory.
    run('browser', 'env', 'BASE_URL=https://default.test', 'PLAYWRIGHT_JSON_OUTPUT_FILE=' + path('browser'),
      'npm', 'run', 'test:browser', '--', '--project=default', ...files.filter(browserFile), '--workers=1',
      '--reporter=json', '--output', join(directory, 'browser-results'));
    return assessRelease({
      build,
      coverage: { build: comparison.build, operations: inventory.rows.length, owners: owners.length, issues,
        tests: owners.reduce((total, row) => total + row.tests.passed, 0), comparison: comparison.sent,
        unknown: comparison.unknown, unchecked: comparison.byKind.unchecked, other: comparison.byKind.other },
      journeys: { build: rehearsal.build, scenarios: rehearsal.scenarios,
        passed: rehearsal.scenariosPassed, restart: rehearsal.restartVerified, anonymousChanges: rehearsal.anonymousChangedEntries },
      observations: { build: installedBuild(), checks: proofResults(results.testResults, read('browser')) },
      docs: requiredDocs.filter(file => existsSync(file)),
    });
  } catch { return failed([phase]); }
  finally { if (directory) rmSync(directory, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = collect();
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exitCode = report.ready ? 0 : 1;
}
