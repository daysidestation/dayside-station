// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeBinaryAtomic, deleteFileStrict } from './FileIO.mjs';
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'durable-binary-')); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { force: true, recursive: true }); });
// Match the open descriptor to its published path even across rename or a
// symlinked temp directory. This also works on hosts without Linux procfs.
function fileIdentity({ dev, ino }) {
  return `${dev}:${ino}`;
}

function recordFlushes() {
  const synced = new Set();
  const sync = fs.fsyncSync;
  vi.spyOn(fs, 'fsyncSync').mockImplementation(fd => {
    const identity = fileIdentity(fs.fstatSync(fd, { bigint: true }));
    sync(fd);
    synced.add(identity);
  });
  return target => expect(synced, target).toContain(fileIdentity(fs.statSync(target, { bigint: true })));
}

describe('durable binary publication', () => {
  it('creates private transaction files and directories with restrictive permissions', () => {
    const target=path.join(root,'private','backup.bin');
    writeBinaryAtomic(target,Buffer.from('private'),{durable:true,mode:0o600,directoryMode:0o700});
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(target)).mode & 0o777).toBe(0o700);
  });
  it('flushes the parent after durable retirement', () => {
    const target = path.join(root, 'retired');
    fs.writeFileSync(target, 'old');
    const expectFlushed = recordFlushes();
    deleteFileStrict(target, { durable: true });
    expect(fs.existsSync(target)).toBe(false);
    expectFlushed(root);
  });
  it('flushes newly created ancestor directory entries as well as file contents', () => {
    const expectFlushed = recordFlushes();
    const target = path.join(root, 'new-game', 'blobs', 'artifact.bin');
    writeBinaryAtomic(target, Buffer.from('progress'), { durable: true });
    expect(fs.readFileSync(target, 'utf8')).toBe('progress');
    expectFlushed(target);
    expectFlushed(root);
    expectFlushed(path.join(root, 'new-game'));
    expectFlushed(path.join(root, 'new-game', 'blobs'));
  });
  it('preserves the previous published bytes when flushing staged contents fails', () => {
    const target = path.join(root, 'head.json');
    fs.writeFileSync(target, 'previous');
    vi.spyOn(fs, 'fsyncSync').mockImplementation(() => { throw Object.assign(new Error('disk error'), { code: 'EIO' }); });
    expect(() => writeBinaryAtomic(target, Buffer.from('new'), { durable: true })).toThrow('disk error');
    expect(fs.readFileSync(target, 'utf8')).toBe('previous');
    expect(fs.readdirSync(root)).toEqual(['head.json']);
  });
});
