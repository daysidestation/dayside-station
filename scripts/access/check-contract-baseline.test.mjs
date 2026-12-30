// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { discover } from '../../tools/scripts/registration/read.mjs';
import { compileRegistrations } from '../../tools/scripts/registration/cli.mjs';
import { BASELINE_DIR, readBaseline } from './contract-baseline.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { browserInputs, checkBrowserRoutes } from './check-browser-routes.mjs';

const hook = fileURLToPath(new URL('../../tools/scripts/git-hooks/pre-push', import.meta.url));
const studyManifest = '__app_modules/learning/study/manifest.yaml';
const checker = 'scripts/access/check-contract-baseline.mjs';
const catalog = '__backend/src/3_applications/auth/ActionCatalog.mjs';
const main = 'frontend/src/main.jsx';
const admin = 'frontend/src/Apps/AdminApp.jsx';
const registry = 'frontend/src/lib/appRegistry.js';
const generated = 'frontend/src/composition/generated/Routes.jsx';
const launches = 'frontend/src/composition/generated/launches.mjs';
const catalogModule = 'shared/registration/generated/catalog.mjs';
const agenda = '__app_modules/household/agenda/portable/agendaRoutes.mjs';
const appIds = '__capabilities/screen-host/portable/appIds.mjs';
const routes = study => `
  import React from 'react';
  import PhoneServiceAuth from './modules/Auth/PhoneServiceAuth.jsx';
  import { SetupCheck } from './modules/Auth/PublicAuthContext.jsx';
  import AuthGate from './modules/Auth/AuthGate.jsx';
  const loadAdminApp = () => import('./Apps/AdminApp.jsx');
  const AdminApp = React.lazy(loadAdminApp);
  export const pages = <SetupCheck>
    <Route path="/admin/*" element={<AuthGate app="admin"><AdminApp /></AuthGate>} />
    ${study ? '<Route path="/study" element={<PhoneServiceAuth />} />' : ''}
  </SetupCheck>;
`;
const sourceFile = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const generatedRoutes = study => study ? sourceFile(generated) : sourceFile(generated).replace(/^.*path="\/study".*$/m, '');
const zero = '0'.repeat(40);
const ref = (after, before = zero) => `refs/heads/local ${after} refs/heads/main ${before}\n`;

describe('source inventory for the three IAM pages', () => {
  const owner = '__capabilities/iam';
  const declarations = loadContractManifests([owner, 'frontend', '__backend']);
  const pages = declarations[0].operations.filter(row => row.channel === 'spa');
  const sources = new Map();
  function source(path) {
    if (!sources.has(path)) sources.set(path, sourceFile(path));
    return sources.get(path);
  }

  let paths;
  function check(edit = () => {}, overrides = new Map()) {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    paths ??= [main, admin, registry, generated, launches, catalogModule, ...discover(root).map(row => row.path)];
    const read = path => overrides.get(path) ?? source(path);
    const [iam, ...others] = declarations;
    const operations = structuredClone(iam.operations);
    edit(operations);
    const candidate = [{ ...iam, operations }, ...others];
    const permissions = new Map(candidate.flatMap(({ owner, permissions }) =>
      permissions.map(row => [row.id, { ...row, owner }])));
    checkBrowserRoutes(paths, read, candidate, createFoundationActionCatalog(), permissions);
  }

  it('accepts the actual shell and its reviewed IAM entries', () => {
    expect(pages).toHaveLength(3);
    check();
  });

  it.each(pages)('rejects a different renderer at $operation', ({ operation, browserEntry }) => {
    const original = source(admin);
    const page = operation.slice('/admin/'.length);
    const line = original.split('\n').find(text => text.includes('path="' + page + '"'));
    const component = browserEntry.render.split('>').at(-1);
    const replacement = component === 'ApiExplorer' ? 'AccessSettings' : 'ApiExplorer';
    const changed = original.replace(line, line.replace('<' + component + ' />', '<' + replacement + ' />'));
    expect(changed).not.toBe(original);
    expect(() => check(undefined, new Map([[admin, changed]]))).toThrow(/browser|route/i);
  });

  it.each([
    ['Access/LegacyAccessRoute.jsx', 'Access/Unreviewed.jsx'],
    ['Explorer/ApiExplorer.jsx', 'Explorer/Unreviewed.jsx'],
    ['<LegacyAccessRoute><ApiExplorer />', '<LegacyAccessRoute text="private-value"><ApiExplorer />'],
    ['<LegacyAccessRoute><ApiExplorer />', '<LegacyAccessRoute><ApiExplorer /><NfcTags />'],
  ])('rejects an unsupported wrapper or import without printing its contents (%#)', (before, after) => {
    const changed = source(admin).replace(before, after);
    expect(changed).not.toBe(source(admin));
    expect(() => check(undefined, new Map([[admin, changed]]))).toThrow(/^(?!.*(?:private-value|Unreviewed)).*browser/i);
  });

  it('rejects a substituted Admin parent even with all three children intact', () => {
    const original = source(generated);
    const changed = original.replace('../../Apps/AdminApp.jsx', '../../modules/Auth/SetupPage.jsx');
    expect(changed).not.toBe(original);
    expect(() => check(undefined, new Map([[generated, changed]]))).toThrow(/browser|route/i);
  });

  it.each(pages)('requires the reviewed action, operation ID and declaration at $operation', ({ operation, action }) => {
    const other = pages.find(page => page.operation !== operation);
    for (const change of [
      row => { row.action = action === 'admin.enter' ? 'explorer.view' : 'admin.enter'; },
      row => { row.operationId = other.operationId; },
      row => { delete row.operationId; },
      row => { delete row.browserEntry; },
    ]) {
      expect(() => check(rows => change(rows.find(row => row.operation === operation)))).toThrow(operation);
    }
    expect(() => check(rows => rows.splice(rows.findIndex(row => row.operation === operation), 1)))
      .toThrow('Missing browser declaration for ' + operation);
  });
});
function register(write, owners) {
  write('__contracts/api.manifest.yml', { version: 1,
    contracts: owners.map(owner => ({ owner, source: owner + '/api.contract.yml' })) });
}

function checkout(onTestFinished) {
  const cwd = mkdtempSync(join(tmpdir(), 'contract-push-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  // Temporary repository with no credentials, installed inventory, frontend build or test runner.
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', SECRET_GUARD_FKB_PASSWORD_CMD: 'true' };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Contract test');
  git('config', 'user.email', 'test@example.com');
  const raw = (path, text) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const write = (path, data) => raw(path, JSON.stringify(data) + '\n');
  raw('registration-check.mjs', "console.log('Fixture registration check ran');\n");
  const commit = () => {
    git('add', '.');
    git('commit', '-qm', 'Update declarations');
    return git('rev-parse', 'HEAD');
  };
  const push = input => spawnSync(hook, ['origin', '.'], { cwd, env, encoding: 'utf8', input });
  // The hook lives in a different checkout, as with a shared core.hooksPath.
  for (const path of [catalog, ...browserInputs, '__backend/package.json', 'scripts/access/check-contract-baseline.mjs',
    'scripts/access/check-api-contracts.mjs', 'scripts/access/contract-baseline.mjs', 'scripts/access/contract-tree.mjs',
    '__capabilities/iam/server/domain/roleGrants.mjs', ...['apiContract.schema.json', 'contractManifest.mjs', 'contractCatalog.mjs',
    'registeredDispatch.mjs', 'browserEntryContract.mjs'].map(name => '__backend/src/5_composition/access/' + name)]) {
    raw(path, sourceFile(path));
  }
  const manifest = JSON.parse(sourceFile('package.json'));
  manifest.scripts['registration:check'] = 'node registration-check.mjs';
  write('package.json', manifest);
  const [browser] = loadContractManifests(['frontend']);
  const screens = browser.operations.filter(row => row.operation.startsWith('screen-app:'));
  const parent = browser.operations.find(row => row.operation === '/admin/*');
  const study = browser.operations.find(row => row.operation === '/study');
  const permissions = browser.permissions.filter(row => [study.action, screens[0].action].includes(row.id));
  const identity = ({ surfaceId, channel, operation, variant, operationId }) => ({ surfaceId, channel, operation, variant, operationId });
  raw(main, routes(false));
  const apps = Object.fromEntries(screens.map(row => [row.operation.slice('screen-app:'.length), {}]));
  raw(registry, sourceFile(registry).replace("import { launches } from '../composition/generated/launches.mjs';", '')
    .replace('APP_REGISTRY = launches;', 'APP_REGISTRY = ' + JSON.stringify(apps) + ';'));
  raw(admin, '<Route path="history" element={<AdminPage />} />');
  const owner = '__capabilities/iam';
  const permission = { id: 'admin.enter', serviceId: 'iam', resourceType: 'app', scope: 'household', defaultRoles: ['admin', 'owner'],
    sensitive: false, resolver: 'iam.admin', browserEntryOwners: ['frontend'], effects: ['read'] };
  const operation = page => ({ surfaceId: 'admin', channel: 'spa', operation: '/admin/' + page, variant: '', operationId: 'browser.admin.' + page });
  const frontend = (pages, includeStudy = false) => {
    const children = pages.map(page => ({ ...operation(page), action: 'admin.enter', access: 'protected',
      reason: 'Admin pages require a current administrator session.', permissionRef: { owner, action: 'admin.enter' },
      browserEntry: { render: 'AdminPage', resourceType: 'app', scope: 'household', proof: ['session'] } }));
    write('frontend/api.contract.yml', { owner: 'frontend', version: 1, permissions,
      operations: [parent, ...children, ...screens, ...(includeStudy ? [study] : [])] });
  };
  const review = (pages, includeStudy = false) => {
    write(BASELINE_DIR + '/iam.json', [{ ...permission, owner, authority: 'admin',
      operations: [identity(parent), ...pages.map(operation)].map(row => ({ owner: 'frontend', ...row })) }]);
    const entries = includeStudy ? [...screens, study] : screens;
    write(BASELINE_DIR + '/browser.json', permissions.map(row => ({ ...row, authority: null,
      operations: entries.filter(entry => entry.action === row.id).map(identity) })));
  };
  write(owner + '/api.contract.yml', { owner, version: 1, permissions: [{ ...permission, label: 'Open Admin' }], operations: [] });
  register(write, [owner, 'frontend']);
  frontend(['history']);
  review(['history']);
  return { cwd, push, commit, frontend, review, write, raw, base: commit() };
}

function registrationCheckout(onTestFinished) {
  const fixture = checkout(onTestFinished);
  const { raw, write, commit } = fixture;
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const inputs = new Set([main, admin, generated, registry, launches, 'frontend/api.contract.yml',
    '__capabilities/iam/api.contract.yml']);
  const [backend] = loadContractManifests(['__backend']);
  const backendSet = {
    operations: backend.operations.filter(row => row.action === 'access.sessions.self'),
    permissions: backend.permissions.filter(row => row.id === 'access.sessions.self'),
  };
  register(write, ['__backend', '__capabilities/iam', 'frontend']);
  write('__backend/api.contract.yml', { owner: backend.owner, version: 1, ...backendSet });
  const records = discover(root);
  for (const { path } of records) inputs.add(path);
  const [iam, browser] = loadContractManifests(['__capabilities/iam', 'frontend']);
  // Collect the compiler's entry inputs. The fixture's generated outputs are
  // the checked-in files copied below, independent of the compiler result.
  compileRegistrations(records, path => {
    inputs.add(path);
    return sourceFile(path);
  }, sourceFile(main), browser.operations);
  for (const path of inputs) raw(path, sourceFile(path));
  // This repository contains only these three sets of permission definitions.
  const reviewed = readBaseline().permissions;
  for (const [name, manifest] of [['iam', iam], ['browser', browser], ['backend', backendSet]]) {
    const ids = new Set(manifest.permissions.map(row => row.id));
    write(BASELINE_DIR + '/' + name + '.json', reviewed.filter(row => ids.has(row.id)));
  }
  return { ...fixture, base: commit() };
}

it('candidate integrity: checks the Library redirect import at the pushed revision', ({ onTestFinished }) => {
  const { raw, commit, push, base } = registrationCheckout(onTestFinished);
  const shell = sourceFile(main);
  const substituted = shell.replace('import { MediaRedirect,', "import { MediaRedirect } from './other.jsx';\nimport {");
  expect(substituted).not.toBe(shell);
  raw(main, substituted);
  const broken = commit();
  raw(main, shell);
  const rejected = push(ref(broken, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain(main);
}, 120_000);

it('candidate integrity: rejects an ungenerated /study/extra registration after checkout repair', ({ onTestFinished }) => {
  const { raw, commit, push, base } = registrationCheckout(onTestFinished);
  const original = sourceFile(studyManifest);
  const changed = original.replace('      - path: /study', '      - path: /study/extra\n      - path: /study');
  expect(changed).not.toEqual(original);
  raw(studyManifest, changed);
  const broken = commit();
  raw(studyManifest, original.replace('activityId: study', 'activityId: other'));
  const stale = commit();
  raw(studyManifest, original + '\nprivateField: hidden\n');
  const invalid = commit();
  raw(studyManifest, original);
  const repaired = commit();
  raw(studyManifest, changed);
  const accepted = push(ref(base));
  expect(accepted.status, accepted.stderr).toBe(0);
  raw(studyManifest, original);
  const rejected = push(ref(broken, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('/study/extra');
  expect(rejected.stderr).toContain('frontend/api.contract.yml');
  const outdated = push(ref(stale, base));
  expect(outdated.status).toBe(1);
  expect(outdated.stderr).toContain('Registration output stale: ' + generated);
  const malformed = push(ref(invalid, base));
  expect(malformed.status).toBe(1);
  expect(malformed.stderr).toContain(studyManifest);
  expect(malformed.stderr).not.toContain('privateField');
  expect(malformed.stderr).not.toContain('hidden');
  raw(studyManifest, changed);
  const fixed = push(ref(repaired, invalid));
  expect(fixed.status, fixed.stderr).toBe(0);
}, 120_000);

it.for([
  ['a local Admin route alias', admin, text => `
    import { Route } from 'react-router-dom';
    const PageRoute = Route;
    export const pages = <>${text}<PageRoute path="economy/extra" element={<EconomyGems />} /></>;
  `],
  ['a substituted screen ID binding', registry, text => text.replace(
    "import { SCREEN_APP_IDS } from '../../../__capabilities/screen-host/portable/appIds.mjs';",
    'const SCREEN_APP_IDS = [];')],
])('candidate integrity: rejects %s after checkout repair', ([, path, edit], { onTestFinished }) => {
  const { cwd, raw, commit, push, base } = checkout(onTestFinished);
  const original = readFileSync(join(cwd, path), 'utf8');
  const changed = edit(original);
  expect(changed).not.toEqual(original);
  raw(path, changed);
  const broken = commit();
  raw(path, original);
  const rejected = push(ref(broken, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain(path);
}, 120_000);

it.for([false, true])('candidate integrity: deleting the checker with policy drift %s fails', (changePolicy, { onTestFinished }) => {
  const { cwd, raw, commit, push, base } = checkout(onTestFinished);
  const policy = '__backend/src/5_composition/access/contractCatalog.mjs';
  rmSync(join(cwd, checker));
  if (changePolicy) raw(policy, 'export {};');
  const broken = commit();
  for (const path of [checker, policy]) raw(path, sourceFile(path));
  const rejected = push(ref(broken, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('contract inputs');
  expect(rejected.stderr).toContain(checker);
}, 120_000);

it('checks the browser entries at each pushed tip even with a different checkout and no capture', ({ onTestFinished }) => {
  const { push, commit, frontend, review, base, raw } = checkout(onTestFinished);
  raw(admin, `
    <><Route path="history" element={<AdminPage />} /><Route path="system" element={<AdminPage />} /></>
  `);
  frontend(['history', 'system']);
  const broken = commit();
  review(['history', 'system']);
  const repaired = commit();
  const rejected = push(ref(repaired, base) + ref(broken, base));
  expect(rejected.stderr).toContain('unreviewed-permission-change');
  expect(rejected.stderr).toContain('admin.enter');
  expect(rejected.status).toBe(1);
  expect(push(ref(broken)).status).toBe(1);
  review(['history']);
  const accepted = push(ref(zero, broken) + ref(repaired, broken));
  expect(accepted.status, accepted.stderr).toBe(0);
  expect(accepted.stdout).toContain('reviewed permission baseline');
  expect(accepted.stdout.match(/Fixture registration check ran/g)).toHaveLength(1);
}, 120_000);

it.for([[main, routes], [generated, generatedRoutes]])(
'checks /study in %s at each pushed tip even after the current checkout has been repaired', ([path, source], { onTestFinished }) => {
  const fixture = path === generated ? registrationCheckout(onTestFinished) : checkout(onTestFinished);
  const { push, commit, frontend, review, base, raw, write } = fixture;
  if (path === generated) {
    const [browser] = loadContractManifests(['frontend']);
    browser.operations = browser.operations.filter(row => row.operation !== '/study');
    write('frontend/api.contract.yml', browser);
  } else raw(path, source(true));
  const broken = commit();
  if (path === generated) raw('frontend/api.contract.yml', sourceFile('frontend/api.contract.yml'));
  else {
    frontend(['history'], true);
    review(['history'], true);
  }
  const repaired = commit();
  for (const input of [ref(broken, base), ref(repaired, base) + ref(broken, base)]) {
    const rejected = push(input);
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain('Missing browser declaration for /study');
    expect(rejected.stderr).toContain('frontend/api.contract.yml');
  }
  raw(path, source(false));
  const accepted = push(ref(repaired, broken));
  expect(accepted.status, accepted.stderr).toBe(0);
}, 120_000);

it.for([
  [generated, null, generated],
  [launches, null, launches],
  [generated, text => text.replace('path="/admin/*"', 'path={privateExample}'), generated],
  [generated, text => text.replace('../../Apps/AdminApp.jsx', '../../modules/Auth/SetupPage.jsx'), generated],
  [launches, text => text.replace('"webcam":', '[privateExample]:'), launches],
  [launches, text => text.replace('"webcam":', '"extra":'), launches],
  [admin, text => '<>' + text + '<Route path="economy/gems" element={<EconomyGems />} /></>',
    'Missing browser declaration for /admin/economy/gems'],
])('checks the committed %s despite a repaired checkout (%#)', ([path, edit, expected], { onTestFinished }) => {
  const fixture = path === admin ? checkout(onTestFinished) : registrationCheckout(onTestFinished);
  const { cwd, push, commit, base, raw } = fixture;
  const original = readFileSync(join(cwd, path), 'utf8');
  if (edit) {
    const changed = edit(original);
    expect(changed).not.toEqual(original);
    raw(path, changed);
  } else rmSync(join(cwd, path));
  const broken = commit();
  const accepted = push(ref(base));
  expect(accepted.status, accepted.stderr).toBe(0);
  expect(accepted.stdout.match(/Fixture registration check ran/g)).toHaveLength(1);
  raw(path, original);
  const rejected = push(ref(broken, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain(expected);
  expect(rejected.stderr).not.toContain('privateExample');
  if (path === admin) expect(rejected.stderr).toContain('frontend/api.contract.yml');
}, 120_000);

it('blocks a stale Admin declaration even when the remaining child still matches', ({ onTestFinished }) => {
  const { push, commit, frontend, review, base } = checkout(onTestFinished);
  frontend(['history', 'system']);
  review(['history', 'system']);
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('Stale browser declaration for /admin/system');
  expect(rejected.stderr).toContain('frontend/api.contract.yml');
}, 120_000);

it('checks a nested IAM page and rejects a duplicate declaration in another owner', ({ onTestFinished }) => {
  const { push, commit, frontend, base, cwd, write, raw } = checkout(onTestFinished);
  const owner = '__capabilities/iam';
  const [declaration] = loadContractManifests([owner]);
  const page = declaration.operations.find(row => row.operationId === 'iam.household.nfc.page');
  const read = path => JSON.parse(readFileSync(join(cwd, path), 'utf8'));
  const iam = read(owner + '/api.contract.yml');
  iam.operations.push(page);
  write(owner + '/api.contract.yml', iam);
  raw(admin, `
    import NfcTags from '../modules/Admin/Household/NfcTags.jsx';
    <Route path="household/nfc" element={<NfcTags />} />
  `);
  frontend([]);
  const baseline = BASELINE_DIR + '/iam.json';
  const reviewed = read(baseline);
  const { surfaceId, channel, operation, variant, operationId } = page;
  reviewed[0].operations[1] = { surfaceId, channel, operation, variant, operationId };
  write(baseline, reviewed);
  const accepted = push(ref(commit(), base));
  expect(accepted.status, accepted.stderr).toBe(0);

  const browser = read('frontend/api.contract.yml');
  browser.operations.push({ ...page, operationId: 'browser.admin.nfc', permissionRef: { owner, action: page.action } });
  write('frontend/api.contract.yml', browser);
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('Duplicate browser declaration for ' + page.operation);
}, 120_000);

it.for([
  [main, null, main],
  ['package.json', null, 'package.json'],
  ['__backend/package.json', '{privateExample', '__backend/package.json'],
  [main, routes(false).replace('app="admin"', 'app="finance"'), 'Browser policy or renderer mismatch for /admin/*'],
  [main, routes(false).replace('"/admin/*"', '{privateExample}'), main],
  [main, 'const privateExample = (', main],
  [admin, '<><Route path="history" element={<AdminPage />} /><Route path="new" element={<AdminPage />} /></>',
    'Missing browser declaration for /admin/new'],
  [admin, '<Route path="history" element={<OtherPage />} />', 'Browser policy or renderer mismatch for /admin/history'],
  [admin, '<><Route path="history" element={<AdminPage />} /><Route path="history" element={<AdminPage />} /></>',
    'Duplicate browser route /admin/history'],
  [registry, 'export const APP_REGISTRY = { extra: {} };', registry],
  [agenda, 'export const AGENDA_ADMIN_APP_ROUTES = {};', 'contract inputs'],
  [appIds, 'export const SCREEN_APP_IDS = [];', 'contract inputs'],
  [catalogModule, 'export const launchDefinitions = {};', 'contract inputs'],
  ['frontend/scripts/browser-route-inventory.mjs', 'export {};', 'contract inputs'],
])('checks the committed browser input %s safely (%#)', ([path, source, expected], { onTestFinished }) => {
  const { cwd, push, commit, base, raw } = checkout(onTestFinished);
  if (source === null) rmSync(join(cwd, path));
  else raw(path, source);
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain(expected);
  expect(rejected.stderr).not.toContain('privateExample');
}, 120_000);

describe('pushed caller eligibility', () => {
  // Exercise the hook's comparison in a different checkout without changing its output.
  function compare({ cwd }, tip, base) {
    const module = new URL('../../' + checker, import.meta.url).href;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { checkPushedBaseline } from ${JSON.stringify(module)};
      const { issues, roleDeltas, reviewRequired, roleComparisonUnavailable } = checkPushedBaseline({ ref: process.argv[1], base: process.argv[2] });
      console.log(JSON.stringify({ issues, roleDeltas, reviewRequired, roleComparisonUnavailable }));
    `, tip, ...(base ? [base] : [])], { cwd, encoding: 'utf8' });
    expect(run.status).toBe(0);
    return JSON.parse(run.stdout);
  }

  function grant({ write, commit }, callerKinds) {
    const owner = '__capabilities/fixture';
    register(write, ['__capabilities/iam', 'frontend', owner]);
    const permission = { id: 'fixture.read', label: 'Read fixture', serviceId: 'fixture', resourceType: 'fixture',
      scope: 'household', defaultRoles: [], effects: ['read'], sensitive: true, resolver: 'fixture' };
    write(owner + '/api.contract.yml', { owner, version: 1, operations: [], permissions: [{ ...permission, callerKinds,
      surfaces: ['browser'], proof: ['session', 'device', 'service'] }] });
    write(BASELINE_DIR + '/fixture.json', [{ ...permission, authority: null, operations: [] }]);
    return commit();
  }

  it.for(['device', 'service'])('uses the two trees for new, unchanged and switched %s grants', (kind, { onTestFinished }) => {
    const repo = checkout(onTestFinished);
    const restricted = grant(repo, [kind]);
    const mixed = grant(repo, ['account', 'device']);
    grant(repo, ['account']);
    for (const base of [repo.base, restricted]) {
      expect(compare(repo, restricted, base)).toMatchObject({ issues: [], roleDeltas: [], roleComparisonUnavailable: false });
    }
    for (const [tip, base, gain] of [[mixed, restricted, true], [restricted, mixed, false], [mixed, repo.base, true]]) {
      const { issues, roleDeltas } = compare(repo, tip, base);
      expect(issues).toEqual([]);
      expect(roleDeltas.map(row => row.role)).toEqual(['admin', 'owner']);
      for (const delta of roleDeltas) {
        expect(delta.reviewRequired).toBe(gain);
        expect(delta.before.some(p => p.id === 'fixture.read')).toBe(!gain);
        expect(delta.after.some(p => p.id === 'fixture.read')).toBe(gain);
      }
    }
  }, 120_000);

  it('uses the real IAM declaration across a foundation catalog change', ({ onTestFinished }) => {
    const repo = registrationCheckout(onTestFinished);
    repo.raw(catalog, 'throw new Error("privateExample");');
    const before = repo.commit();
    repo.raw(catalog, sourceFile(catalog));
    expect(compare(repo, repo.base, before)).toMatchObject({
      issues: [], roleDeltas: [], roleComparisonUnavailable: false,
    });
  }, 120_000);

  it('flags unavailable historical roles and allows a repair while checking the tip', ({ onTestFinished }) => {
    const repo = checkout(onTestFinished);
    repo.raw(catalog, 'throw new Error("privateExample");');
    const changed = repo.commit();
    repo.raw(catalog, sourceFile(catalog));
    repo.write(BASELINE_DIR + '/iam.json', []);
    const partial = repo.commit();
    repo.raw('frontend/api.contract.yml', 'owner: frontend\noperations: [privateExample]\n');
    const stale = repo.commit();
    rmSync(join(repo.cwd, BASELINE_DIR), { recursive: true });
    const missing = repo.commit();
    for (const before of [undefined, zero]) {
      expect(compare(repo, repo.base, before)).toMatchObject({ roleComparisonUnavailable: false, reviewRequired: false });
    }
    for (const before of [changed, partial, stale, missing]) {
      expect(compare(repo, repo.base, before)).toMatchObject({
        issues: [], roleDeltas: [], roleComparisonUnavailable: true, reviewRequired: true,
      });
      const accepted = repo.push(ref(repo.base, before));
      expect(accepted.status).toBe(0);
      expect(accepted.stderr).toContain('role comparison unavailable');
      expect(accepted.stderr).not.toContain('privateExample');
    }
    const unknown = repo.push(ref(repo.base, 'a'.repeat(40)));
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toMatch(/previous|historical/i);
    expect(repo.push(ref(stale, changed)).status).toBe(1);
    expect(repo.push(ref(partial, changed)).stderr).toContain('unreviewed-permission-change');
    const gaps = BASELINE_DIR + '/_gaps.json';
    repo.write(gaps, [{ key: ['missing-declaration'], count: 1 }]);
    const allowed = repo.commit();
    repo.review(['history']);
    repo.frontend(['history']);
    const repaired = repo.commit();
    expect(compare(repo, repaired, allowed).issues).toEqual([]);
    expect(repo.push(ref(repaired, changed)).stderr).toContain('baseline-expanded');
  }, 120_000);

  it('repairs malformed historical files while retaining only readable allowances', ({ onTestFinished }) => {
    const repo = checkout(onTestFinished);
    const gaps = BASELINE_DIR + '/_gaps.json';
    const iam = BASELINE_DIR + '/iam.json';
    repo.write(gaps, [{ key: ['missing-declaration'], count: 1 }]);
    const repaired = repo.commit();
    repo.write(iam, [null]);
    const badPermission = repo.commit();
    repo.review(['history']);
    repo.write(gaps, {});
    const badGaps = repo.commit();
    for (const before of [badPermission, badGaps]) {
      expect(compare(repo, repo.base, before)).toMatchObject({
        issues: [], roleDeltas: [], roleComparisonUnavailable: true, reviewRequired: true,
      });
      const rejected = repo.push(ref(before, repo.base));
      expect(rejected.status).toBe(1);
      expect(rejected.stderr).toContain('Cannot read reviewed permission baseline');
    }
    expect(compare(repo, repaired, badPermission).issues).toEqual([]);
    expect(compare(repo, repaired, badGaps).issues).toContainEqual(expect.objectContaining({ code: 'baseline-expanded' }));
  }, 120_000);
});

it('blocks an expanded allowance even if only the baseline changed', ({ onTestFinished }) => {
  const { push, commit, write, base } = checkout(onTestFinished);
  write(BASELINE_DIR + '/_gaps.json', [{ key: ['missing-declaration', 'private-example'], count: 1 }]);
  const rejected = push(ref(commit(), base));
  expect(rejected.stderr).toContain('baseline-expanded');
  expect(rejected.stderr).not.toContain('private-example');
  expect(rejected.status).toBe(1);
}, 120_000);

it('rejects a new branch with declarations but no reviewed baseline', ({ onTestFinished }) => {
  const { cwd, push, commit } = checkout(onTestFinished);
  rmSync(join(cwd, BASELINE_DIR), { recursive: true });
  const rejected = push(ref(commit()));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('Missing ' + BASELINE_DIR);
}, 120_000);

it('refuses to infer a committed permission from a different authority catalog', ({ onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw(catalog, "export const action = { id: 'admin.enter', authority: 'owner' };");
  const changed = commit();
  raw(catalog, "export const action = { id: 'admin.enter', authority: 'admin' };");
  const rejected = push(ref(changed, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('contract inputs');
}, 120_000);

it.for([catalog, '__backend/src/0_system/config/apiRegistry.mjs', '__backend/src/5_composition/access/contractCatalog.mjs', 'scripts/access/check-api-contracts.mjs', 'scripts/access/contract-tree.mjs'])
('compares a clean pushed checkout with the shared hook input %s', (path, { onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw(path, "export const action = { id: 'admin.enter', authority: 'owner' };");
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('contract inputs');
}, 120_000);

it('rejects a pushed Admin loader substitution through a shared hook after checkout repair', ({ onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  const source = routes(false);
  raw(main, source.replace('./Apps/AdminApp.jsx', './modules/Auth/SetupPage.jsx'));
  const redirected = commit();
  raw(main, source);
  const repaired = commit();
  const accepted = push(ref(repaired, base));
  expect(accepted.status, accepted.stderr).toBe(0);
  const rejected = push(ref(redirected, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain(main);
}, 120_000);

it.for([
  ['package.json', '#composition/access/browserEntryContract.mjs', './override.mjs'],
  ['__backend/package.json', '#composition/access/*', './alternate/*'],
])('checks candidate policy imports in %s through a shared hook while allowing unrelated metadata', ([path, key, target], { onTestFinished }) => {
  const { base, raw, write, commit, push } = checkout(onTestFinished);
  const packages = ['package.json', '__backend/package.json'];
  const manifests = new Map(packages.map(file => [file, JSON.parse(readFileSync(new URL('../../' + file, import.meta.url), 'utf8'))]));
  manifests.get('package.json').scripts['registration:check'] = 'node registration-check.mjs';
  const metadata = manifests.get(path);
  metadata.scripts.example = 'node example.mjs';
  metadata.imports['#example/*'] = './example/*';
  for (const [file, manifest] of manifests) write(file, manifest);
  const unrelated = commit();
  const accepted = push(ref(unrelated, base));
  expect(accepted.status, accepted.stderr).toBe(0);

  metadata.imports[key] = target;
  write(path, metadata);
  const redirected = commit();
  raw(path, readFileSync(new URL('../../' + path, import.meta.url)));
  const rejected = push(ref(redirected, unrelated));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain(path);
}, 120_000);

it('rejects a local policy import override against an unchanged candidate', ({ onTestFinished }) => {
  const { cwd, raw, commit } = checkout(onTestFinished);
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const packages = ['package.json', '__backend/package.json', 'frontend/package.json'];
  for (const path of packages) raw(path, readFileSync(join(root, path)));
  const candidate = commit();

  // Run the trusted checker in a separate package scope. Only the local
  // import map changes between invocations, never the candidate or policy file.
  const local = mkdtempSync(join(tmpdir(), 'contract-hook-'));
  onTestFinished(() => rmSync(local, { recursive: true, force: true }));
  for (const path of ['scripts/access', 'frontend/scripts', 'frontend/vite.config.js', '__backend/src',
    'tools/scripts/registration', 'tools/scripts/owner-entry-policy.mjs', ...packages]) {
    cpSync(join(root, path), join(local, path), { recursive: true });
  }
  for (const path of ['node_modules', 'frontend/node_modules', 'shared', '__app_modules', '__capabilities',
    '__backend/node_modules', '__backend/shared', '__backend/shared-contracts']) {
    symlinkSync(join(root, path), join(local, path), 'dir');
  }
  // Exercise a symlinked hook path even on systems where tmpdir() is canonical.
  const linked = join(cwd, 'linked-hook');
  symlinkSync(local, linked, 'dir');
  const run = () => spawnSync(process.execPath, [join(linked, checker), '--ref', candidate], { cwd, encoding: 'utf8' });
  const packageFile = join(local, 'package.json');
  const accepted = run();
  expect(accepted.status, accepted.stderr).toBe(0);
  expect(accepted.stdout).toContain('reviewed permission baseline passed');

  const policy = '#composition/access/browserEntryContract.mjs';
  const metadata = JSON.parse(readFileSync(packageFile, 'utf8'));
  metadata.imports[policy] = './override.mjs';
  writeFileSync(packageFile, JSON.stringify(metadata));
  writeFileSync(join(local, 'override.mjs'), `
    export * from './__backend/src/5_composition/access/browserEntryContract.mjs';
    export const validBrowserEntry = () => true;
  `);
  const rejected = run();
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toMatch(/package\.json|browserEntryContract\.mjs/);

  // Restore the root mapping before testing the backend package in isolation.
  cpSync(join(root, 'package.json'), packageFile);
  const backendPackage = join(local, '__backend/package.json');
  const backend = JSON.parse(readFileSync(backendPackage, 'utf8'));
  backend.imports['#composition/access/*'] = './alternate/*';
  cpSync(join(local, '__backend/src/5_composition/access'), join(local, '__backend/alternate'), { recursive: true });
  writeFileSync(backendPackage, JSON.stringify(backend));
  const redirected = run();
  expect(redirected.status).toBe(1);
  expect(redirected.stderr).toMatch(/__backend\/package\.json|browserEntryContract\.mjs/);
}, 120_000);

it('reports invalid declarations without printing a YAML excerpt before the secret scan', ({ onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw('frontend/api.contract.yml', 'owner: frontend\nexamples: [private-example\n');
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).not.toContain('private-example');
  expect(rejected.stderr).toContain('frontend/api.contract.yml');
}, 120_000);

it('keeps malformed baseline contents out of the diagnostics', ({ onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw(BASELINE_DIR + '/iam.json', 'private-example');
  const malformed = commit();
  const rejected = push(ref(malformed, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).not.toContain('private-example');
  expect(rejected.stderr).toContain('Cannot read reviewed permission baseline');
  const repair = push(ref(base, malformed));
  expect(repair.status, repair.stderr).toBe(0);
  expect(repair.stderr).toContain('role comparison unavailable');
  expect(repair.stderr).not.toContain('private-example');
}, 120_000);

it('checks the mounted backend contract when a route or its access binding changes', ({ onTestFinished }) => {
  const { cwd, raw } = checkout(onTestFinished);
  const owner = '__backend/api.contract.test.mjs';
  const child = '__capabilities/iam/api.contract.test.mjs';
  const router = '__backend/src/4_api/v1/routers/device.mjs';
  const binding = '__backend/src/5_composition/access/deviceDispatch.mjs';
  raw(owner, '');
  raw(child, '');
  raw('tests/_infrastructure/config/vitest.config.mjs', '');
  // Record which tests the real hook selected without starting another test runner.
  raw('node_modules/vitest/vitest.mjs', `
    import { writeFileSync } from 'node:fs';
    const files = process.argv.filter(arg => arg.endsWith('/api.contract.test.mjs'));
    writeFileSync('selected.json', JSON.stringify(files));
    if (process.env.FAIL_BACKEND && files.includes('__backend/api.contract.test.mjs')) process.exitCode = 1;
  `);
  const run = (paths, fail = false) => {
    raw('selected.json', '[]');
    const result = spawnSync(join(dirname(hook), 'lib/ci-preflight.sh'), [], {
      cwd, input: paths.join('\n') + '\n', encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: cwd, FAIL_BACKEND: fail ? '1' : '' },
    });
    return { status: result.status, files: JSON.parse(readFileSync(join(cwd, 'selected.json'), 'utf8')) };
  };
  for (const path of [router, binding]) expect(run([path], true)).toEqual({ status: 1, files: [owner] });
  expect(run([router, binding, owner, '__capabilities/iam/server/public.mjs'])).toEqual({ status: 0, files: [owner, child] });
  expect(run(['frontend/src/Apps/AdminApp.jsx', '__docs/runbooks/api-contract-playbook.md'])).toEqual({ status: 0, files: [] });
});
