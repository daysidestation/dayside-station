// @vitest-environment node
/** The one-command relay, with a stand-in for wrangler that runs the container's program on this machine. */
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';

const relay = path => fileURLToPath(new URL('../services/relay/' + path, import.meta.url));
let root, env;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'dayside-relay-command-'));
  const probe = createServer(), port = await new Promise(resolve => probe.listen(0, '127.0.0.1', () => resolve(probe.address().port)));
  await new Promise(resolve => probe.close(resolve));
  const program = join(root, 'wrangler');
  writeFileSync(program, `#!${process.execPath}
const { spawn } = require('node:child_process'), fs = require('node:fs'), root = ${JSON.stringify(root)}, args = process.argv.slice(2);
fs.appendFileSync(root + '/calls', args[0] + ' ' + (args[0] === 'delete' ? args[1] : args[args.indexOf('--name') + 1]) + '\\n');
if (fs.existsSync(root + '/pid')) { try { process.kill(Number(fs.readFileSync(root + '/pid')), 'SIGKILL'); } catch {} fs.rmSync(root + '/pid'); }
if (args[0] === 'deploy') {
  const vars = Object.fromEntries(args.filter((_, i) => args[i - 1] === '--var').map(text => [text.slice(0, text.indexOf(':')), text.slice(text.indexOf(':') + 1)]));
  const child = spawn(process.execPath, [${JSON.stringify(relay('container/serve.mjs'))}], { detached: true, stdio: 'ignore', env: { ...vars, DATA_DIR: root + '/data', PORT: '${port}', HOST: '127.0.0.1' } });
  fs.writeFileSync(root + '/pid', String(child.pid)); child.unref();
  console.log('Deployed\\n  http://127.0.0.1:${port}');
}
`);
  chmodSync(program, 0o700);
  env = { PATH: process.env.PATH, TMPDIR: root, WRANGLER: program };
});
afterEach(() => { if (existsSync(join(root, 'pid'))) process.kill(Number(readFileSync(join(root, 'pid'), 'utf8')), 'SIGKILL'); rmSync(root, { recursive: true, force: true }); });
const command = (...args) => promisify(execFile)(process.execPath, [relay('cloudflare/relay.mjs'), ...args], { env });

it('sets up, carries a message, removes the relay and says how long it took', async () => {
  const { stdout } = await command('trial');
  expect(JSON.parse(stdout)).toMatchObject({ messagesBothWays: true, removed: true, secondsToReady: expect.any(Number) });
  expect(readFileSync(join(root, 'calls'), 'utf8')).toBe('deploy dayside-relay-trial\ndeploy dayside-relay-trial\ndelete dayside-relay-trial\n');
}, 60_000);

it('keeps the token in the owner’s file only', async () => {
  const file = join(root, 'token'), { stdout } = await command('up', file);
  expect(stdout.trim()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(stdout).not.toContain(readFileSync(file, 'utf8').trim());
  await command('down');
}, 60_000);
