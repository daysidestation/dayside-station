// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { BASELINE_DIR } from './contract-baseline.mjs';

const hook = fileURLToPath(new URL('../../tools/scripts/git-hooks/pre-push', import.meta.url));
const catalog = '__backend/src/3_applications/auth/ActionCatalog.mjs';
const zero = '0'.repeat(40);
const ref = (after, before = zero) => `refs/heads/local ${after} refs/heads/main ${before}\n`;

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
  write('package.json', { scripts: { 'registration:check': 'node registration-check.mjs' } });
  raw('registration-check.mjs', "console.log('Fixture registration check ran');\n");
  const commit = () => {
    git('add', '.');
    git('commit', '-qm', 'Update declarations');
    return git('rev-parse', 'HEAD');
  };
  const push = input => spawnSync(hook, ['origin', '.'], { cwd, env, encoding: 'utf8', input });
  // The hook lives in a different checkout, as with a shared core.hooksPath.
  for (const path of [catalog, 'scripts/access/check-contract-baseline.mjs',
    'scripts/access/check-api-contracts.mjs', 'scripts/access/contract-baseline.mjs',
    '__capabilities/iam/server/domain/roleGrants.mjs', ...['apiContract.schema.json', 'contractManifest.mjs', 'contractCatalog.mjs',
    'registeredDispatch.mjs', 'browserEntryContract.mjs'].map(name => '__backend/src/5_composition/access/' + name)]) {
    raw(path, readFileSync(new URL('../../' + path, import.meta.url)));
  }
  const owner = '__capabilities/iam';
  const permission = { id: 'admin.enter', serviceId: 'iam', resourceType: 'app', scope: 'household', defaultRoles: ['admin', 'owner'],
    sensitive: false, resolver: 'iam.admin', browserEntryOwners: ['frontend'], effects: ['read'] };
  const operation = page => ({ surfaceId: 'admin', channel: 'spa', operation: '/admin/' + page, variant: '', operationId: 'browser.admin.' + page });
  const frontend = pages => write('frontend/api.contract.yml', { owner: 'frontend', version: 1, permissions: [],
    operations: pages.map(page => ({ ...operation(page), action: 'admin.enter', access: 'protected',
      reason: 'Admin pages require a current administrator session.', permissionRef: { owner, action: 'admin.enter' },
      browserEntry: { render: 'AdminPage', resourceType: 'app', scope: 'household', proof: ['session'] } })) });
  const review = pages => write(BASELINE_DIR + '/iam.json', [{ ...permission, owner, authority: 'admin',
    operations: pages.map(page => ({ owner: 'frontend', ...operation(page) })) }]);
  write(owner + '/api.contract.yml', { owner, version: 1, permissions: [{ ...permission, label: 'Open Admin' }], operations: [] });
  frontend(['history']);
  review(['history']);
  return { cwd, push, commit, frontend, review, write, raw, base: commit() };
}

it('checks the browser entries at each pushed tip even with a different checkout and no capture', ({ onTestFinished }) => {
  const { push, commit, frontend, review, base } = checkout(onTestFinished);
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
}, 30000);

it('blocks an expanded allowance even if only the baseline changed', ({ onTestFinished }) => {
  const { push, commit, write, base } = checkout(onTestFinished);
  write(BASELINE_DIR + '/_gaps.json', [{ key: ['missing-declaration', 'private-example'], count: 1 }]);
  const rejected = push(ref(commit(), base));
  expect(rejected.stderr).toContain('baseline-expanded');
  expect(rejected.stderr).not.toContain('private-example');
  expect(rejected.status).toBe(1);
}, 15000);

it('rejects a new branch with declarations but no reviewed baseline', ({ onTestFinished }) => {
  const { cwd, push, commit } = checkout(onTestFinished);
  rmSync(join(cwd, BASELINE_DIR), { recursive: true });
  const rejected = push(ref(commit()));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('Missing ' + BASELINE_DIR);
}, 15000);

it('refuses to infer a committed permission from a different authority catalog', ({ onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw(catalog, "export const action = { id: 'admin.enter', authority: 'owner' };");
  const changed = commit();
  raw(catalog, "export const action = { id: 'admin.enter', authority: 'admin' };");
  const rejected = push(ref(changed, base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('contract inputs');
}, 15000);

it.for([catalog, '__backend/src/5_composition/access/contractCatalog.mjs', 'scripts/access/check-api-contracts.mjs'])
('compares a clean pushed checkout with the shared hook input %s', (path, { onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw(path, "export const action = { id: 'admin.enter', authority: 'owner' };");
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain('contract inputs');
}, 15000);

it('reports invalid declarations without printing a YAML excerpt before the secret scan', ({ onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw('frontend/api.contract.yml', 'owner: frontend\nexamples: [private-example\n');
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).not.toContain('private-example');
  expect(rejected.stderr).toContain('frontend/api.contract.yml');
}, 15000);

it('keeps malformed baseline contents out of the diagnostics', ({ onTestFinished }) => {
  const { base, raw, commit, push } = checkout(onTestFinished);
  raw(BASELINE_DIR + '/iam.json', 'private-example');
  const rejected = push(ref(commit(), base));
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).not.toContain('private-example');
  expect(rejected.stderr).toContain('Cannot read reviewed permission baseline');
}, 15000);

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
