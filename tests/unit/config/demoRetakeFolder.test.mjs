import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cancel, checkAccounts, finishRetake, holdLock, isPending, openDemo, openMedia, tidy } from '../../../tools/config/demo/retakeFolder.mjs';
import { MARKER, put, read, smallDemo } from '../../_lib/demoRetake.mjs';

const MODULE = fileURLToPath(new URL('../../../tools/config/demo/retakeFolder.mjs', import.meta.url));
let demo;
const log = [];
const finish = (more) => finishRetake(demo.dataDir, { runDir: demo.runDir, log: (line) => log.push(line), ...more });

beforeEach(() => { log.length = 0; demo = smallDemo(); });
afterEach(() => demo.dispose());

describe('which folders a retake touches', () => {
  it('refuses a data folder without the exact marker, or with a link in its place', () => {
    fs.writeFileSync(path.join(demo.dataDir, 'demo-seed.marker'), 'dayside-demo-seed-v1');
    expect(() => openDemo(demo.dataDir)).toThrow(/not the demo/);
    fs.renameSync(path.join(demo.dataDir, 'demo-seed.marker'), path.join(demo.work, 'elsewhere'));
    fs.writeFileSync(path.join(demo.work, 'elsewhere'), MARKER);
    fs.symlinkSync(path.join(demo.work, 'elsewhere'), path.join(demo.dataDir, 'demo-seed.marker'));
    expect(() => openDemo(demo.dataDir)).toThrow(/not the demo/);
    expect(() => openDemo(path.join(demo.work, 'nowhere'))).toThrow(/no data folder/);
  });

  it('follows a link to the data folder first, and refuses a linked retake folder', () => {
    fs.symlinkSync(demo.dataDir, path.join(demo.work, 'link'));
    expect(openDemo(path.join(demo.work, 'link')).dataDir).toBe(demo.dataDir);
    fs.renameSync(demo.demo.room, path.join(demo.work, 'room'));
    fs.symlinkSync(path.join(demo.work, 'room'), demo.demo.room);
    expect(() => openDemo(demo.dataDir)).toThrow(/not a folder of ours/);
  });

  it('refuses media that shares the data folder, or that a link leads out of', () => {
    expect(() => openMedia(demo.work, demo.demo)).toThrow(/apart/);
    expect(() => openMedia(path.join(demo.dataDir, 'media'), demo.demo)).toThrow(/apart/);
    const media = path.join(demo.work, 'media');
    put(media, { 'video/a.mp4': 'film' });
    fs.symlinkSync(path.join(media, 'video'), path.join(media, 'films'));
    expect(openMedia(media, demo.demo)).toBe(media);
    fs.symlinkSync(demo.work, path.join(media, 'out'));
    expect(() => openMedia(media, demo.demo)).toThrow(/leads out/);
  });

  it('refuses a demo with separate accounts, which it could not keep', () => {
    expect(() => checkAccounts(demo.demo)).not.toThrow();
    put(demo.dataDir, { 'system/config/auth.yml': { iam: { mode: 'enforce' } } });
    expect(() => checkAccounts(demo.demo)).toThrow(/separate accounts/);
  });
});

describe('moving a household in', () => {
  it('keeps the operator and how the station signs people in, and nobody else\'s account or session', async () => {
    put(demo.dataDir, {
      'system/config/system.yml': { which: 'old', recording: { root: '/recordings', roomId: 'garage' } },
      'system/config/system-local.docker.yml': { recording: { mode: 'record' } },
    });
    const { id, folder } = demo.prepare();
    expect(await finish()).toBe(id);
    expect(demo.inPlace()).toBe('new');
    expect(read(demo.dataDir, 'users/olive/account/login.yml')).toMatchObject({ password_hash: 'olive-hash', last_login: 'then', invite_token: null });
    expect(read(demo.dataDir, 'users/popeye/account/login.yml')).toEqual({ password_hash: null });
    expect(read(demo.dataDir, 'system/config/auth.yml')).toEqual({ jwt: { secret: 'old-secret' } });
    expect(read(demo.dataDir, 'system/state/auth-sessions.yml')).toEqual({ sessions: [{ id: 'a', username: 'olive' }] });
    expect(read(demo.dataDir, 'system/config/system.yml')).toMatchObject({ which: 'new', recording: { roomId: 'garage' } });
    expect(read(demo.dataDir, 'system/config/system-local.docker.yml')).toEqual({ recording: { mode: 'record' } });
    // The old household is complete beside it.
    expect(read(folder, 'old/only-old/file.yml')).toEqual({ which: 'old' });
    expect(read(folder, 'old/users/popeye/account/login.yml')).toEqual({ password_hash: 'visitor-hash' });
    expect(await finish()).toBeNull();
  });

  it('starts the old household when the operator\'s account cannot be carried over', async () => {
    fs.renameSync(path.join(demo.dataDir, 'users/olive'), path.join(demo.work, 'olive'));
    fs.symlinkSync(path.join(demo.work, 'olive'), path.join(demo.dataDir, 'users/olive'));
    demo.prepare();
    expect(await finish()).toBeNull();
    expect(demo.inPlace()).toBe('old');
    expect(log.join()).toMatch(/called off.*link/);
  });

  it('puts everything back when a move fails, whichever one it is', async () => {
    for (let failing = 1; ; failing += 1) {
      demo.dispose(); demo = smallDemo(); demo.prepare();
      let moves = 0;
      const id = await finish({ rename: (from, to) => { moves += 1; if (moves === failing) throw new Error('disk trouble'); fs.renameSync(from, to); } });
      expect(demo.inPlace(), `move ${failing}`).toBe(id ? 'new' : 'old');
      if (id) { expect(failing).toBeGreaterThan(8); break; }
      expect(read(demo.dataDir, 'users/popeye/account/login.yml')).toEqual({ password_hash: 'visitor-hash' });
      expect(isPending(demo.demo)).toBe(false);
    }
  });

  it('is finished by the next start when it is killed, before or after any of its moves', async () => {
    const seen = new Set();
    for (let step = 0; ; step += 1) {
      demo.dispose(); demo = smallDemo(); demo.prepare();
      const { signal } = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs';
        import { finishRetake } from ${JSON.stringify(MODULE)};
        let left = ${step};
        const stop = () => { if (left === 0) process.kill(process.pid, 'SIGKILL'); left -= 1; };
        await finishRetake(${JSON.stringify(demo.dataDir)}, { runDir: ${JSON.stringify(demo.runDir)}, rename(from, to) { stop(); fs.renameSync(from, to); stop(); } });
      `]);
      seen.add(demo.inPlace() === 'missing' ? 'mixed' : demo.inPlace());
      if (signal) expect(isPending(demo.demo)).toBe(true);
      await finish();
      expect(demo.inPlace(), `step ${step}`).toBe('new');
      expect(read(demo.dataDir, 'users/olive/account/login.yml').password_hash).toBe('olive-hash');
      if (!signal) break;
    }
    expect(seen).toEqual(new Set(['old', 'mixed', 'new']));
  }, 60_000);

  it('never starts on a mix: a failure that cannot be put back is an error, and the next start finishes', async () => {
    demo.prepare();
    let moves = 0;
    await expect(finish({ rename: (from, to) => { moves += 1; if (moves > 3) throw new Error('disk trouble'); fs.renameSync(from, to); } })).rejects.toThrow('disk trouble');
    expect(isPending(demo.demo)).toBe(true);
    await finish();
    expect(demo.inPlace()).toBe('new');
  });

  it('sets aside what something wrote into the gap', async () => {
    const late = () => put(demo.dataDir, { 'household/late.yml': { late: true } });
    const { folder } = demo.prepare('20270216T221200-00000001');
    await finish({ rename: (from, to) => { fs.renameSync(from, to); if (to.endsWith('old/household')) late(); } });
    expect(demo.inPlace()).toBe('new');
    expect(fs.existsSync(path.join(demo.dataDir, 'household/late.yml'))).toBe(false);
    expect(fs.readdirSync(path.join(folder, 'stray'))).toHaveLength(1);

    // Written in the last instant, it stops the move, and the household that was there comes back whole.
    demo.dispose(); demo = smallDemo(); demo.prepare();
    let once = true;
    await finish({ rename: (from, to) => { if (once && from.endsWith('new/household')) { once = false; late(); } fs.renameSync(from, to); } });
    expect(demo.inPlace()).toBe('old');
    expect(fs.existsSync(path.join(demo.dataDir, 'household/late.yml'))).toBe(false);
  });

  it('starts the old household when the prepared one is gone or is not one a retake made', async () => {
    const { folder } = demo.prepare();
    fs.renameSync(folder, path.join(demo.work, 'gone'));
    expect(await finish()).toBeNull();
    expect(demo.inPlace()).toBe('old');
    expect(isPending(demo.demo)).toBe(false);
  });

  it('leaves the old household when the generator does not finish writing', async () => {
    for (const file of ['demo-seed.lock', '.demo-retake/refresh.lock']) {
      const lock = await holdLock(path.join(demo.dataDir, file));
      demo.prepare(`20270216T221200-0000000${file.length % 10}`);
      expect(await finish({ lockWaitMs: 100 })).toBeNull();
      expect(demo.inPlace()).toBe('old');
      await lock.release();
    }
  });

  it('stops a helper before it moves anything, and only the program it expects', async () => {
    const program = (name) => {
      put(demo.work, { [name]: 'setInterval(() => {}, 1000)' });
      const child = spawn(process.execPath, [path.join(demo.work, name)]);
      return { child, ended: new Promise((resolve) => child.once('exit', (_code, signal) => resolve(signal))) };
    };
    const [helper, other] = [program('demo-cameras.mjs'), program('someone-else.mjs')];
    try {
      put(demo.runDir, { 'demo-cameras.mjs.pid': `${helper.child.pid}\n`, 'demo-feed-server.mjs.pid': `${other.child.pid}\n` });
      demo.prepare();
      let runningThen;
      await finish({ helpers: ['demo-cameras.mjs', 'demo-feed-server.mjs', 'demo-printer.mjs'], rename: (from, to) => { runningThen ??= helper.child.signalCode; fs.renameSync(from, to); } });
      expect(await helper.ended).toBe('SIGTERM');
      expect(other.child.signalCode).toBeNull();
      expect(demo.inPlace()).toBe('new');
    } finally { helper.child.kill('SIGKILL'); other.child.kill('SIGKILL'); }
  });

  it('forgets a retake whose command died before it stopped the server', () => {
    demo.prepare('20270216T221200-00000001', Date.now() - 11 * 60_000);
    expect(isPending(demo.demo)).toBe(false);
    demo.prepare('20270216T221300-00000002');
    expect(isPending(demo.demo)).toBe(true);
    cancel(demo.demo);
    expect(isPending(demo.demo)).toBe(false);
  });
});

it('keeps the last replaced household, and removes only older folders it made itself', async () => {
  const ids = ['20270216T100000-00000001', '20270216T110000-00000002', '20270216T120000-00000003'];
  for (const id of ids.slice(0, 2)) { demo.prepare(id); await finish(); }
  demo.prepare(ids[2]);
  cancel(demo.demo);
  const { room } = demo.demo;
  put(room, { 'holiday-photos/a.yml': 'mine', '20270101T000000-0000000a/b.yml': 'also mine' });
  put(demo.work, { 'outside/retake.json': JSON.stringify({ made: 'dayside-demo-retake-v1', id: '20270101T000000-0000000b' }) });
  fs.symlinkSync(path.join(demo.work, 'outside'), path.join(room, '20270101T000000-0000000b'));
  tidy(demo.demo);
  expect(fs.readdirSync(room).filter((name) => !name.endsWith('.lock')).sort()).toEqual(['20270101T000000-0000000a', '20270101T000000-0000000b', ids[1], 'holiday-photos']);
  expect(fs.existsSync(path.join(demo.work, 'outside/retake.json'))).toBe(true);
});
