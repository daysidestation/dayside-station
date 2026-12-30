/** The whole retake with the container's own scripts, around a server that only answers and saves. */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { provisionRecordingGrantFile } from '../../../__app_modules/wellness/recording/server/adapters/RecordingGrantFile.mjs';
import { put, read, readText } from '../../_lib/demoRetake.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const NODE_FOLDER = path.dirname(process.execPath);
/** Answers with the household it started on, holds on to it, and saves when told to stop, but never ends by itself. */
const SERVER = `
const fs = require('fs'), http = require('http');
const { label } = JSON.parse(fs.readFileSync('../data/label.json'));
fs.appendFileSync('../starts', label + '\\n');
process.on('SIGTERM', () => fs.writeFileSync('../data/label.json', JSON.stringify({ label, saved: true })));
http.createServer((_request, response) => response.end(label)).listen(0, function () { fs.writeFileSync('../port', String(this.address().port)); });
`;
let app; let supervisor; let env;

function recordingGrant(state) {
  const id = `grant-${state}`;
  const sourceId = `strap-${state}`;
  const receiverIds = [`receiver-${state}`];
  const grant = {
    id, takeId: `take-${state}`, instanceId: 'demo', generation: 'generation', participantId: 'popeye',
    roomId: 'room', programId: 'program', screenId: `screen-${state}`, controllerId: `controller-${state}`,
    sourceIds: [sourceId], receiverIds, routes: [{ sourceId, receiverIds }],
    state, expiresAt: 1000,
  };
  if (state === 'interrupted') grant.interruption = { reason: 'expired', at: 1000 };
  if (state === 'ended') {
    grant.end = { reason: 'operator-ended', at: 900 };
    grant.acquisition = { grantId: id, status: 'blocked', topologyDigest: null, sourceKeys: null };
  }
  return grant;
}

const url = () => `http://127.0.0.1:${readText(app, 'port')}/`;
const answer = () => fetch(url()).then((reply) => reply.text(), () => null);
const starts = () => (fs.existsSync(path.join(app, 'starts')) ? readText(app, 'starts').trim().split('\n') : []);
const label = () => read(app, 'data/label.json').label;

/** `demo-moment` as it runs in the container, with this folder in the place of /usr/src/app. */
function command(...args) {
  // The fake server takes any free port, so unless a test says otherwise the command waits for a page in vain.
  const child = spawn(process.execPath, [path.join(ROOT, 'tools/config/demo-moments.mjs'),
    '--template', path.join(app, 'template'), '--grace-seconds', '1', '--wait-seconds', '40', '--url', 'http://127.0.0.1:1/', ...args], { cwd: app, env });
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { text += chunk; });
  return { child, ended: new Promise((resolve) => child.once('exit', (code) => resolve({ code, text }))) };
}
const run = (...args) => command(...args).ended;
// These checks read the fitness log. Leave media generation to the media tests.
const refresh = async () => { const { code, text } = await run('refresh', '--media-dir='); expect(code, text).toBe(0); };

/** The image makes demo-bin/node executable and puts it on the server's path; here the supervisor is given it by name. */
function startServer() {
  supervisor = spawn('sh', [path.join(ROOT, 'tools/docker/supervise.sh'), 'sh', path.join(app, 'tools/docker/demo-bin/node'), 'index.js'], {
    cwd: path.join(app, '__backend'), env: { ...env, STOP_GRACE_SECONDS: '1' }, stdio: 'ignore', detached: true,
  });
}

beforeEach(() => {
  app = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-app-')));
  env = { ...process.env, PATH: `${NODE_FOLDER}:${process.env.PATH}`, DEMO_RUN_DIR: path.join(app, 'run'), NODE_OPTIONS: '' };
  put(app, { '__backend/index.js': SERVER, 'run/.keep': '', 'media/.keep': '' });
  fs.cpSync(path.join(ROOT, 'tools/docker/demo-bin'), path.join(app, 'tools/docker/demo-bin'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'tools/config'), path.join(app, 'tools/config'));
  fs.cpSync(path.join(ROOT, '__docs/configuration/demo/data'), path.join(app, 'template'), { recursive: true });
  put(app, { 'template/label.json': JSON.stringify({ label: 'new' }) });
  const rendered = spawnSync('bash', [path.join(ROOT, 'tools/config/demo/render.sh'), 'template', 'data'], { cwd: app, env, encoding: 'utf8' });
  if (rendered.status !== 0) throw new Error(rendered.stderr);
  put(app, { 'data/label.json': JSON.stringify({ label: 'old' }) });
});
afterEach(() => {
  if (supervisor?.exitCode === null) process.kill(-supervisor.pid, 'SIGKILL'); // its own group: the supervisor and the server
  supervisor = null;
  fs.rmSync(app, { recursive: true, force: true });
});

describe('starting a moment while the demo runs', () => {
  it('restarts the server on the new household, again and again', async () => {
    startServer();
    await expect.poll(starts, { timeout: 15_000 }).toEqual(['old']);
    const ids = new Set();
    for (const round of [1, 2]) {
      put(app, { 'data/household/visitor.yml': { round } });
      const { child, ended } = command('start', 'new-household');
      // The page is on a port that is known only after the restart, so this test looks for itself.
      await expect.poll(() => starts().length, { timeout: 40_000 }).toBe(round + 1);
      await expect.poll(answer, { timeout: 15_000 }).toBe('new');
      child.kill();
      await ended;
      expect(fs.existsSync(path.join(app, 'data/household/visitor.yml'))).toBe(false);
      const kept = fs.readdirSync(path.join(app, 'data/.demo-retake')).filter((name) => /^\d/.test(name)).sort();
      const last = path.join(app, 'data/.demo-retake', kept.at(-1), 'old');
      expect(read(last, 'household/visitor.yml')).toEqual({ round });
      // What the old server saved on its way out went with the old household.
      expect(read(last, 'label.json')).toMatchObject({ saved: true });
      expect(read(app, 'data/label.json')).toEqual({ label: 'new' });
      ids.add(readText(app, 'data/system/demo-seed/household-id'));
      expect(ids.size).toBe(round);
    }
    expect(starts()).toEqual(['old', 'new', 'new']);
  }, 120_000);

  it('says what to do once the page answers', async () => {
    // A server on a fixed answer: the command's own look at the page.
    const { createServer } = await import('node:http');
    const page = createServer((_request, response) => response.end('up')).listen(0);
    await new Promise((resolve) => page.once('listening', resolve));
    try {
      startServer();
      await expect.poll(starts, { timeout: 15_000 }).toEqual(['old']);
      const { code, text } = await run('start', 'new-household', '--url', `http://127.0.0.1:${page.address().port}/`);
      expect(text).toMatch(/A family that has just moved in\s+Open {2}\/admin\s+Next/);
      expect(code).toBe(0);
      expect(label()).toBe('new');
    } finally { page.close(); }
  }, 90_000);

  it('finishes before the server starts when it was killed half way', async () => {
    const id = '20270216T221200-00000001';
    const own = `data/.demo-retake/${id}`;
    spawnSync('bash', ['tools/config/demo/render.sh', 'template', `${own}/new`], { cwd: app, env });
    put(app, {
      [`${own}/retake.json`]: JSON.stringify({ made: 'dayside-demo-retake-v1', id }),
      'data/.demo-retake/swap.json': JSON.stringify({ id, at: Date.now(), step: 'moving', out: ['household', 'label.json', 'system', 'users'], into: ['household', 'label.json', 'system', 'users'] }),
    });
    fs.mkdirSync(path.join(app, own, 'old'));
    fs.renameSync(path.join(app, 'data/household'), path.join(app, own, 'old/household'));
    startServer();
    await expect.poll(starts, { timeout: 20_000 }).toEqual(['new']);
    expect(read(app, `${own}/old/label.json`)).toEqual({ label: 'old' });
  }, 60_000);

  it('never starts the server on a folder that it cannot finish', async () => {
    put(app, { 'data/.demo-retake/swap.json': JSON.stringify({ id: '20270216T221200-0000000f', at: Date.now(), step: 'moving', out: [], into: [] }) });
    startServer();
    await new Promise((resolve) => setTimeout(resolve, 4000));
    expect(starts()).toEqual([]);
  }, 30_000);

  it('is one at a time', async () => {
    startServer();
    await expect.poll(starts, { timeout: 15_000 }).toEqual(['old']);
    const first = command('start', 'new-household');
    await expect.poll(() => fs.existsSync(path.join(app, 'data/.demo-retake/retake.lock')), { timeout: 15_000 }).toBe(true);
    expect(await run('start', 'new-household')).toMatchObject({ code: 1, text: expect.stringMatching(/Another retake is running|still being moved in/) });
    await expect.poll(starts, { timeout: 40_000 }).toEqual(['old', 'new']);
    first.child.kill();
    await first.ended;
  }, 90_000);
});

describe('what is refused leaves the demo running as it was', () => {
  const untouched = async (result, words) => {
    expect(await result).toEqual({ code: 1, text: expect.stringMatching(words) });
    expect(starts()).toEqual(['old']);
    expect(label()).toBe('old');
    expect(await answer()).toBe('old');
    expect(fs.existsSync(path.join(app, 'data/.demo-retake/swap.json'))).toBe(false);
  };
  beforeEach(async () => {
    startServer();
    await expect.poll(starts, { timeout: 15_000 }).toEqual(['old']);
    await expect.poll(answer, { timeout: 5000 }).toBe('old');
  });

  it('an unknown moment, or one that needs a program that is missing', async () => {
    await untouched(run('start', 'no-such-moment'), /no moment called/);
    // Keep ffmpeg off the path while allowing the Linux writer lock to run.
    fs.mkdirSync(path.join(app, 'bin'));
    fs.symlinkSync(process.execPath, path.join(app, 'bin/node'));
    if (process.platform === 'linux') {
      const flock = execFileSync('sh', ['-c', 'command -v flock'], { env, encoding: 'utf8' });
      fs.symlinkSync(path.resolve(flock.trim()), path.join(app, 'bin/flock'));
    }
    env = { ...env, PATH: path.join(app, 'bin') };
    await untouched(run('start', 'episode-paused'), /needs ffmpeg/);
    expect(fs.readdirSync(path.join(app, 'data/.demo-retake')).filter((name) => /^\d/.test(name))).toEqual([]);
  }, 60_000);

  it('a new household that cannot be made, or that lacks somebody', async () => {
    put(app, { 'template/household/extra.example.yml': 'name: "{{NOBODY_KNOWS}}"\n' });
    await untouched(run('start', 'new-household'), /could not be made/);
    fs.renameSync(path.join(app, 'template/household/extra.example.yml'), path.join(app, 'extra'));
    fs.renameSync(path.join(app, 'template/users/winnie'), path.join(app, 'winnie'));
    await untouched(run('start', 'new-household'), /winnie/);
  }, 60_000);

  it('a folder that is not the demo', async () => {
    put(app, { 'data/demo-seed.marker': 'dayside-demo-seed-v2\n' });
    await untouched(run('start', 'new-household'), /not the demo household/);
  }, 60_000);

  it('a recording take that has not ended, or a record that cannot be read', async () => {
    const root = path.join(app, 'recordings');
    fs.mkdirSync(root, { mode: 0o700 });
    provisionRecordingGrantFile(root);
    put(app, { 'data/system/config/system-local.docker.yml': { recording: { root } } });
    const ledger = path.join(root, 'reservations.json');
    for (const state of ['preparing', 'armed', 'recording', 'interrupted']) {
      fs.writeFileSync(ledger, JSON.stringify({ version: 1, grants: [recordingGrant('ended'), recordingGrant(state)] }));
      await untouched(run('start', 'new-household'), new RegExp(`take is ${state}`));
    }
    fs.writeFileSync(ledger, '{');
    await untouched(run('start', 'new-household'), /cannot be read/);
    fs.writeFileSync(ledger, JSON.stringify({ version: 1, grants: [{ state: 'ended' }] }));
    await untouched(run('start', 'new-household'), /cannot be read/);
    fs.writeFileSync(ledger, JSON.stringify({ version: 1, grants: [recordingGrant('ended')] }));
    const { child, ended } = command('start', 'new-household');
    await expect.poll(starts, { timeout: 40_000 }).toEqual(['old', 'new']);
    expect(read(app, 'data/system/config/system-local.docker.yml')).toEqual({ recording: { root } });
    child.kill();
    await ended;
  }, 90_000);
});

it('runs no helper while a household is being moved in, and otherwise says which process it is', async () => {
  const helper = () => spawnSync('sh', ['tools/docker/demo-bin/helper', 'demo-stand-in.mjs'], { cwd: app, env, encoding: 'utf8' });
  fs.unlinkSync(path.join(app, 'tools/config'));
  put(app, { 'tools/config/demo-stand-in.mjs': 'console.log(process.pid, process.argv[2])' });
  const [pid, folder] = helper().stdout.trim().split(' ');
  expect(folder).toBe('data');
  expect(readText(app, 'run/demo-stand-in.mjs.pid').trim()).toBe(pid);
  put(app, { 'data/.demo-retake/swap.json': '{}' });
  expect(helper()).toMatchObject({ status: 0, stdout: '' });
});

it('does not add weeks of activity to a new household, nor to one that is being moved in', async () => {
  const record = path.join(app, 'data/system/demo-seed/moment.json');
  const refreshed = async () => { await refresh(); return fs.existsSync(path.join(app, 'data/household/fitness/log')); };
  put(app, { 'data/system/demo-seed/moment.json': JSON.stringify({ moment: 'new-household', start: 'new-household' }) });
  expect(await refreshed()).toBe(false);
  fs.unlinkSync(record);
  put(app, { 'data/.demo-retake/swap.json': JSON.stringify({ id: 'x', at: Date.now(), step: 'ready' }) });
  expect(await refreshed()).toBe(false);
  fs.unlinkSync(path.join(app, 'data/.demo-retake/swap.json'));
  expect(await refreshed()).toBe(true);
}, 420_000);

it('changes nothing during a recording take, and catches up after it', async () => {
  const root = path.join(app, 'recordings');
  fs.mkdirSync(root, { mode: 0o700 });
  provisionRecordingGrantFile(root);
  put(app, { 'data/system/config/system-local.docker.yml': { recording: { root } } });
  const take = (state) => fs.writeFileSync(path.join(root, 'reservations.json'), JSON.stringify({ version: 1, grants: [recordingGrant(state)] }));
  const written = () => fs.existsSync(path.join(app, 'data/household/fitness/log'));
  for (const state of ['armed', 'recording', 'interrupted']) {
    take(state);
    expect(await run('refresh', '--media-dir=')).toEqual({ code: 0, text: expect.stringContaining(`take is ${state}`) });
    expect(written()).toBe(false);
  }
  take('ended');
  await refresh();
  expect(written()).toBe(true);
}, 420_000);

it('is part of the demo image only', () => {
  const allowed = readText(ROOT, 'tools/docker/demo.Dockerfile.dockerignore').split('\n');
  const image = readText(ROOT, 'tools/docker/demo.Dockerfile');
  expect(allowed).toEqual(expect.arrayContaining(['!tools/config', '!tools/docker/demo-bin']));
  expect(image).toMatch(/COPY tools\/docker\/demo-bin\/ .*\n.*chmod \+x .* tools\/docker\/demo-bin\/\*/);
  expect(readText(ROOT, 'tools/docker/demo-entrypoint.sh')).toMatch(/PATH="\/usr\/src\/app\/tools\/docker\/demo-bin:\$PATH" exec .*entrypoint\.sh/);
  expect(readText(ROOT, 'tools/docker/Dockerfile')).not.toMatch(/demo-bin|demo-moment|demo-household|tools\/config/);
  expect(spawnSync('git', ['check-ignore', '--no-index', 'tools/docker/demo-bin/node', 'tools/docker/demo-bin/helper', 'tools/docker/demo-bin/demo-moment'], { cwd: ROOT }).status).toBe(1);
});
