import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileArtShapeStore } from './FileArtShapeStore.mjs';

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('FileArtShapeStore', () => {
  it('keeps shapes across a restart, and never the address itself', async () => {
    const file = path.join(dir, 'cache', 'art-shapes.json');
    const store = new FileArtShapeStore({ file, saveDelayMs: 5 });
    await store.ready;
    store.set('https://pictures.example/a?access_key=hidden', 'tall');
    store.flush();
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/hidden|pictures/);
    const again = new FileArtShapeStore({ file });
    await again.ready;
    expect(again.get('https://pictures.example/a?access_key=hidden')).toBe('tall');
    expect(again.get('/other')).toBeUndefined();
  });

  it('starts empty over a missing or broken file, and keeps no more than its limit', async () => {
    const file = path.join(dir, 'art-shapes.json');
    fs.writeFileSync(file, '{broken');
    const store = new FileArtShapeStore({ file, max: 2, saveDelayMs: 5 });
    await store.ready;
    for (const url of ['/a', '/b', '/c']) store.set(url, 'square');
    store.flush();
    expect([store.get('/a'), store.get('/b'), store.get('/c')]).toEqual([undefined, 'square', 'square']);
  });
});
