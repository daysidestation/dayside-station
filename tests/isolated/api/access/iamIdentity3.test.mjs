// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { signToken } from '#system/auth/jwt.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { createEntropyRouter } from '#api/v1/routers/entropy.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createScopedAuthRuntime } from '#composition/access/scopedAuth.mjs';
import { householdResolver } from '#api/middleware/householdResolver.mjs';
import { resolveHousehold } from '#domains/access/services/HouseholdResolution.mjs';

describe('Bind requests and storage', () => {
  let root, runtime, dataService;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dayside-scope-'));
    const configService = {
      getDataDir: () => root, getDefaultHouseholdId: () => 'a',
      getAllHouseholdIds: () => ['a', 'b'], getHouseholdUsers: id => [id + '-sam'],
      householdExists: id => ['a', 'b'].includes(id),
      getHouseholdPath: (path, id) => join(root, 'home-' + id, path),
    };
    dataService = new DataService({ configService });
    for (const id of ['a', 'b']) {
      dataService.user.write('profile', { username: 'sam', birthyear: 1980, household_id: id }, id + '-sam');
      dataService.user.write('auth/login', { password_hash: 'old' }, id + '-sam');
    }
    runtime = createScopedAuthRuntime({ configService, dataService, enabledHouseholds: ['a','b'] });
    runtime.registry.commitHomes(runtime.registry.previewHomes().digest);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('rejects unknown origins and ownership overrides before private reads', () => {
    const resolve = householdResolver({
      domainConfig: { domain_mapping: { 'a.example': 'a' } },
      configuredHouseholds: ['a', 'b'], resolveHousehold,
      householdContext: { resolve: () => 'a', exists: () => true, household: id => ({ id }) },
    });
    let privateReads = 0;
    function request(host, body, origin) {
      const result = {};
      const res = { status(code) { result.status = code; return this; }, json() {} };
      resolve({ headers: { host, origin }, body }, res, () => privateReads++);
      return result;
    }
    const unknown = request('unknown.example');
    const foreign = request('a.example', { ownerId: 'b' });
    expect([unknown.status, foreign.status, privateReads]).toEqual([404,404,0]);
    expect(request('a.example', {}, 'https://b.example').status).toBe(404);
    request('a.example');
    expect(privateReads).toBe(1);
  });

  it('requires trusted service credentials and retires fallback on enrollment', () => {
    let enrolled = false;
    const options = {
      domainConfig: {}, configuredHouseholds: ['a'], resolveHousehold, enrolled: () => enrolled,
      householdContext: { resolve: () => 'a', exists: () => true, household: id => ({ id }) },
    };
    const req = { headers: { host: 'unknown.example' } };
    const next = vi.fn();
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const resolve = householdResolver(options);
    resolve(req, res, next);
    enrolled = true;
    resolve(req, res, next);
    const service = credentialHouseholdId => householdResolver({
      ...options, resolveTrustedIngress: () => ({ ingressKind: 'service', credentialHouseholdId }),
    })(req, res, next);
    service(null);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status.mock.calls).toEqual([[404], [404]]);
    service('a');
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('binds verified people to their own files and cache entries', () => {
    const scope = runtime.resolveScope({ origin: 'a', actorId: 'a-sam', resource: { ownerId: 'a' } });
    expect(scope).toEqual({ homeId: 'a', actingId: 'a', ownerId: 'a', personId: 'a-sam' });
    expect(() => runtime.resolveScope({ origin: 'b', actorId: 'a-sam' })).toThrow();
    expect(() => runtime.resolveScope({ actorId: 'a-sam' })).toThrow();
    expect(() => runtime.resolveScope({ origin: 'a', actorId: 'a-sam', resource: { ownerId: 'b' } })).toThrow();
    const stores = ['a','b'].map(id => runtime.personData.forStorageKey(id, id + '-sam'));
    stores.forEach((store, i) => store.write('private/file', { sentinel: i }));
    expect(stores.map(store => store.read('private/file').sentinel)).toEqual([0,1]);
    expect(new Set(stores.map(store => store.cacheKey('private/file'))).size).toBe(2);
    expect(() => runtime.personData.forStorageKey('a','b-sam')).toThrow();
  });

  function server({ enrolled = () => true, scoped = false, service } = {}) {
    const app = express();
    const secret = randomUUID();
    const jwtConfig = { issuer: 'test', algorithm: 'HS256' };
    dataService.system.write('config/auth', { jwt: { ...jwtConfig, secret } });
    app.use(householdResolver({
      domainConfig: { domain_mapping: { 'a.example': 'a', 'b.example': 'b' } },
      configuredHouseholds: scoped ? ['a','b'] : ['a'], enrolled, resolveHousehold,
      householdContext: { resolve: () => 'a', exists: () => true, household: id => ({ id }) },
    }));
    app.use(tokenResolver({
      jwtSecret: secret, jwtConfig, sessionStore: runtime.sessionStore,
      scopedSessions: scoped ? runtime.tokenOptions : null,
    }));
    app.get('/identity', (req, res) => res.sendStatus(req.user ? 200 : 401));
    app.use('/entropy', createEntropyRouter({
      entropyService: service, personalStorage: runtime.personalStorage,
      principalResolver: { resolve: () => 'head' }, logger: {},
    }));
    const sign = payload => 'Bearer ' + signToken(payload, secret, { ...jwtConfig, expiresIn: 60 });
    function session(hid) {
      const { accountId, personId } = runtime.directory.forLogin(hid, 'sam');
      const { id } = runtime.sessionStore.create({
        username: 'sam', householdId: hid, accountId,
        credentialRevision: runtime.tokenOptions.credentialRevision(accountId),
      });
      return sign({ aid: accountId, sub: personId, hid, sid: id });
    }
    return { app, sign, session };
  }

  it('enforces configured single-home hosts and retires unbound legacy tokens at enrollment', async () => {
    let enrolled = false;
    const { app, sign } = server({ enrolled: () => enrolled });
    const get = host => request(app).get('/identity').set('Host', host)
      .set('Authorization', sign({ sub: 'a-sam' }));
    await get('unknown.example').expect(404);
    await get('a.example').expect(200);
    enrolled = true;
    await get('a.example').expect(401);
  });

  it('reads entropy only through a live session in its own home and separates identical cached responses', async () => {
    const service = { getSourceEntropy: vi.fn(async username => {
      return dataService.user.readStrict('metric', username);
    }) };
    const { app, session } = server({ scoped: true, service });
    const a = session('a');
    const b = session('b');
    const read = (id, token, suffix = '') => request(app).get('/entropy/metric' + suffix)
      .set('Host', id + '.example').set('Authorization', token);
    await read('a', b).expect(401);
    await read('a', a, '?username=b-sam').expect(404);
    expect(service.getSourceEntropy).not.toHaveBeenCalled();
    for (const id of ['a','b']) dataService.user.write('metric', { source: 'metric', value: 7 }, id + '-sam');
    const first = await read('a', a).expect(200);
    expect(first.body.value).toBe(7);
    expect(first.headers.etag).toBeTruthy();
    const second = await read('b', b).set('If-None-Match', first.headers.etag).expect(200);
    expect(second.headers.etag).not.toEqual(first.headers.etag);
    expect(service.getSourceEntropy.mock.calls.map(([user]) => user)).toEqual(['a-sam','b-sam']);
  });
});
