import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Exercise the real application routers independently of a blocked installed release.
// Require the named case and every other case in each selected file to have run.
const scenarios = {
  meal: ['iamApplications3', 'Route sponsored Telegram meals'],
  visitingChild: ['iamApplications5', 'Keep shared activities and personal credit separate'],
  recovery: ['iamIdentity6', 'consumes independent offline proof across restarts and limits repair to ten minutes'],
  delivery: ['iamRollout3', 'Stop realtime delivery on revocation'],
  rollback: ['iamRollout6', 'Publish an isolation-preserving baseline'],
  station: ['iamStationRehearsal', 'refreshes a shared TV and idle piano in Chromium and stops delivery on station revocation'],
};

export function fixtures(root) {
  const output = join(root, 'fixtures.json');
  const files = Object.values(scenarios).map(([id]) => 'tests/isolated/api/access/' + id + '.test.mjs');
  const { status } = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--config',
    'tests/_infrastructure/config/vitest.config.mjs', '--reporter=json', '--outputFile=' + output, ...files], {
    stdio: 'ignore', timeout: 120000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', TMPDIR: root },
  });
  let report;
  try { report = JSON.parse(readFileSync(output, 'utf8')); } catch { /* all missing cases remain blocked */ }
  const cases = {};
  for (const [name, [id, title]] of Object.entries(scenarios)) {
    const suite = report?.testResults.find(row => row.name.endsWith('/' + id + '.test.mjs'));
    cases[name] = suite?.status === 'passed' && suite.assertionResults.some(row => row.title === title)
      && suite.assertionResults.every(row => row.status === 'passed') ? 'passed' : 'blocked';
  }
  return { passed: status === 0 && report?.success === true && Object.values(cases).every(v => v === 'passed'), cases };
}
