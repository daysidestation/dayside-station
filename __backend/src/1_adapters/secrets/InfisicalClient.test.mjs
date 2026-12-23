import { describe, it, expect } from 'vitest';
import { InfisicalClient, InfisicalError } from './InfisicalClient.mjs';

const DOMAIN = 'https://secrets.example.test';
const SECRET_VALUE = 'value-that-must-never-leak-0123456789';

function jsonRes(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** Fake fetch: routes by "METHOD path" (query stripped); records every call. */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, auth: init.headers?.Authorization });
    if (u.pathname === '/api/v1/auth/universal-auth/login') return jsonRes(200, { accessToken: `tok${calls.length}` });
    const handler = routes[`${method} ${u.pathname}`];
    if (!handler) return jsonRes(404, { message: 'not found' });
    return handler({ body, calls });
  };
  return { fn, calls };
}

function client(fetch) {
  return new InfisicalClient({ domain: DOMAIN, clientId: 'cid', clientSecret: 'client-secret-xyz', projectId: 'proj', environment: 'prod', fetch });
}

describe('InfisicalClient.listSecrets', () => {
  it('lists a folder through v3 raw', async () => {
    const { fn, calls } = fakeFetch({
      'GET /api/v3/secrets/raw': () => jsonRes(200, { secrets: [{ secretKey: 'plex__token', secretValue: 'a' }, { secretKey: 'x', secretValue: 'b' }] }),
    });
    const out = await client(fn).listSecrets({ path: '/household' });
    expect(out).toEqual([{ name: 'plex__token', value: 'a' }, { name: 'x', value: 'b' }]);
    const list = calls.find((c) => c.path === '/api/v3/secrets/raw');
    expect(list.query).toMatchObject({ workspaceId: 'proj', environment: 'prod', secretPath: '/household' });
  });

  it('falls back to v4 on 404', async () => {
    const { fn } = fakeFetch({
      'GET /api/v4/secrets': () => jsonRes(200, { secrets: [{ secretKey: 'k', secretValue: 'v' }] }),
    });
    expect(await client(fn).listSecrets({ path: '/system' })).toEqual([{ name: 'k', value: 'v' }]);
  });

  it('a 401 on a token from an earlier login logs in again once and retries', async () => {
    let n = 0;
    const { fn, calls } = fakeFetch({
      'GET /api/v3/secrets/raw': () => (n++ === 1 ? jsonRes(401, {}) : jsonRes(200, { secrets: [] })),
    });
    const c = client(fn);
    await c.listSecrets({ path: '/system' });
    await c.listSecrets({ path: '/system' });
    expect(calls.filter((x) => x.path.endsWith('/universal-auth/login'))).toHaveLength(2);
  });
});

describe('InfisicalClient writes', () => {
  it('a 403 on a token from an earlier login logs in again, so a write is not lost', async () => {
    let logins = 0;
    const live = (init) => init.headers.Authorization === 'Bearer t2';
    const expired = () => jsonRes(403, { message: 'Your token has expired. Please re-authenticate.' });
    const fn = async (url, init = {}) => {
      if (String(url).endsWith('/universal-auth/login')) return jsonRes(200, { accessToken: `t${++logins}` });
      if (init.method === 'PATCH') return live(init) ? jsonRes(200, {}) : expired();
      return jsonRes(200, { secrets: [] });
    };
    const client = new InfisicalClient({ domain: 'https://secrets.example.net', clientId: 'id', clientSecret: 'synthetic', projectId: 'p', fetch: fn });
    await client.listSecrets({ path: '/system' });
    await client.upsertSecret({ path: '/system', name: 'a', value: 'b' });
    expect(logins).toBe(2);
  });

  it('a 403 that outlives a new login is reported, after one retry', async () => {
    let logins = 0;
    const fn = async (url, init = {}) => {
      if (String(url).endsWith('/universal-auth/login')) return jsonRes(200, { accessToken: `t${++logins}` });
      return init.method === 'PATCH' ? jsonRes(403, { message: 'no' }) : jsonRes(200, { secrets: [] });
    };
    const client = new InfisicalClient({ domain: 'https://secrets.example.net', clientId: 'id', clientSecret: 'synthetic', projectId: 'p', fetch: fn });
    await client.listSecrets({ path: '/system' });
    await expect(client.upsertSecret({ path: '/system', name: 'a', value: 'b' })).rejects.toMatchObject({ status: 403 });
    expect(logins).toBe(2);
  });

  it('upsertSecret PATCHes, then POSTs when the secret does not exist', async () => {
    const { fn, calls } = fakeFetch({
      'PATCH /api/v3/secrets/raw/strava__refresh': () => jsonRes(404, { message: 'Secret not found' }),
      'POST /api/v3/secrets/raw/strava__refresh': () => jsonRes(200, { secret: {} }),
    });
    await client(fn).upsertSecret({ path: '/user_alice', name: 'strava__refresh', value: SECRET_VALUE });
    const writes = calls.filter((c) => c.method !== 'GET' && !c.path.includes('/auth/'));
    expect(writes.map((c) => c.method)).toEqual(['PATCH', 'POST']);
    expect(writes[1].body).toEqual({ workspaceId: 'proj', environment: 'prod', secretPath: '/user_alice', secretValue: SECRET_VALUE, type: 'shared' });
  });

  it('upsertSecret does not POST when PATCH succeeds', async () => {
    const { fn, calls } = fakeFetch({ 'PATCH /api/v3/secrets/raw/a__b': () => jsonRes(200, { secret: {} }) });
    await client(fn).upsertSecret({ path: '/system', name: 'a__b', value: 'v' });
    expect(calls.filter((c) => c.method === 'POST' && !c.path.includes('/auth/'))).toHaveLength(0);
  });

  it('a failed write error never carries the value', async () => {
    const { fn } = fakeFetch({
      'PATCH /api/v3/secrets/raw/a__b': () => jsonRes(500, { message: `boom ${SECRET_VALUE}` }),
    });
    const err = await client(fn).upsertSecret({ path: '/system', name: 'a__b', value: SECRET_VALUE }).catch((e) => e);
    expect(err).toBeInstanceOf(InfisicalError);
    expect(err.message).not.toContain(SECRET_VALUE);
    expect(err.status).toBe(500);
  });

  it('a failed write never echoes a short value either', async () => {
    const { fn } = fakeFetch({
      'PATCH /api/v3/secrets/raw/a__b': () => jsonRes(400, { message: 'bad value hunter2pw' }),
    });
    const err = await client(fn).upsertSecret({ path: '/system', name: 'a__b', value: 'hunter2pw' }).catch((e) => e);
    expect(err.message).not.toContain('hunter2pw');
  });

  it('deleteSecret treats 404 as success', async () => {
    const { fn, calls } = fakeFetch({ 'DELETE /api/v3/secrets/raw/gone': () => jsonRes(404, {}) });
    await expect(client(fn).deleteSecret({ path: '/system', name: 'gone' })).resolves.toBeUndefined();
    const del = calls.find((c) => c.method === 'DELETE');
    expect(del.body).toEqual({ workspaceId: 'proj', environment: 'prod', secretPath: '/system', type: 'shared' });
  });
});

describe('InfisicalClient.listFolders', () => {
  it('returns folder names under a path', async () => {
    const { fn, calls } = fakeFetch({
      'GET /api/v1/folders': () => jsonRes(200, { folders: [{ name: 'system' }, { name: 'household' }, { name: 'user_alice' }] }),
    });
    expect(await client(fn).listFolders()).toEqual(['system', 'household', 'user_alice']);
    expect(calls.find((c) => c.path === '/api/v1/folders').query).toMatchObject({ workspaceId: 'proj', environment: 'prod', path: '/' });
  });
});

describe('InfisicalClient error redaction', () => {
  const PHRASE = 'pass phrase with "quotes" and spaces';
  const PAD = '. '.repeat(97) + '.'; // 195 chars, no token-shaped run

  it('redacts_before_truncating: a value straddling the 200-char cut leaks no prefix (read)', async () => {
    const { fn } = fakeFetch({
      'GET /api/v3/secrets/raw': () => jsonRes(500, { message: `${PAD}${PHRASE}` }),
      'GET /api/v4/secrets': () => jsonRes(500, { message: `${PAD}${PHRASE}` }),
    });
    const c = client(fn);
    c.addSensitiveSource(() => [PHRASE]);
    const err = await c.listSecrets({ path: '/system' }).catch((e) => e);
    expect(err).toBeInstanceOf(InfisicalError);
    expect(err.message).not.toContain('pass ');
  });

  it('redacts_before_truncating: the written value straddling the cut leaks no prefix (write)', async () => {
    const { fn } = fakeFetch({
      'PATCH /api/v3/secrets/raw/a__b': () => jsonRes(500, { message: `${PAD}${PHRASE}` }),
    });
    const err = await client(fn).upsertSecret({ path: '/system', name: 'a__b', value: PHRASE }).catch((e) => e);
    expect(err.message).not.toContain('pass ');
  });

  it('redacts_before_truncating: getSecretValue read failures too', async () => {
    const { fn } = fakeFetch({
      'GET /api/v3/secrets/raw/k': () => jsonRes(500, { message: `${PAD}${PHRASE}` }),
    });
    const c = client(fn);
    c.addSensitiveSource(() => [PHRASE]);
    const err = await c.getSecretValue({ path: '/system', name: 'k' }).catch((e) => e);
    expect(err.message).not.toContain('pass ');
  });
});

describe('InfisicalClient folders for writes (I7)', () => {
  it('createFolder POSTs /api/v1/folders with workspace, environment, name and path', async () => {
    const { fn, calls } = fakeFetch({ 'POST /api/v1/folders': () => jsonRes(200, { folder: {} }) });
    await client(fn).createFolder({ name: 'user_bob' });
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/v1/folders');
    expect(post.body).toEqual({ workspaceId: 'proj', environment: 'prod', name: 'user_bob', path: '/' });
  });

  it('createFolder failure carries the status', async () => {
    const { fn } = fakeFetch({ 'POST /api/v1/folders': () => jsonRes(403, { message: 'no' }) });
    const err = await client(fn).createFolder({ name: 'user_bob' }).catch((e) => e);
    expect(err).toBeInstanceOf(InfisicalError);
    expect(err.status).toBe(403);
  });

  it('upsert into a folder that does not exist says so (reason folder_missing)', async () => {
    const { fn } = fakeFetch({
      'PATCH /api/v3/secrets/raw/a__b': () => jsonRes(404, { message: 'Secret not found' }),
      'POST /api/v3/secrets/raw/a__b': () => jsonRes(404, { message: 'Folder with path /user_bob not found' }),
    });
    const err = await client(fn).upsertSecret({ path: '/user_bob', name: 'a__b', value: 'v' }).catch((e) => e);
    expect(err.status).toBe(404);
    expect(err.reason).toBe('folder_missing');
  });
});
