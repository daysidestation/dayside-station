import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlHealthDatastore } from '../../adapters/persistence/yaml/YamlHealthDatastore.mjs';
import { HealthOperations } from '../../application/health/HealthOperations.mjs';
import { createHealthRouter } from './health.mjs';

const aliceDoc = {
  version: 1,
  home: 'today',
  coach: { placement: 'bottom-right' },
  tabs: [
    {
      id: 'today', label: 'Today',
      tiles: {
        deficit: { type: 'deficit', days: 30 },
        week: { type: 'week', details: ['protein', 'exerciseMinutes'] },
        budget: { type: 'budget' },
        weight: { type: 'weight', recentDays: 90, projectionDays: 30, history: 'all' },
        activity: { type: 'exercise', recentDays: 30, history: 'all' },
        entry: { type: 'dayInput' },
        meals: { type: 'mealLog', columns: 2 },
        goals: { type: 'goals', collapsible: true, collapsed: true },
        composition: { type: 'bodyComposition', collapsible: true, collapsed: true },
      },
      rows: [
        { tiles: ['deficit', 'week', 'budget'] },
        { tiles: ['weight', 'activity'], widths: [2, 1], swapWidths: true },
        { tiles: ['entry'] }, { tiles: ['meals'] }, { tiles: ['goals', 'composition'] },
      ],
      phone: [
        { tiles: ['week'] }, { tiles: ['weight', 'deficit'] }, { tiles: ['budget'] },
        { tiles: ['entry'] }, { tiles: ['activity'] }, { tiles: ['meals'] },
        { tiles: ['goals'] }, { tiles: ['composition'] },
      ],
    },
    {
      id: 'medical', label: 'Medical',
      tiles: { readings: { type: 'medicalReadings' } },
      rows: [{ tiles: ['readings'] }],
    },
  ],
};

let file, read, write, atomicWrite, operations;

beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-dashboard-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  file = path.join(root, 'users/alice/health/dashboard.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const dataService = new DataService({ configService: { getDataDir: () => root } });
  read = vi.spyOn(dataService.user, 'readStrictEntry');
  write = vi.spyOn(dataService.user, 'write');
  atomicWrite = vi.spyOn(dataService.user, 'writeAtomic');
  operations = new HealthOperations({
    healthData: new YamlHealthDatastore({ dataService }),
    resolveDefaultUsername: () => 'bob',
    massUnit: () => 'kg',
  });
});

function appAs(storageKey) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.personal = { storageKey };
    next();
  });
  app.use(createHealthRouter({ healthOperations: operations }));
  return request(app);
}

async function contextAs(storageKey, query = '') {
  return (await appAs(storageKey).get('/context' + query).expect(200)).body;
}

it('reads only the authenticated account layout and leaves internal context independent', async () => {
  fs.writeFileSync(file, JSON.stringify(aliceDoc));
  const ordinary = operations.context('alice');
  expect(read).not.toHaveBeenCalled();
  const alice = await contextAs('alice', '?userId=bob');
  expect(alice).toEqual({
    ...ordinary,
    dashboard: { layout: aliceDoc, revision: expect.stringMatching(/^[a-f0-9]{64}$/), status: 'custom' },
  });
  expect(read).toHaveBeenCalledWith('health/dashboard', 'alice');
  expect((await contextAs('bob')).dashboard).toEqual({ layout: null, revision: 'absent', status: 'default' });
});

it('hashes mapping keys canonically while preserving tab order', async () => {
  fs.writeFileSync(file, JSON.stringify(aliceDoc));
  const { revision } = (await contextAs('alice')).dashboard;
  const [today, medical] = aliceDoc.tabs;
  const reordered = { ...aliceDoc, tabs: [{ ...today, tiles: Object.fromEntries(Object.entries(today.tiles).reverse()) }, medical] };
  fs.writeFileSync(file, JSON.stringify(reordered));
  expect((await contextAs('alice')).dashboard.revision).toBe(revision);
  fs.writeFileSync(file, JSON.stringify({ ...aliceDoc, tabs: [medical, today] }));
  expect((await contextAs('alice')).dashboard.revision).not.toBe(revision);
});

it('gives the explicit reset marker a stored revision', async () => {
  fs.writeFileSync(file, 'version: 1\nuseDefault: true');
  expect((await contextAs('alice')).dashboard).toEqual({
    layout: null, status: 'default', revision: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});

it.each([
  ['malformed YAML', 'tabs: [private', 'unavailable'],
  ['unknown tile', JSON.stringify(aliceDoc).replace('"type":"budget"', '"type":"private"'), 'invalid'],
  ['empty file', '', 'invalid'],
  ['extra reset fields', 'version: 1\nuseDefault: true\nprivate: true', 'invalid'],
])('preserves %s without exposing its contents', async (_, source, status) => {
  fs.writeFileSync(file, source);
  expect(await contextAs('alice')).toEqual({
    ...operations.context('alice'), dashboard: { layout: null, revision: null, status },
  });
  expect(fs.readFileSync(file, 'utf8')).toBe(source);
  expect(write).not.toHaveBeenCalled();
});

it('returns ordinary context when the file cannot be read', async () => {
  fs.mkdirSync(file);
  expect(await contextAs('alice')).toEqual({
    ...operations.context('alice'), dashboard: { layout: null, revision: null, status: 'unavailable' },
  });
  expect(write).not.toHaveBeenCalled();
});

it('gives a signed-out caller the default layout and saves nothing for them', async () => {
  // Bob is head of household, for whom a signed-out caller's context stands.
  const bobs = path.join(path.dirname(file), '../../bob/health/dashboard.yml');
  fs.mkdirSync(path.dirname(bobs), { recursive: true });
  fs.writeFileSync(bobs, JSON.stringify(aliceDoc));
  const before = fs.readFileSync(bobs, 'utf8');
  expect(await contextAs(undefined)).toEqual({
    ...operations.context(), dashboard: { layout: null, revision: 'absent', status: 'default' },
  });
  const { revision } = (await contextAs('bob')).dashboard;
  read.mockClear();
  for (const body of [{ expectedRevision: revision, layout: null }, { expectedRevision: 'absent', layout: aliceDoc }, {}]) {
    const refused = await appAs(undefined).put('/dashboard-layout').send(body).expect(401);
    expect(refused.body).toEqual({ error: 'Authentication required' });
  }
  expect(read).not.toHaveBeenCalled();
  expect(atomicWrite).not.toHaveBeenCalled();
  expect(fs.readFileSync(bobs, 'utf8')).toBe(before);
});

it('saves for the signed-in person when no account scope names one', async () => {
  const app = express().use((req, _res, next) => { req.user = { sub: 'alice' }; next(); })
    .use(createHealthRouter({ healthOperations: operations }));
  await request(app).put('/dashboard-layout').send({ expectedRevision: 'absent', layout: aliceDoc }).expect(200);
  expect((await contextAs('alice')).dashboard.layout).toEqual(aliceDoc);
  expect((await contextAs('bob')).dashboard.revision).toBe('absent');
});

function putAs(storageKey, expectedRevision, layout) {
  return appAs(storageKey).put('/dashboard-layout').send({ expectedRevision, layout });
}

it('preserves the winning revision and resets only the authenticated account', async () => {
  const changed = { ...aliceDoc, home: 'medical' };
  const first = await putAs('alice', 'absent', aliceDoc).expect(200);
  await putAs('alice', 'absent', changed).expect(409);
  expect((await contextAs('alice')).dashboard).toEqual(first.body);
  expect(first.body.layout).toEqual(aliceDoc);
  expect((await contextAs('bob')).dashboard.revision).toBe('absent');
  const reset = await putAs('alice', first.body.revision, null).expect(200);
  expect(reset.body).toEqual({ layout: null, status: 'default', revision: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect((await contextAs('alice')).dashboard).toEqual(reset.body);
});

it('rejects malformed envelopes and reports only safe layout issues', async () => {
  const valid = { expectedRevision: 'absent', layout: aliceDoc };
  for (const body of [{}, { expectedRevision: 'absent' }, { ...valid, expectedRevision: '' },
    { ...valid, userId: 'bob' }, { ...valid, path: 'private' }]) {
    await appAs('alice').put('/dashboard-layout').send(body).expect(400);
  }
  const invalid = await putAs('alice', 'absent', { ...aliceDoc, private: 'secret' }).expect(422);
  expect(invalid.body.issues).toEqual([{ path: '$', code: 'invalid_layout' }]);
  expect(JSON.stringify(invalid.body)).not.toContain('secret');
  expect(fs.existsSync(file)).toBe(false);
});

it('returns 503 when the atomic write is unconfirmed', async () => {
  atomicWrite.mockReturnValueOnce(false);
  await putAs('alice', 'absent', aliceDoc).expect(503);
  expect(fs.existsSync(file)).toBe(false);
});

it.each(['tabs: [private', 'version: 2'])('refuses to replace broken source %s', async source => {
  fs.writeFileSync(file, source);
  await putAs('alice', 'absent', null).expect(409);
  expect(fs.readFileSync(file, 'utf8')).toBe(source);
});
