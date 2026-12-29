import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  copyFileExclusive, openFileExclusive, saveYamlToPathAtomic, writeBinaryExclusive, writeFileAtomic, writeFileExclusive,
} from './FileIO.mjs';

const FILE_IO = new URL('./FileIO.mjs', import.meta.url).href;

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fileio-exclusive-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('exclusive create and staged replacement (SD04.4)', () => {
  it('an exclusive create refuses an existing target and leaves its bytes alone', () => {
    const target = path.join(dir, 'claim.json');
    const source = path.join(dir, 'source.json');
    fs.writeFileSync(target, 'first');
    fs.writeFileSync(source, 'second');
    for (const create of [
      () => writeFileExclusive(target, 'second'),
      () => writeBinaryExclusive(target, Buffer.from('second')),
      () => writeBinaryExclusive(target, Buffer.from('second'), { durable: true }),
      () => copyFileExclusive(source, target),
      () => openFileExclusive(target),
    ]) {
      expect(create).toThrow(expect.objectContaining({ code: 'EEXIST' }));
      expect(fs.readFileSync(target, 'utf8')).toBe('first');
    }
  });

  it.each([
    ['text', 'writeFileAtomic', "'new'"],
    ['YAML', 'saveYamlToPathAtomic', "{ value: 'new' }"],
    ['binary', 'writeBinaryAtomic', "Buffer.from('new')"],
  ])('a process killed after staging %s leaves the old document whole, and the next write works', (_kind, writer, content) => {
    const target = path.join(dir, 'state.yml');
    fs.writeFileSync(target, 'value: old\n');
    // The child dies at the rename: everything is staged and nothing is published.
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import fs from 'node:fs';
      fs.renameSync = () => process.kill(process.pid, 'SIGKILL');
      const io = await import(${JSON.stringify(FILE_IO)});
      io.${writer}(${JSON.stringify(target)}, ${content});
    `], { encoding: 'utf8' });
    expect(child.signal, child.stderr).toBe('SIGKILL');
    expect(fs.readFileSync(target, 'utf8')).toBe('value: old\n');
    expect(fs.readdirSync(dir).filter(name => name.startsWith('state.yml.tmp-'))).toHaveLength(1);

    saveYamlToPathAtomic(target, { value: 'next' });
    expect(fs.readFileSync(target, 'utf8')).toBe('value: next\n');
    writeFileAtomic(target, 'value: last\n');
    expect(fs.readFileSync(target, 'utf8')).toBe('value: last\n');
  });

  it('gives a claim that several processes race for to exactly one of them', async () => {
    const claims = path.join(dir, 'claims');
    const ROUNDS = 25;
    const contenders = ['a', 'b', 'c'].map((name) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', `
        const io = await import(${JSON.stringify(FILE_IO)});
        process.stdout.write('ready\\n');
        await new Promise(resolve => process.stdin.once('data', resolve));
        const won = [];
        for (let round = 0; round < ${ROUNDS}; round += 1) {
          try { io.writeFileExclusive(${JSON.stringify(claims)} + '/' + round, ${JSON.stringify(name)}); won.push(round); }
          catch (error) { if (error.code !== 'EEXIST') throw error; }
        }
        process.stdout.write(JSON.stringify(won) + '\\n');
        process.exit(0);
      `], { stdio: ['pipe', 'pipe', 'inherit'] });
      const lines = [];
      let notify = () => {};
      child.stdout.on('data', (chunk) => { lines.push(...String(chunk).split('\n').filter(Boolean)); notify(); });
      const line = (index) => new Promise((resolve, reject) => {
        notify = () => { if (lines.length > index) resolve(lines[index]); };
        child.once('error', reject);
        notify();
      });
      return { name, child, line };
    });
    await Promise.all(contenders.map(({ line }) => line(0)));
    for (const { child } of contenders) child.stdin.write('go\n');
    const wins = await Promise.all(contenders.map(async ({ name, line }) => ({ name, rounds: JSON.parse(await line(1)) })));

    expect(wins.flatMap(({ rounds }) => rounds).sort((x, y) => x - y)).toEqual(Array.from({ length: ROUNDS }, (_, i) => i));
    for (const { name, rounds } of wins) {
      for (const round of rounds) expect(fs.readFileSync(path.join(claims, String(round)), 'utf8')).toBe(name);
    }
  }, 60_000);
});
