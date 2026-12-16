// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';
import { NodeLocalOperatorKey } from '#adapters/auth/NodeLocalOperatorKey.mjs';
import { configureLocalOperator, listenForLocalOperator } from '#composition/access/localOperatorListener.mjs';
import { LocalOperatorAuthority } from '#apps/auth/LocalOperatorAuthority.mjs';
import { readIdentityOperator } from '../../../../tools/cli/_identityOperator.mjs';

it('admits exact loopback operator proof, rotates the private file durably, and rejects stale callers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'iam-local-operator-'));
  let server;
  try {
    const data = join(root, 'synced');
    const local = join(root, 'private');
    mkdirSync(data);
    mkdirSync(local, { mode: 0o700 });
    const keyFile = join(local, 'operator-key');
    const key = 'v1_' + 'A'.repeat(43);
    writeFileSync(keyFile, key + '\n', { mode: 0o600 });
    const credentials = new NodeLocalOperatorKey({ keyFile, syncedRoots: [data], uid: process.getuid() });
    const rows = new Map();
    const authority = new LocalOperatorAuthority({
      verifyOperator: credentials.verify, rotateOperator: credentials.rotate,
      store: { read: (household, person) => rows.get(`${household}/${person}`), write: (household, person, row) => rows.set(`${household}/${person}`, row) },
      secrets: { issue: () => 'synthetic-claim', digest: async value => `fixture:${value}` }, clock: () => 10_000,
      findDesignatedOwner: (id, person) => id === 'home' && person === 'owner' ? { ageClass: 'adult' } : null,
      inspect: () => ({ households: ['home'] }),
      inspectSurfaces: () => ({ mounted: [], opaque: [], registrations: {} }),
    });
    server = await listenForLocalOperator({ authority, host: '127.0.0.1', port: 0 });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const env = { DAYSIDE_OPERATOR_URL: origin, DAYSIDE_OPERATOR_KEY_FILE: keyFile, DAYSIDE_DATA_PATH: data };
    const command = await readIdentityOperator(env, fetch);
    const headers = { 'X-Dayside-Operator-Key': key };
    const preflightStatus = async more => (await fetch(origin + '/preflight', { headers: { ...headers, ...more } })).status;
    expect(await preflightStatus({ Origin: 'https://example.test' })).toBe(401);
    expect(await preflightStatus({ Forwarded: 'for=127.0.0.1' })).toBe(401);
    const wrongHost = await new Promise((resolve, reject) => {
      get(origin + '/preflight', { headers: { ...headers, Host: 'wrong-host.test' } }, response => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    expect(wrongHost).toBe(401);
    await expect(command('preflight', null)).resolves.toEqual({ households: ['home'] });
    await expect(command('surface-inventory', null)).resolves.toEqual({ mounted: [], opaque: [], registrations: {} });
    await expect(command('bootstrap-owner', { householdId: 'home', personId: 'owner' })).resolves.toMatchObject({ secret: 'synthetic-claim' });
    expect(readFileSync(keyFile, 'utf8')).toMatch(/^v2_[A-Za-z0-9_-]{43}\n$/);
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    expect(rows.get('home/owner')).toMatchObject({ keyVersion: 1, secretDigest: 'fixture:synthetic-claim' });
    await expect(command('preflight', null)).rejects.toThrow('401');
    await expect(command('surface-inventory', null)).rejects.toThrow('401');
    const rotated = await readIdentityOperator(env, fetch);
    await expect(rotated('preflight', null)).resolves.toEqual({ households: ['home'] });

    const link = join(local, 'linked-key');
    symlinkSync(keyFile, link);
    expect(() => new NodeLocalOperatorKey({ keyFile: link, syncedRoots: [data], uid: process.getuid() })).toThrow();
    const syncedKey = join(data, 'operator-key');
    writeFileSync(syncedKey, key, { mode: 0o600 });
    expect(() => new NodeLocalOperatorKey({ keyFile: syncedKey, syncedRoots: [data], uid: process.getuid() })).toThrow();
    chmodSync(keyFile, 0o644);
    expect(() => new NodeLocalOperatorKey({ keyFile, syncedRoots: [data], uid: process.getuid() })).toThrow();
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps the listener opt-in and rejects non-loopback boot configuration', () => {
  expect(configureLocalOperator({ env: {} })).toBeNull();
  expect(() => configureLocalOperator({ env: { DAYSIDE_LOCAL_OPERATOR_ENABLED: '1', DAYSIDE_OPERATOR_URL: 'http://0.0.0.0:9000' } })).toThrow('loopback');
});
