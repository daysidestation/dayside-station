// @vitest-environment node
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { reportCommand } from './iam-rollout.mjs';

const repo = resolve(fileURLToPath(import.meta.url), '../../..');
const run = promisify(execFile);

function house(record) {
  const root = mkdtempSync(join(tmpdir(), 'iam-rollout-cli-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'system/auth'), { recursive: true });
  mkdirSync(join(root, 'household'), { recursive: true });
  const file = join(root, 'system/auth/iam-rollout.yml');
  writeFileSync(file, record);
  const cli = (...args) => run(process.execPath, ['tools/cli/iam-rollout.mjs', ...args], { cwd: repo, env: { ...process.env, DAYSIDE_DATA_PATH: root } });
  return { file, cli };
}

it('prints the mode, switches off and warn, keeps the old verbs, and exits 1 on enforce without writing', async () => {
  const { file, cli } = house('enabled: true\nwarn: true\n');
  expect((await cli('mode', 'status')).stdout).toMatch(/^Mode warn\n/);
  expect((await cli('mode', 'off')).stdout).toBe('Mode off\n');
  expect(readFileSync(file, 'utf8')).toBe('enabled: true\nwarn: false\n');
  expect((await cli('warn', 'on')).stdout).toBe('Warnings on (same as: mode warn)\n');
  expect((await cli('status')).stdout).toBe('Browser policy on\n');
  const before = readFileSync(file, 'utf8');
  const refused = await cli('mode', 'enforce').catch(error => error);
  expect(refused.code).toBe(1);
  expect(refused.stdout).toMatch(/identity-access-rollout\.md/);
  expect(readFileSync(file, 'utf8')).toBe(before);
}, 60_000);

describe('report', () => {
  const at = Date.parse('2030-01-01T10:00:00Z');
  const source = { read: vi.fn(async () => ({ truncated: false,
    rows: [{ at, route: 'GET /api/v1/things', reason: 'not_permitted', permission: 'things.read', callerKind: 'person', callerId: 'member-a', roles: 'member', count: '3' }],
    summaries: [{ at, checked: '20', unchecked: '2', failed: '0', alreadyRefused: '6', live: 'on' }],
    unchecked: [{ at, route: 'POST /api/v1/things/pair', count: '2' }] })) };

  it('prints every kind by caller and by route, and what was not judged', async () => {
    const clock = () => Date.parse('2030-01-02T00:00:00Z');
    const { lines, exitCode } = await reportCommand(['--since', '2d'], { source, clock, operationIdOf: () => 'things.list' });
    expect(exitCode).toBe(0);
    expect(source.read).toHaveBeenCalledWith({ since: clock() - 2 * 86_400_000, until: clock() });
    const printed = lines.join('\n');
    expect(printed).toContain('over 2d: 3 requests of 1 kind');
    expect(printed).toMatch(/person member-a: 3 requests[\s\S]*not_permitted · things\.read · things\.list · roles member/);
    expect(printed).toMatch(/Not judged[\s\S]*already refused today \(a route answered 400 or above\): 6[\s\S]*POST \/api\/v1\/things\/pair/);
    const json = JSON.parse((await reportCommand(['--json'], { source, clock })).lines[0]);
    expect(json).toMatchObject({ available: true, since: '3d', total: 1, kinds: [{ callerId: 'member-a', count: 3 }], notJudged: { unchecked: 2, alreadyRefused: 6 } });
  });

  it('exits 2 and says so when the log store cannot be asked, and 1 for a period that is not one', async () => {
    const down = await reportCommand([], { baseUrl: 'http://log-store.test', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
    expect(down).toEqual({ exitCode: 2, lines: ['No report: the log store could not be reached. Nothing was looked at.'] });
    expect(await reportCommand([], {})).toMatchObject({ exitCode: 2, lines: [expect.stringContaining('no log store is set up')] });
    const named = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    expect((await reportCommand(['--log-store', 'http://named.test:9428'], { baseUrl: 'http://log-store.test', fetchImpl: named })).exitCode).toBe(2);
    expect(String(named.mock.calls[0][0])).toBe('http://named.test:9428/select/logsql/query');
    expect((await reportCommand(['--since', '30d'], { source })).exitCode).toBe(1);
    expect((await reportCommand(['--log-store', 'not-an-address:9428'], {})).exitCode).toBe(2);
  });
});

it('the report command exits 2 from the shell when its log store is away', async () => {
  const failed = await run(process.execPath, ['tools/cli/iam-rollout.mjs', 'report', '--since', '1d', '--log-store', 'http://127.0.0.1:9'], { cwd: repo })
    .then(() => null, error => error);
  expect([failed?.code, failed?.stdout]).toEqual([2, '']);
  expect(failed.stderr).toContain('the log store could not be reached');
});
