import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import request from 'supertest';
import yaml from 'js-yaml';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { SecretsHandler } from '#system/secrets/SecretsHandler.mjs';
import { YamlSecretsProvider } from '#adapters/secrets/YamlSecretsProvider.mjs';
import { EncryptedYamlSecretsProvider } from '#adapters/secrets/EncryptedYamlSecretsProvider.mjs';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { IntegrationsQueryService } from '#apps/admin/IntegrationsQueryService.mjs';
import { connectionBody, createAdminIntegrationsRouter } from '#api/v1/routers/admin/integrations.mjs';
import { CONNECTABLE_SERVICES, createServiceConnections } from './serviceConnections.mjs';
import command from '../../../tools/cli/commands/connections.mjs';
import { parseArgv } from '../../../tools/cli/_argv.mjs';

const KEY = 'canary-first-key', NEXT = 'canary-second-key', TITLE = 'Private Home Movie', EMAIL = 'canary@example.invalid';
const SERVICES = 'system/config/services.yml';
let root, kind, secretKey, station, service, origin, seen, respond, authority, logs, servers;

const at = path => join(root, path);
const text = path => existsSync(at(path)) ? readFileSync(at(path), 'utf8') : null;
const write = (path, value) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), value); };
const json = (res, body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

async function listen(handler) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

/** A station reading the same files a fresh boot reads. */
async function boot() {
  const provider = kind === 'encrypted'
    ? new EncryptedYamlSecretsProvider(root, { keyConfig: { source: 'env', var: 'TEST_KEY' }, env: { TEST_KEY: secretKey } })
    : new YamlSecretsProvider(root);
  await provider.initialize();
  const config = new ConfigService({
    system: { dataDir: root, defaultHouseholdId: 'default' },
    households: { default: { _folderName: 'household', head: 'owner', users: ['owner'] } },
    services: yaml.load(text(SERVICES) ?? '') ?? {},
  }, new SecretsHandler(provider));
  config.setLegacyCredentialHousehold('default');
  const record = level => (event, data) => logs.push([level, event, data]);
  const logger = { info: record('info'), warn: record('warn'), error: record('error') };
  const app = express().use(connectionBody).use(express.json()).use('/api/v1/admin/integrations', createAdminIntegrationsRouter({
    logger, checkAuthority: async () => authority(),
    connections: createServiceConnections({ configService: config, timeout: 1000 }),
    integrationsQueryService: new IntegrationsQueryService({
      configStore: new YamlAdminConfigStore({ dataRoot: root, configService: config }), connectable: CONNECTABLE_SERVICES, logger,
    }),
  }));
  return { config, app };
}
const call = (method, path, body) => {
  const pending = request(station.app)[method](`/api/v1/admin/integrations/${service}/connection${path}`);
  return body === undefined ? pending : pending.send(body);
};
const connect = (credential = KEY, url = origin) => call('put', '', { url, credential });

const account = (req, res) => (req.headers['x-api-key']?.startsWith('canary')
  ? json(res, { id: 'account', email: EMAIL }) : json(res, { message: 'upstream detail' }, 401));
const libraries = (req, res) => {
  if (!req.headers['x-plex-token']?.startsWith('canary')) return json(res, { message: 'upstream detail' }, 401);
  if (req.url === '/library/sections') {
    return json(res, { MediaContainer: { size: 4, Directory: [
      { type: 'movie', key: '1', title: TITLE }, { type: 'show', key: '2' }, { type: 'artist', key: '3' }, { type: 'photo', key: '4' },
    ] } });
  }
  if (req.url.startsWith('/library/sections/1/')) return json(res, { MediaContainer: { size: 1, totalSize: 9, Metadata: [{ title: TITLE }] } });
  if (req.url.startsWith('/library/sections/2/')) return json(res, { MediaContainer: { size: 0 } });
  return json(res, {}, 500);
};

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'service-connections-'));
  servers = []; seen = []; logs = []; kind = 'yaml'; secretKey = randomBytes(32).toString('base64');
  authority = () => ({ allowed: true });
  service = 'immich'; respond = account;
  origin = await listen((req, res) => { seen.push(req.url); respond(req, res); });
  station = await boot();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.map(server => { server.closeAllConnections(); return new Promise(done => server.close(done)); }));
  rmSync(root, { recursive: true, force: true });
});

describe('service connections', () => {
  it.each(['yaml', 'encrypted'])('connects, replaces and disconnects with the %s credential store', async store => {
    kind = store; station = await boot();
    expect((await call('get', '')).body).toEqual({ status: 'unconfigured', url: null, editable: true, restartRequired: false });
    expect(seen).toEqual([]);

    expect((await connect()).body).toEqual({ status: 'verified', url: origin, editable: true, restartRequired: true });
    station = await boot();
    expect(station.config.getServiceCredentials('immich')).toMatchObject({ host: origin, token: KEY });
    expect((await call('get', '')).body).toEqual({ status: 'verified', url: origin, editable: true, restartRequired: false });
    if (store === 'encrypted') expect(text('household/auth/immich.yml')).not.toContain(KEY);

    expect((await connect(NEXT)).body).toMatchObject({ status: 'verified', restartRequired: true });
    expect((await call('delete', '', { confirm: true })).body).toEqual({ status: 'unconfigured', url: null, editable: true, restartRequired: true });
    expect(text('household/auth/immich.yml')).toBeNull();
    station = await boot();
    expect(station.config.getServiceCredentials('immich')).toBeNull();
    expect((await call('get', '')).body).toMatchObject({ status: 'unconfigured', restartRequired: false });
  });

  it('keeps every other service, and the comments, in the settings file', async () => {
    write(SERVICES, '# our services\nkomga:\n  docker: http://komga:25600 # comics\n');
    write('household/auth/komga.yml', 'token: other\n');
    await connect();
    expect(yaml.load(text(SERVICES))).toEqual({ komga: { docker: 'http://komga:25600' }, immich: { default: origin } });
    await call('delete', '', { confirm: true });
    expect(text(SERVICES)).toBe('# our services\nkomga:\n  docker: http://komga:25600 # comics\n');
    expect(text('household/auth/komga.yml')).toBe('token: other\n');
  });

  it.each([
    ['a wrong key', (req, res) => json(res, { message: 'upstream detail' }, 401), 400, 'credential'],
    ['a public ping page', (req, res) => json(res, { res: 'pong' }), 400, 'url'],
    ['a web page', (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<p>upstream detail</p>'); }, 400, 'url'],
    ['a redirect', (req, res) => { res.writeHead(302, { Location: '/elsewhere' }); res.end(); }, 400, 'url'],
    ['a failing service', (req, res) => json(res, { message: 'upstream detail' }, 502), 503, 'url'],
    ['a service that never answers', () => {}, 503, 'url'],
  ])('keeps the working connection when a replacement meets %s', async (_name, handler, status, field) => {
    expect((await connect()).status).toBe(200);
    const before = [text(SERVICES), text('household/auth/immich.yml')];
    respond = handler; seen = [];
    const result = await connect(NEXT);
    expect(result.status).toBe(status);
    expect(result.body).toMatchObject({ field, error: expect.any(String) });
    expect(result.text).not.toMatch(/upstream detail|canary/);
    expect(seen).toHaveLength(1);
    expect([text(SERVICES), text('household/auth/immich.yml')]).toEqual(before);
    respond = account;
    expect((await call('get', '')).body.status).toBe('verified');
  });

  it('says when nothing listens at the saved address', async () => {
    await connect();
    await new Promise(done => { servers[0].closeAllConnections(); servers[0].close(done); });
    servers = [];
    expect((await call('get', '')).body).toMatchObject({ status: 'unavailable', url: origin });
  });

  it.each(['ftp://photos', 'http://user:pass@photos', 'http://photos/path', 'http://photos.example.com', 'http://169.254.169.254',
    'http://metadata.internal', 'http://[fe80::1]', 'photos', '', null])('refuses the address %s without a request', async url => {
    const fetch = vi.fn();
    const connections = createServiceConnections({ configService: station.config, fetch });
    await expect(connections.test('immich', { url, credential: KEY })).rejects.toMatchObject({ status: 400, field: 'url' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a stranger before any request, and an administrator who lost the role while the service answered', async () => {
    authority = () => ({ allowed: false, status: 401, code: 'login_required' });
    for (const result of [await call('get', ''), await call('post', '/test', { url: origin, credential: KEY }), await connect(), await call('delete', '', { confirm: true })]) {
      expect(result.status).toBe(401);
    }
    expect(seen).toEqual([]);
    const answers = [{ allowed: true }, { allowed: false, status: 403, code: 'forbidden' }];
    authority = () => answers.shift();
    expect((await connect()).status).toBe(403);
    expect(text(SERVICES)).toBeNull();
    expect(text('household/auth/immich.yml')).toBeNull();
  });

  it.each([
    ['several addresses', `immich:\n  docker: http://immich_server:2283\n  laptop: ${'http://10.0.0.1:2283'}\n`, 'token: by-hand\n'],
    ['extra credential fields', 'immich:\n  default: http://immich_server:2283\n', 'token: by-hand\nuser: someone\n'],
  ])('leaves a connection with %s alone', async (_name, services, auth) => {
    write(SERVICES, services); write('household/auth/immich.yml', auth);
    station = await boot();
    expect((await connect()).body.code).toBe('managed_elsewhere');
    expect((await call('delete', '', { confirm: true })).body.code).toBe('managed_elsewhere');
    expect(seen).toEqual([]);
    expect([text(SERVICES), text('household/auth/immich.yml')]).toEqual([services, auth]);
  });

  it('puts the settings back when the credential cannot be saved', async () => {
    await connect();
    const before = text(SERVICES);
    station.config.commitHouseholdAuth = () => { throw new Error('disk full'); };
    const other = await listen(account);
    expect((await connect(NEXT, other)).status).toBe(503);
    expect(text(SERVICES)).toBe(before);
    expect(station.config.getHouseholdAuth('immich', 'default')).toEqual({ token: KEY });
  });

  it('refuses when the settings changed while the service answered', async () => {
    respond = (req, res) => { write(SERVICES, 'komga:\n  docker: http://komga:25600\n'); account(req, res); };
    expect((await connect()).status).toBe(409);
    expect(yaml.load(text(SERVICES))).toEqual({ komga: { docker: 'http://komga:25600' } });
    expect(text('household/auth/immich.yml')).toBeNull();
  });

  it('tells apart Plex libraries that are found, empty and unreadable', async () => {
    service = 'plex'; respond = libraries;
    const found = { movies: 'available', tv: 'empty', music: 'unknown' };
    expect((await call('post', '/test', { url: origin, credential: KEY })).body).toEqual({ status: 'verified', url: origin, libraries: found });
    expect(text(SERVICES)).toBeNull();
    const saved = await connect();
    expect(saved.body.libraries).toEqual(found);
    expect((await call('get', '')).text).not.toMatch(/canary|Private/);
    expect(seen.join()).not.toContain('canary');
    respond = (req, res) => (req.url === '/library/sections' ? libraries(req, res) : json(res, {}, 403));
    expect((await call('post', '/test', { url: origin, credential: NEXT })).body).toMatchObject({ code: 'verification_failed', field: 'credential' });
  });

  it('never returns or logs the credential, even from a malformed request', async () => {
    const output = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = await request(station.app).put('/api/v1/admin/integrations/immich/connection')
      .set('Content-Type', 'application/json').send(`{"credential":"${KEY}" oops`);
    expect(broken.status).toBe(400);
    const replies = [broken, await connect(), await call('get', ''), await connect('has space ' + KEY),
      await request(station.app).get('/api/v1/admin/integrations'), await request(station.app).get('/api/v1/admin/integrations/plex')];
    expect(replies.map(reply => reply.text).join() + JSON.stringify(logs) + JSON.stringify(output.mock.calls)).not.toMatch(/canary/);
    expect(replies[4].body.integrations).toEqual([
      { provider: 'plex', category: 'media', url: null, hasAuth: false },
      { provider: 'immich', category: 'gallery', url: origin, hasAuth: true },
    ]);
    output.mockRestore();
  });

  it('connects, reports and disconnects from dscli with the key on standard input', async () => {
    vi.stubEnv('DSCLI_BACKEND_URL', await listen(station.app));
    const audit = [];
    const dscli = async (line, stdin = '') => {
      const out = [], parsed = parseArgv(['connections', ...line.split(' ')]);
      const stream = { write: value => out.push(value) };
      const { exitCode } = await command.run(parsed, {
        stdout: stream, stderr: stream, stdin: Readable.from([stdin]), fetch: globalThis.fetch,
        allowWrite: parsed.flags['allow-write'] === true, getWriteAuditor: async () => ({ log: async entry => audit.push(entry) }),
      });
      return { exitCode, text: out.join('') };
    };
    const runs = [
      await dscli('status immich'),
      await dscli(`test immich --url ${origin}`, KEY + '\n'),
      await dscli(`connect immich --url ${origin}`, KEY),
      await dscli(`connect immich --url ${origin} --allow-write`),
      await dscli(`connect immich ${KEY} --url ${origin} --allow-write`),
      await dscli(`connect immich --url ${origin} --allow-write`, KEY + '\n'),
      await dscli('status immich'),
      await dscli(`connect immich --url ${origin} --allow-write`, 'wrong\n'),
      await dscli('disconnect immich --allow-write'),
    ];
    expect(runs.map(run => run.exitCode)).toEqual([0, 0, 2, 2, 2, 0, 0, 1, 0]);
    expect(JSON.parse(runs[6].text)).toMatchObject({ status: 'verified', url: origin });
    expect(runs.map(run => run.text).join() + JSON.stringify(audit)).not.toMatch(/canary/);
    expect(audit.map(entry => entry.action)).toEqual(['connect', 'disconnect']);
    expect(text('household/auth/immich.yml')).toBeNull();
  });
});
