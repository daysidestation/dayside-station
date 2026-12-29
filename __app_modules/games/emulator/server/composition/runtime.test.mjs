// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createEmulatorRuntime, emulatorLibraryLinks } from './runtime.mjs';

// EV2: the runtime hands the detection's own time to the access policy.
describe('emulator runtime identity feed', () => {
  let dir;
  let detect;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-runtime-'));
    fs.mkdirSync(path.join(dir, 'emulation'));
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => logger };
    createEmulatorRuntime({
      configService: { getMediaDir: () => dir }, rootLogger: logger, ticketSecret: 'synthetic',
      eventBus: { subscribe: (_topic, handler) => { detect = handler; }, broadcast() {} },
    });
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  const saved = () => {
    const file = path.join(dir, 'emulation', '_state', 'players.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  };

  it('stores when the finger was read, not when the event arrived', () => {
    const at = Date.now() - 5 * 60_000;
    detect({ matched: true, userId: 'player_1', at });
    expect(JSON.stringify(saved())).toContain(String(at));
  });

  it('a first touch, an expired detection and one without a time open nothing', () => {
    detect({ matched: true, userId: 'player_1', confirmRequired: true, at: Date.now() });
    detect({ matched: true, userId: 'player_1', at: Date.now() - 11 * 60_000 });
    detect({ matched: true, userId: 'player_1' });
    expect(JSON.stringify(saved())).not.toContain('player_1');
  });
});

describe('emulator runtime config', () => {
  it('logs a manifest that is not valid YAML', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-runtime-'));
    try {
      fs.mkdirSync(path.join(dir, 'emulation', 'gb'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'emulation', 'gb', 'gameboy.yml'), 'games: [');
      const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => logger };
      const app = express().use(createEmulatorRuntime({
        configService: { getMediaDir: () => dir }, rootLogger: logger, ticketSecret: 'synthetic',
        eventBus: { subscribe() {}, broadcast() {} },
      }));
      await request(app).get('/library');
      expect(logger.warn).toHaveBeenCalledWith('emulator.config.file_unreadable', expect.objectContaining({ file: 'gb/gameboy.yml' }));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('emulatorLibraryLinks', () => {
  let dir;
  const file = () => path.join(dir, 'emulation', 'gb', 'gameboy.yml');
  const write = (games) => fs.writeFileSync(file(), JSON.stringify({ system: 'gb', core: { ejs_core: 'gb' }, games }));
  const logger = { warn: vi.fn() };
  const reader = () => emulatorLibraryLinks({ configService: { getMediaDir: () => dir }, logger });
  beforeEach(() => {
    vi.useFakeTimers();
    logger.warn.mockClear();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-links-'));
    fs.mkdirSync(path.dirname(file()), { recursive: true });
  });
  afterEach(() => { vi.useRealTimers(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('finds the library copy of a catalog game, and null for any other', () => {
    write([{ id: 'sample', save_mode: 'battery', save_owner: 'child-a', catalog_id: 'gb/sample-usa' }, { id: 'plain' }]);
    const link = reader();
    expect(link('gb/sample-usa')).toEqual({ system: 'gb', gameId: 'sample', saveMode: 'battery', savesHere: true, saveOwner: 'child-a' });
    expect(link('gb/other-usa')).toBeNull();
    expect(link(undefined)).toBeNull();
  });

  it('reads the manifests again after a few seconds, so an edit needs no restart, and not once per game', () => {
    write([]);
    const link = reader();
    expect(link('gb/sample-usa')).toBeNull();
    write([{ id: 'sample', catalog_id: 'gb/sample-usa' }]);
    expect(link('gb/sample-usa')).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(link('gb/sample-usa')).toMatchObject({ gameId: 'sample', savesHere: false });
  });

  it('answers null when there is no games folder', () => {
    fs.rmSync(path.join(dir, 'emulation'), { recursive: true });
    expect(reader()('gb/sample-usa')).toBeNull();
  });

  it('keeps the last links, and says so in the log, when the config cannot be read', () => {
    write([{ id: 'sample', catalog_id: 'gb/sample-usa' }]);
    const link = reader();
    expect(link('gb/sample-usa')).toMatchObject({ gameId: 'sample' });
    // A file where the folder was: the listing itself fails.
    fs.rmSync(path.join(dir, 'emulation'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'emulation'), '');
    vi.advanceTimersByTime(5000);
    expect(link('gb/sample-usa')).toMatchObject({ gameId: 'sample' });
    expect(logger.warn.mock.calls).toEqual([['emulator.library_links.unreadable', { error: expect.any(String) }]]);
  });
});
