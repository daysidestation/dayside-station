// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, onTestFinished } from 'vitest';
import { enforceReadiness, readMode, releasePinned, setMode } from '#apps/auth/accessMode.mjs';
import { createAccessModeRuntime } from '#composition/access/accessModeRuntime.mjs';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { liveActionAllowed, liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { readYamlFromPath } from '#system/utils/FileIO.mjs';
import { mountAccessMode } from '../../../../__capabilities/iam/server/api/accessMode.mjs';

/** A switch record held in memory, counting every write. */
function memoryStore(initial) {
  const state = { record: initial === null ? null : structuredClone(initial), writes: 0 };
  return {
    state,
    read: () => (state.record === null ? null : structuredClone(state.record)),
    write(record) { state.writes++; state.record = structuredClone(record); },
  };
}

describe('readMode', () => {
  it('names each existing state', () => {
    expect(readMode({ record: null, pinned: false })).toBe('off');
    expect(readMode({ record: {}, pinned: false })).toBe('off');
    expect(readMode({ record: { enabled: true }, pinned: false })).toBe('off');
    expect(readMode({ record: { enabled: true, warn: false }, pinned: false })).toBe('off');
    expect(readMode({ record: { enabled: false, warn: true }, pinned: false })).toBe('warn');
    expect(readMode({ record: { enabled: true, warn: true }, pinned: false })).toBe('warn');
    expect(readMode({ record: { enabled: true, warn: true, live: false }, pinned: false })).toBe('warn');
    expect(readMode({ record: { enabled: true, warn: true }, pinned: true })).toBe('enforce');
  });

  it('a pinned release wins over warnings being off, and only a clear true turns warnings on', () => {
    expect(readMode({ record: { enabled: true, warn: false }, pinned: true })).toBe('enforce');
    expect(readMode({ record: null, pinned: true })).toBe('enforce');
    expect(readMode({ record: { warn: 'true' }, pinned: false })).toBe('off');
  });
});

describe('releasePinned', () => {
  const scoped = { sessions: 'scoped' };
  it('needs a pinned release and scoped sessions in every household', () => {
    expect(releasePinned({ iam: undefined, ids: ['home'] })).toBe(false);
    expect(releasePinned({ iam: { households: { home: scoped } }, ids: ['home'] })).toBe(false);
    expect(releasePinned({ iam: { release_revision: 'r1' }, ids: ['home'] })).toBe(false);
    expect(releasePinned({ iam: { release_revision: 'r1', households: { home: scoped } }, ids: ['home', 'second'] })).toBe(false);
    expect(releasePinned({ iam: { release_revision: 'r1', households: { home: scoped } }, ids: [] })).toBe(false);
    expect(releasePinned({ iam: { release_revision: 'r1', households: { home: scoped } }, ids: ['home'] })).toBe(true);
  });
});

describe('enforceReadiness', () => {
  it('lists what the activation procedure still needs', () => {
    const { ready, missing } = enforceReadiness({
      record: { enabled: false, warn: true }, release: { revision: undefined, verified: false },
      households: [{ id: 'home', sessions: undefined }],
    });
    expect(ready).toBe(false);
    expect(missing).toHaveLength(3);
    expect(missing.join('\n')).toMatch(/release_revision/);
    expect(missing.join('\n')).toMatch(/households\.home\.sessions/);
  });

  it('reports a pinned release that does not match the running build', () => {
    const { ready, missing } = enforceReadiness({
      record: { enabled: true }, release: { revision: 'r1', verified: false }, households: [{ id: 'home', sessions: 'scoped' }],
    });
    expect(ready).toBe(false);
    expect(missing).toEqual([expect.stringMatching(/not verified/)]);
  });

  it('is ready with a verified pinned release, scoped sessions and the policy on', () => {
    expect(enforceReadiness({
      record: { enabled: true }, release: { revision: 'r1', verified: true }, households: [{ id: 'home', sessions: 'scoped' }],
    })).toEqual({ ready: true, missing: [] });
  });
});

describe('setMode', () => {
  it('off and warn write only the warning flag, and leave enabled and live exactly as they were', () => {
    for (const live of ['absent', false, true]) {
      for (const enabled of [true, false]) {
        const before = { enabled, warn: true, extra: { kept: [1, 2] }, ...(live !== 'absent' && { live }) };
        const store = memoryStore(before);
        expect(setMode('off', store)).toBe('off');
        expect(store.state.record).toEqual({ ...before, warn: false });
        expect(setMode('warn', store)).toBe('warn');
        expect(store.state.record).toEqual(before);
        expect(Object.hasOwn(store.state.record, 'live')).toBe(live !== 'absent');
      }
    }
  });

  it('the record production has becomes exactly the same record with warnings off', () => {
    const store = memoryStore({ enabled: true, warn: true, live: 'warn' });
    setMode('off', store);
    expect(store.state.record).toEqual({ enabled: true, warn: false, live: 'warn' });
  });

  it('a house without the record gets one that says what it ran as', () => {
    const store = memoryStore(null);
    expect(setMode('warn', store)).toBe('warn');
    expect(store.state.record).toEqual({ enabled: false, warn: true });
  });

  it('refuses enforce, an unknown mode, an invalid record and a pinned release, writing nothing', () => {
    const store = memoryStore({ enabled: true, warn: true });
    expect(() => setMode('enforce', store)).toThrow(expect.objectContaining({ code: 'enforce_needs_activation' }));
    expect(() => setMode('on', store)).toThrow(expect.objectContaining({ code: 'invalid_mode' }));
    expect(() => setMode(undefined, store)).toThrow(expect.objectContaining({ code: 'invalid_mode' }));
    expect(() => setMode('off', store, { pinned: true })).toThrow(expect.objectContaining({ code: 'enforce_active' }));
    expect(() => setMode('warn', store, { pinned: true })).toThrow(expect.objectContaining({ code: 'enforce_active' }));
    expect(() => setMode('off', memoryStore({ enabled: 'yes' }))).toThrow(/Invalid IAM switch/);
    expect(store.state).toEqual({ record: { enabled: true, warn: true }, writes: 0 });
  });

  it('detects a concurrent change to another field', () => {
    const store = memoryStore({ enabled: true, warn: true });
    const write = store.write;
    store.write = record => write({ ...record, enabled: false });
    expect(() => setMode('off', store)).toThrow(expect.objectContaining({ code: 'changed_concurrently' }));
  });
});

/** The installation as production has it: one household, no release pinned, the policy and warnings on. */
function installation({ record = { enabled: true, warn: true }, iam = undefined, ids = ['home'], available = () => false } = {}) {
  const state = { record, writes: [], sessions: [{ id: 'session', username: 'adult' }],
    profile: { household_id: 'home', birthyear: 1980, roles: ['sysadmin'], type: 'owner' } };
  const dataService = {
    system: {
      readStrictEntry: () => ({ found: state.record !== null, value: state.record }),
      writeAtomic(path, value) {
        if (path.startsWith('auth/audit/')) return true;
        state.writes.push({ path, value });
        state.record = value;
        return true;
      },
    },
    household: { readStrictEntry: () => ({ found: true, value: { household_id: 'home', head: 'adult', users: ['adult'] } }) },
    user: { readStrictEntry: () => ({ found: true, value: state.profile }) },
  };
  const mode = createAccessModeRuntime({ dataService, ids, iam, rollout: { required: ids.length !== 1 || iam?.release_revision !== undefined, available } });
  return { state, dataService, mode };
}

/** The real Admin guard in front of the mode routes, as app.mjs mounts them. */
function served(options) {
  const { state, dataService, mode } = installation(options);
  const sessionStore = { list: () => state.sessions, isActive: id => state.sessions.some(row => row.id === id), touch() {} };
  const policy = createLiveBrowserPolicy({ dataService, configService: { getAllHouseholdIds: () => ['home'] }, sessionStore });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.householdId = 'home'; next(); });
  const jwtConfig = { issuer: 'dayside-station', algorithm: 'HS256' };
  app.use(tokenResolver({ jwtSecret: 'fixture', jwtConfig, sessionStore }));
  app.use(liveBrowserAccess({ policy }));
  const admin = express.Router();
  mountAccessMode(admin, mode, { mayChange: req => liveActionAllowed(req, 'admin.enter') });
  app.use('/admin', admin);
  const cookie = 'dayside_session=' + signToken({ sub: 'adult', hid: 'home', sid: 'session', roles: ['sysadmin'] }, 'fixture', { ...jwtConfig, expiresIn: '1h' });
  return { state, client: request(app), cookie };
}

describe('the mode routes', () => {
  it('production on first start reads warn and writes nothing', async () => {
    const { state, client, cookie } = served();
    const reply = await client.get('/admin/access/mode').set('Cookie', cookie).expect(200);
    expect(reply.body).toEqual({ mode: 'warn', live: 'on', enforce: { ready: false, missing: expect.any(Array), procedure: expect.stringMatching(/identity-access-rollout/) } });
    expect(reply.body.enforce.missing.length).toBeGreaterThan(0);
    expect(reply.headers['cache-control']).toMatch(/no-store/);
    expect(state.writes).toEqual([]);
    expect(state.record).toEqual({ enabled: true, warn: true });
  });

  it('an administrator switches off and back to warn; enabled and live are never written', async () => {
    const { state, client, cookie } = served({ record: { enabled: true, warn: true, live: false } });
    expect((await client.post('/admin/access/mode').set('Cookie', cookie).send({ mode: 'off' }).expect(200)).body).toEqual({ mode: 'off' });
    expect(state.record).toEqual({ enabled: true, warn: false, live: false });
    expect((await client.get('/admin/access/mode').set('Cookie', cookie).expect(200)).body).toMatchObject({ mode: 'off', live: 'off' });
    expect((await client.post('/admin/access/mode').set('Cookie', cookie).send({ mode: 'warn' }).expect(200)).body).toEqual({ mode: 'warn' });
    expect(state.record).toEqual({ enabled: true, warn: true, live: false });
    expect((await client.get('/admin/access/mode').set('Cookie', cookie).expect(200)).body.mode).toBe('warn');
    expect(state.writes.map(row => row.path)).toEqual(['auth/iam-rollout', 'auth/iam-rollout']);
  });

  it.each(['off', 'warn'])('refuses a member and a caller with no session in mode %s, reading and writing', async mode => {
    const record = { enabled: true, warn: mode === 'warn' };
    const { state, client, cookie } = served({ record });
    await client.get('/admin/access/mode').expect(401);
    await client.post('/admin/access/mode').send({ mode: 'off' }).expect(401);
    state.profile.roles = ['member'];
    await client.get('/admin/access/mode').set('Cookie', cookie).expect(403);
    for (const next of ['off', 'warn', 'enforce']) {
      await client.post('/admin/access/mode').set('Cookie', cookie).send({ mode: next }).expect(403);
    }
    // The guard on the rest of Admin is the same one, whatever the mode.
    await client.get('/admin/anything').set('Cookie', cookie).expect(403);
    expect(state.writes).toEqual([]);
    expect(state.record).toEqual(record);
  });

  it.each([{ enabled: false, warn: true }, { enabled: false, warn: false }, null])('with the browser policy off (%j) the mode is read and not set: the house network is no administrator', async record => {
    const { state, client, cookie } = served({ record });
    const mode = record?.warn ? 'warn' : 'off';
    expect((await client.get('/admin/access/mode').expect(200)).body.mode).toBe(mode);
    for (const next of ['off', 'warn', 'enforce']) {
      for (const headers of [{}, { Cookie: cookie }]) {
        const reply = await client.post('/admin/access/mode').set(headers).send({ mode: next }).expect(403);
        expect(reply.body).toEqual({ code: 'administrator_required' });
      }
    }
    expect(state.writes).toEqual([]);
    expect(state.record).toEqual(record);
  });

  it('does not set enforce: 409 with what is missing, and nothing written', async () => {
    const { state, client, cookie } = served();
    const reply = await client.post('/admin/access/mode').set('Cookie', cookie).send({ mode: 'enforce' }).expect(409);
    expect(reply.body).toMatchObject({ code: 'enforce_needs_activation', procedure: expect.stringMatching(/identity-access-rollout/) });
    expect(reply.body.missing.length).toBeGreaterThan(0);
    expect(state.writes).toEqual([]);
  });

  it('answers 400 to anything else', async () => {
    const { state, client, cookie } = served();
    for (const body of [{}, { mode: 'on' }, { mode: true }, { mode: ['off'] }, { warn: false }]) {
      expect((await client.post('/admin/access/mode').set('Cookie', cookie).send(body).expect(400)).body).toEqual({ code: 'invalid_mode' });
    }
    expect(state.writes).toEqual([]);
  });

  it('holds the answer when the record cannot be read or written', async () => {
    const { dataService, mode } = installation();
    const app = express().use(express.json());
    mountAccessMode(app, mode);
    dataService.system.writeAtomic = () => false;
    await request(app).post('/access/mode').send({ mode: 'off' }).expect(503);
    dataService.system.readStrictEntry = () => { throw new Error('unreadable'); };
    expect((await request(app).get('/access/mode').expect(503)).body).toEqual({ code: 'mode_unavailable' });
  });

  it('a caller the mounting side does not admit is refused before anything is read', async () => {
    const { state, mode } = installation();
    const app = express().use(express.json());
    mountAccessMode(app, mode, { admitted: () => false });
    await request(app).get('/access/mode').expect(403);
    await request(app).post('/access/mode').send({ mode: 'off' }).expect(403);
    expect(state.writes).toEqual([]);
  });
});

describe('enforce is reported and never entered or left here', () => {
  const iam = { release_revision: 'r1', households: { home: { sessions: 'scoped' } } };

  it('reads enforce with a pinned release and scoped sessions, and refuses every switch', async () => {
    const { state, mode } = installation({ iam, available: () => true });
    const app = express().use(express.json());
    mountAccessMode(app, mode);
    expect((await request(app).get('/access/mode').expect(200)).body).toEqual({
      mode: 'enforce', live: 'on', enforce: { ready: true, missing: [], procedure: expect.any(String) } });
    for (const next of ['off', 'warn', 'enforce']) {
      const reply = await request(app).post('/access/mode').send({ mode: next }).expect(409);
      expect(reply.body).toMatchObject({ code: 'enforce_active', procedure: expect.stringMatching(/identity-access-rollout/) });
    }
    expect(state.writes).toEqual([]);
    expect(state.record).toEqual({ enabled: true, warn: true });
  });

  it('a release pinned without scoped sessions is not enforce, and says what is missing', () => {
    const { mode } = installation({ iam: { release_revision: 'r1' } });
    expect(mode.read()).toMatchObject({ mode: 'warn', enforce: { ready: false, missing: [expect.stringMatching(/sessions/), expect.stringMatching(/not verified/)] } });
  });
});

describe('the command', () => {
  function house(record) {
    const root = mkdtempSync(join(tmpdir(), 'access-mode-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'system/auth'), { recursive: true });
    mkdirSync(join(root, 'system/config'), { recursive: true });
    mkdirSync(join(root, 'household'), { recursive: true });
    const file = join(root, 'system/auth/iam-rollout.yml');
    if (record) writeFileSync(file, record);
    return { root, file };
  }

  it('mode status on the record production has prints warn and leaves the file untouched', async () => {
    const { modeCommand } = await import('../../../../tools/cli/iam-rollout.mjs');
    const { root, file } = house('enabled: true\nwarn: true\n');
    const before = { bytes: readFileSync(file, 'utf8'), mtime: statSync(file).mtimeMs };
    const result = modeCommand('status', root);
    expect(result).toMatchObject({ mode: 'warn', exitCode: 0 });
    expect(result.lines[0]).toBe('Mode warn');
    expect(modeCommand(undefined, root).lines[0]).toBe('Mode warn');
    expect({ bytes: readFileSync(file, 'utf8'), mtime: statSync(file).mtimeMs }).toEqual(before);
  });

  it('mode off and mode warn change only the warning flag', async () => {
    const { modeCommand, setBrowserPolicy, setLiveMode } = await import('../../../../tools/cli/iam-rollout.mjs');
    const { root, file } = house('enabled: true\nwarn: true\nlive: false\n');
    expect(modeCommand('off', root)).toMatchObject({ mode: 'off', exitCode: 0, lines: ['Mode off'] });
    expect(readYamlFromPath(file)).toEqual({ enabled: true, warn: false, live: false });
    expect(modeCommand('warn', root)).toMatchObject({ mode: 'warn', exitCode: 0, lines: ['Mode warn'] });
    expect(readYamlFromPath(file)).toEqual({ enabled: true, warn: true, live: false });
    expect(setBrowserPolicy('status', root)).toBe('on');
    expect(setLiveMode('status', root)).toBe('off');
  });

  it('mode enforce switches nothing: it points at the activation procedure and lists what is missing', async () => {
    const { modeCommand } = await import('../../../../tools/cli/iam-rollout.mjs');
    const { root, file } = house('enabled: true\nwarn: true\n');
    const before = readFileSync(file, 'utf8');
    const result = modeCommand('enforce', root);
    expect(result.exitCode).toBe(1);
    expect(result.mode).toBe('warn');
    expect(result.lines.join('\n')).toMatch(/identity-access-rollout\.md/);
    expect(result.lines.join('\n')).toMatch(/release_revision/);
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(() => modeCommand('maybe', root)).toThrow(/mode status, mode off, mode warn/);
  });

  it('reports enforce on a pinned, scoped installation and refuses to leave it', async () => {
    const { modeCommand } = await import('../../../../tools/cli/iam-rollout.mjs');
    const { root, file } = house('enabled: true\nwarn: true\n');
    writeFileSync(join(root, 'system/config/auth.yml'), 'iam:\n  release_revision: r1\n  households:\n    default: {sessions: scoped}\n');
    const before = readFileSync(file, 'utf8');
    expect(modeCommand('status', root)).toMatchObject({ mode: 'enforce', exitCode: 0 });
    for (const next of ['off', 'warn']) {
      const result = modeCommand(next, root);
      expect(result).toMatchObject({ mode: 'enforce', exitCode: 1 });
      expect(result.lines.join('\n')).toMatch(/identity-access-rollout\.md/);
    }
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('the old warning verb still works and names its equivalent', async () => {
    const { setWarningMode, warnCommand } = await import('../../../../tools/cli/iam-rollout.mjs');
    const { root, file } = house('enabled: true\nwarn: false\nlive: true\n');
    expect(warnCommand('on', root)).toBe('Warnings on (same as: mode warn)');
    expect(readYamlFromPath(file)).toEqual({ enabled: true, warn: true, live: true });
    expect(warnCommand('status', root)).toBe('Warnings on');
    expect(warnCommand('off', root)).toBe('Warnings off (same as: mode off)');
    expect(readYamlFromPath(file)).toEqual({ enabled: true, warn: false, live: true });
    expect(setWarningMode('status', root)).toBe('off');
  });
});
