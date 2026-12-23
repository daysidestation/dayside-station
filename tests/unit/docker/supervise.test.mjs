import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../../tools/docker/supervise.sh', import.meta.url));
let directory;
let log;
let supervisor;

function supervise(program, grace = 5) {
  supervisor = spawn('sh', [script, process.execPath, '-e', `const log = line => require('fs').appendFileSync(${JSON.stringify(log)}, line + '\\n');${program}`],
    { env: { PATH: process.env.PATH, STOP_GRACE_SECONDS: String(grace) }, stdio: 'ignore' });
  return new Promise(resolve => supervisor.once('exit', (code, signal) => resolve({ code, signal })));
}
const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
const until = condition => expect.poll(condition, { timeout: 15_000, interval: 50 });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'supervise-'));
  log = path.join(directory, 'log');
});
afterEach(() => {
  if (supervisor?.exitCode === null) supervisor.kill('SIGKILL');
  rmSync(directory, { recursive: true, force: true });
});

describe('container supervisor', () => {
  it('lets the app finish saving before the container stops', async () => {
    const ended = supervise(`process.on('SIGTERM', () => setTimeout(() => { log('saved'); process.exit(0); }, 300)); setInterval(() => {}, 1000); log('up');`);
    await until(lines).toEqual(['up']);
    supervisor.kill('SIGTERM');
    expect(await ended).toEqual({ code: 0, signal: null });
    expect(lines()).toEqual(['up', 'saved']);
  }, 20_000);

  it('ends an app that saves but never exits once the grace period is over', async () => {
    const ended = supervise(`process.on('SIGTERM', () => log('saved')); setInterval(() => {}, 1000); log(process.pid);`, 1);
    await until(() => lines().length).toBe(1);
    supervisor.kill('SIGTERM');
    expect(await ended).toEqual({ code: 0, signal: null });
    expect(lines()[1]).toBe('saved');
    await until(() => alive(Number(lines()[0]))).toBe(false);
  }, 20_000);

  it('starts the app again after a crash', async () => {
    const ended = supervise(`log('up'); if (require('fs').readFileSync(${JSON.stringify(log)}, 'utf8').split('up').length < 4) process.exit(1); process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000); log('steady');`);
    await until(() => lines().at(-1)).toBe('steady');
    expect(lines()).toEqual(['up', 'up', 'up', 'steady']);
    supervisor.kill('SIGTERM');
    expect((await ended).code).toBe(0);
  }, 20_000);
});
