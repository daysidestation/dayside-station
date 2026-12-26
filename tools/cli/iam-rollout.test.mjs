// @vitest-environment node
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';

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
