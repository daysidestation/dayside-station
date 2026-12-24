/** Starts from the Director page, with the real command, supervisor and routes around a small server. */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { put, read, readText } from '../../_lib/demoRetake.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const moduleAt = (file) => JSON.stringify(pathToFileURL(path.join(ROOT, file)).href);
/** The Director's own routes and the demo's fence, as serverMain.mjs and app.mjs put them together. */
const SERVER = (port) => `
(async () => {
  const fs = require('fs');
  const { default: express } = await import(${moduleAt('node_modules/express/index.js')});
  const { createDemoDirectorRouter } = await import(${moduleAt('__backend/src/5_composition/demoDirector.mjs')});
  const { openDemoFence } = await import(${moduleAt('__backend/src/0_system/http/demoFence.mjs')});
  const logger = { info() {}, warn() {}, error() {} }, dataDir = fs.realpathSync('../data');
  const app = express();
  app.get('/', (_req, res) => res.send('up'));
  app.use('/director', express.json(), createDemoDirectorRouter({
    dataDir, mediaDir: '../media', appRoot: fs.realpathSync('..'), nameOf: id => id, logger, checkAuthority: async () => ({ allowed: true }),
    options: ['--template', 'template', '--grace-seconds', '1', '--wait-seconds', '40', '--url', 'http://127.0.0.1:${port}/'],
  }));
  const demo = openDemoFence({ dataDir, logger });
  require('http').createServer(demo ? demo.guard(app) : app).listen(${port}, '127.0.0.1', () => fs.appendFileSync('../starts', (demo?.id ?? 'none') + '\\n'));
})();
`;
let app; let supervisor; let env; let at;

const starts = () => (fs.existsSync(path.join(app, 'starts')) ? readText(app, 'starts').trim().split('\n') : []);
const ask = async (route, { household = starts().at(-1), moment } = {}) => {
  const reply = await fetch(`${at}/director/${route}`, { headers: { 'X-Dayside-Demo': household, 'Content-Type': 'application/json' },
    ...(moment && { method: 'POST', body: JSON.stringify({ moment }) }) }).catch(() => null);
  return reply && { status: reply.status, ...await reply.json() };
};
const state = async () => (await ask('status'))?.last?.state;
const commandPid = () => read(app, 'data/.demo-retake/last-start.json').pid;
const freePort = () => new Promise((resolve) => { const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

beforeEach(async () => {
  app = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-director-')));
  env = { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH}`, DEMO_RUN_DIR: path.join(app, 'run'), NODE_OPTIONS: '' };
  const port = await freePort();
  at = `http://127.0.0.1:${port}`;
  put(app, { '__backend/index.js': SERVER(port), 'run/.keep': '', 'media/.keep': '' });
  fs.cpSync(path.join(ROOT, 'tools/docker/demo-bin'), path.join(app, 'tools/docker/demo-bin'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'tools/config'), path.join(app, 'tools/config'));
  fs.cpSync(path.join(ROOT, '__docs/configuration/demo/data'), path.join(app, 'template'), { recursive: true });
  const rendered = spawnSync('bash', [path.join(ROOT, 'tools/config/demo/render.sh'), 'template', 'data'], { cwd: app, env, encoding: 'utf8' });
  if (rendered.status !== 0) throw new Error(rendered.stderr);
  spawnSync(process.execPath, ['--no-warnings', path.join(ROOT, 'tools/config/demo-moments.mjs'), 'finish'], { cwd: app, env }); // gives it its id
  put(app, { 'data/household/visitor.yml': { added: 'by hand' } });
  supervisor = spawn('sh', [path.join(ROOT, 'tools/docker/supervise.sh'), 'sh', path.join(app, 'tools/docker/demo-bin/node'), 'index.js'], {
    cwd: path.join(app, '__backend'), env: { ...env, STOP_GRACE_SECONDS: '1' }, stdio: 'ignore', detached: true,
  });
  await expect.poll(starts, { timeout: 20_000 }).toHaveLength(1);
}, 60_000);
afterEach(async () => {
  process.kill(-supervisor.pid, 'SIGKILL'); // its own group: the supervisor and the server
  try { process.kill(commandPid(), 'SIGKILL'); } catch { /* it had ended */ }
  await expect.poll(() => { try { fs.rmSync(app, { recursive: true, force: true }); return true; } catch { return false; } }, { timeout: 5000 }).toBe(true);
});
const visitorIsThere = () => fs.existsSync(path.join(app, 'data/household/visitor.yml'));

it('survives the restart it causes, and the next server tells how it went', async () => {
  expect(await ask('status')).toEqual({ status: 200, current: null, last: null, take: null });
  const [first] = starts();
  const begun = await ask('start', { moment: 'new-household' });
  expect(begun).toMatchObject({ status: 202, last: { moment: 'new-household', title: 'A family that has just moved in', state: 'making' } });
  expect(begun.last).not.toHaveProperty('pid');
  expect(await ask('start', { moment: 'ordinary-day' })).toMatchObject({ status: 409, code: 'start_in_progress' });

  await expect.poll(starts, { timeout: 60_000 }).toHaveLength(2);
  expect(starts()[1]).not.toBe(first);
  // The page that asked is from the old household. Being refused is what makes it reload.
  expect(await ask('status', { household: first })).toMatchObject({ status: 409, code: 'demo_restarted' });
  await expect.poll(state, { timeout: 20_000 }).toBe('ready');
  expect(await ask('status')).toMatchObject({ current: 'new-household', last: { id: begun.last.id, next: 'Show the first things a new household sets up.', endedAt: expect.any(String) } });
  expect(visitorIsThere()).toBe(false);
}, 120_000);

it('leaves the demo alone and gives the command\'s words when the new household cannot be made', async () => {
  put(app, { 'template/household/extra.example.yml': 'name: "{{NOBODY_KNOWS}}"\n' });
  expect((await ask('start', { moment: 'new-household' })).status).toBe(202);
  await expect.poll(state, { timeout: 40_000 }).toBe('off');
  expect(await ask('status')).toMatchObject({ current: null, last: { reason: expect.stringMatching(/could not be made/) } });
  expect(starts()).toHaveLength(1);
  expect(visitorIsThere()).toBe(true);
}, 90_000);

it('does not call a killed start running, and lets the next one through', async () => {
  const { last } = await ask('start', { moment: 'ordinary-day' });
  process.kill(commandPid(), 'SIGKILL');
  await expect.poll(state, { timeout: 10_000 }).toBe('off');
  expect((await ask('status')).last).toMatchObject({ id: last.id, reason: 'The start was stopped before it was finished.' });
  expect(visitorIsThere()).toBe(true);
  expect(await ask('start', { moment: 'new-household' })).toMatchObject({ status: 202, last: { state: 'making' } });
}, 90_000);

it('says ready when the command was killed but the new household moved in all the same', async () => {
  await ask('start', { moment: 'new-household' });
  await expect.poll(() => fs.existsSync(path.join(app, 'data/.demo-retake/swap.json')), { timeout: 40_000, interval: 5 }).toBe(true);
  process.kill(commandPid(), 'SIGKILL');
  // Killed before it stopped the server, the command leaves that to the next restart.
  const { state: now, reason } = (await ask('status'))?.last ?? {};
  if (now === 'off') expect(reason).toMatch(/still moves in/);
  try { process.kill(Number(readText(app, 'run/server.pid')), 'SIGKILL'); } catch { /* it was already stopped */ }
  await expect.poll(starts, { timeout: 40_000 }).toHaveLength(2);
  await expect.poll(state, { timeout: 10_000 }).toBe('ready');
  expect((await ask('status')).last.next).toBe('Show the first things a new household sets up.');
}, 120_000);

it('shows a start from a terminal too', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'tools/config/demo-moments.mjs'), 'start', 'new-household', '--template', 'template', '--grace-seconds', '1', '--url', `${at}/`], { cwd: app, env, stdio: 'ignore' });
  await expect.poll(state, { timeout: 20_000, interval: 20 }).toBe('making');
  expect(await ask('start', { moment: 'ordinary-day' })).toMatchObject({ status: 409, code: 'start_in_progress' });
  await new Promise((resolve) => child.once('exit', resolve));
  expect(await state()).toBe('ready');
}, 90_000);
