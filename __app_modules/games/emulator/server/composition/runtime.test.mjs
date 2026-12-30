// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { deviceResolver } from '#api/middleware/deviceResolver.mjs';
import { networkTrustResolver } from '#api/middleware/networkTrustResolver.mjs';
import { admittedStationRequest, screenIdentityResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { arrivesFromHome } from '#system/http/homeArrival.mjs';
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
      }).router);
      await request(app).get('/library');
      expect(logger.warn).toHaveBeenCalledWith('emulator.config.file_unreadable', expect.objectContaining({ file: 'gb/gameboy.yml' }));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('emulator runtime and sent games', () => {
  let dir;
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => logger };
  const boot = () => createEmulatorRuntime({
    configService: { getMediaDir: () => dir }, rootLogger: logger, ticketSecret: 'synthetic', eventBus: { subscribe() {}, broadcast() {} },
    mayStartFor: (sender, player) => sender === 'adult-a' && player === 'child-a', personName: id => id.toUpperCase(), fromHome: arrivesFromHome, isPairedScreen: admittedStationRequest,
  });
  const app = (router, who) => express().use((req, _res, next) => { Object.assign(req, who); next(); }).use(router);
  beforeEach(() => {
    logger.warn.mockClear();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-sent-'));
    fs.mkdirSync(path.join(dir, 'emulation'));
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('a game sent to a screen is still open there after a restart', async () => {
    boot().sentGames.record({ sendId: 'send-1', screenId: 'office-tv', system: 'gb', gameId: 'sample', catalogId: 'gb/sample-usa', player: 'child-a', startedBy: 'adult-a', start: 'resume' });
    const office = app(boot().router, { screen: { id: 'office-tv' } });
    expect((await request(office).get('/library')).body.viewer.sent).toMatchObject({ sendId: 'send-1', player: 'child-a' });
    expect((await request(office).get('/save/gb/sample?user=child-a')).status).toBe(204);
  });

  it('a damaged file opens nothing, warns once and breaks nothing', async () => {
    fs.mkdirSync(path.join(dir, 'emulation', '_state'));
    fs.writeFileSync(path.join(dir, 'emulation', '_state', 'sent-games.json'), '{ not json');
    const office = app(boot().router, { screen: { id: 'office-tv' } });
    expect((await request(office).get('/library')).body.viewer.sent).toBeNull();
    expect(logger.warn.mock.calls.filter(([event]) => event.startsWith('emulator.sent_games'))).toHaveLength(1);
  });

  // The proxy is the peer of all of these, and every one names the television in its header.
  it.each([
    ['a screen that asks the station directly', {}, true],
    ['a screen whose public name leads to the house proxy', { 'X-Forwarded-For': '10.0.0.7', 'X-Real-IP': '10.0.0.7', 'X-Forwarded-Proto': 'https' }, true],
    ['a visitor from outside', { 'X-Forwarded-For': '203.0.113.9', 'X-Real-IP': '203.0.113.9', 'X-Forwarded-Proto': 'https' }, false],
    ['a visitor who writes a house address in front of their own', { 'X-Forwarded-For': '10.0.0.7, 203.0.113.9' }, false],
    ['a request the edge network brought, wherever it began', { 'X-Forwarded-For': '10.0.0.7', 'CF-Connecting-IP': '203.0.113.9' }, false],
  ])('%s', async (_who, headers, opens) => {
    const { router, sentGames } = boot();
    sentGames.record({ sendId: 'send-1', screenId: 'office-tv', system: 'gb', gameId: 'sample', catalogId: 'gb/sample-usa', player: 'child-a', startedBy: 'adult-a', start: 'resume' });
    const station = express().use(deviceResolver(), networkTrustResolver({ householdRoles: {} }),
      screenIdentityResolver({ isDeclaredScreen: id => id === 'office-tv' }), router);
    const ask = (method, url) => request(station)[method](url).set({ 'X-Dayside-Device': 'fleet:office-tv', ...headers });
    const { viewer } = (await ask('get', '/library')).body;
    expect(viewer.screen).toBe('office-tv');
    expect(viewer.sent?.sendId ?? null).toBe(opens ? 'send-1' : null);
    const save = await ask('put', '/save/gb/sample?user=child-a').type('application/octet-stream').send(Buffer.from([1]));
    expect(save.status).toBe(opens ? 200 : 409);
  });

  it('a signed-in person sees their own send from anywhere, and nothing of another person\'s', async () => {
    const { router, sentGames } = boot();
    const send = { system: 'gb', gameId: 'sample', catalogId: 'gb/sample-usa', player: 'child-a', start: 'new' };
    sentGames.record({ ...send, sendId: 'send-1', screenId: 'browser:one', startedBy: 'adult-a' });
    sentGames.record({ ...send, sendId: 'send-2', screenId: 'browser:two', startedBy: 'adult-b' });
    const ask = (device, url) => request(app(router, { user: { sub: 'adult-a' }, deviceId: device, deviceIdSource: 'header' }))
      .get(url).set({ 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '203.0.113.9' });
    expect((await ask('browser:one', '/library')).body.viewer.sent).toMatchObject({ sendId: 'send-1', player: 'child-a' });
    expect((await ask('browser:one', '/save/gb/sample?user=child-a')).status).toBe(204);
    expect((await ask('browser:two', '/library')).body.viewer.sent).toBeNull();
  });

  it('asks the household who may name whom', async () => {
    const { router } = boot();
    expect((await request(app(router, { user: { sub: 'adult-a' } })).get('/save/gb/sample?user=child-a')).status).toBe(204);
    expect((await request(app(router, { user: { sub: 'child-b' } })).get('/save/gb/sample?user=child-a')).status).toBe(403);
  });
});

describe('emulator runtime and whose saved game', () => {
  it('lists an old save by the household\'s own names, and leaves its files as they were', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-players-'));
    try {
      const saves = path.join(dir, 'emulation', 'gb', 'saves', 'child-a');
      fs.mkdirSync(saves, { recursive: true });
      fs.writeFileSync(path.join(saves, 'sample.srm'), 'old');
      fs.writeFileSync(path.join(dir, 'emulation', 'gb', 'gameboy.yml'), JSON.stringify({ system: 'gb', core: { ejs_core: 'gb' }, games: [{ id: 'sample', save_mode: 'battery' }] }));
      const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => logger };
      const { router } = createEmulatorRuntime({
        configService: { getMediaDir: () => dir }, rootLogger: logger, ticketSecret: 'synthetic', eventBus: { subscribe() {}, broadcast() {} },
        startableBy: id => [id, 'child-a'], personName: id => id.toUpperCase(), deviceName: async () => null,
      });
      const app = express().use((req, _res, next) => { req.user = { sub: 'adult-a' }; next(); }).use(router);
      const { body } = await request(app).get('/games/gb/sample/players').expect(200);
      expect(body.players).toEqual([expect.objectContaining({ id: 'child-a', name: 'CHILD-A', avatar: '/api/v1/static/users/child-a', mine: false, has: { save: true, moment: false } })]);
      expect(fs.existsSync(path.join(dir, 'emulation', '_checkpoints'))).toBe(false);
      expect(fs.readdirSync(saves)).toEqual(['sample.srm']);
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
