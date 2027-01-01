import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import request from 'supertest';
import yaml from 'js-yaml';
import { createAppSetup } from './appSetup.mjs';
import { createAdminSetupRouter } from '#api/v1/routers/admin/setup.mjs';

let root, reload, app;
const at = path => join(root, path);
const read = path => yaml.load(readFileSync(at(path), 'utf8'));
const write = (path, text) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); };
const members = [
  { username: 'owner', display_name: 'Owner', birthyear: 1980, type: 'owner' },
  { username: 'learner', display_name: 'Learner', birthyear: 2015 },
  { username: 'unknown-age' },
  { username: 'visitor', birthyear: 1980, type: 'guest' },
];
const start = (household = 'household') => createAppSetup({
  configService: {
    getDataDir: () => root, getDefaultHouseholdId: () => 'default', getHouseholdPath: () => at(household), reloadHouseholdAppConfig: reload,
  },
  householdAdminService: { getHousehold: () => ({ household: { users: members.map(m => m.username) }, members }) },
  logger: { error: vi.fn() },
});
const serve = setup => express().use(express.json()).use('/setup', createAdminSetupRouter({ appSetup: setup, logger: {} }));
const get = async id => {
  const { body } = await request(app).get('/setup');
  return id ? body.apps.find(item => item.id === id) : body;
};
const save = async (id, answers, revision) => request(app).post(`/setup/${id}`)
  .send({ revision: revision ?? (await get(id)).revision, answers });
const school = { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: ['learner'], SCHOOL_TEACHERS: ['owner'] };
const SCHOOL = 'household/school/school.yml';

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'app-setup-')); reload = vi.fn(); app = serve(start()); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('app setup', () => {
  it('lists every app as off, writes nothing, and suggests the children as learners', async () => {
    const body = await get();
    expect(body.apps.length).toBeGreaterThan(20);
    expect(new Set(body.apps.map(item => item.state))).toEqual(new Set(['off']));
    const item = body.apps.find(({ id }) => id === 'school');
    expect(item.answers).toMatchObject({ SCHOOL_ENABLED: false, SCHOOL_LEARNERS: ['learner'] });
    expect(item.questions.map(({ kind }) => kind)).not.toContain('group');
    expect(body.people).toContainEqual({ username: 'unknown-age', name: 'unknown-age', adult: false });
    expect(existsSync(at('household'))).toBe(false);
    expect(existsSync(at('system'))).toBe(false);
  });

  it('turns an app on, changes it, and turns it off', async () => {
    expect((await save('school', school)).body).toEqual({ restartRequired: true });
    expect(read(SCHOOL)).toMatchObject({ enabled: true, learners: ['learner'], teachers: ['owner'] });
    expect(reload).toHaveBeenCalledWith('default', 'school');
    expect(await get()).toMatchObject({ restartRequired: true });
    expect(await get('school')).toMatchObject({ state: 'on', answers: school });
    expect((await save('school', { SCHOOL_ENABLED: false })).status).toBe(200);
    expect(read(SCHOOL)).toMatchObject({ enabled: false, learners: [], teachers: [] });
    expect(await get('school')).toMatchObject({ state: 'off' });
    // A restarted server knows the same state and no longer asks for a restart.
    app = serve(start());
    expect(await get('school')).toMatchObject({ state: 'off', restartRequired: false });
  });

  it('saves OMR settings through setup and accepts input only after separate consent', async () => {
    const id = 'omr-readers';
    const file = 'household/hardware/omr/readers.yml';
    const enabled = { OMR_READERS_ENABLED: true };
    expect(await get(id)).toMatchObject({ state: 'off', answers: { OMR_READERS_ENABLED: false, OMR_READERS_ACCEPT_INPUT: false } });
    expect((await save(id, { OMR_READERS_ACCEPT_INPUT: true })).status).toBe(400);
    expect(existsSync(at(file))).toBe(false);

    expect((await save(id, enabled)).status).toBe(200);
    expect(read(file)).toEqual({ relay_input: false });
    expect((await save(id, { ...enabled, OMR_READERS_ACCEPT_INPUT: 'true' })).status).toBe(400);
    expect(read(file)).toEqual({ relay_input: false });

    const consent = { ...enabled, OMR_READERS_ACCEPT_INPUT: true };
    const saved = await save(id, consent);
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ restartRequired: true });
    expect(read(file)).toEqual({ relay_input: true });
    expect(reload).toHaveBeenCalledWith('default', id);
    app = serve(start());
    expect(await get(id)).toMatchObject({ state: 'on', answers: consent });
    expect((await save(id, { ...enabled, OMR_READERS_ACCEPT_INPUT: false })).status).toBe(200);
    expect(read(file)).toEqual({ relay_input: false });
  });

  it('refuses people who may not teach, unknown people and unknown questions', async () => {
    for (const teacher of ['learner', 'unknown-age', 'visitor', 'nobody']) {
      const refused = await save('school', { ...school, SCHOOL_TEACHERS: [teacher] });
      expect([refused.status, refused.body.field]).toEqual([400, 'SCHOOL_TEACHERS']);
      expect(refused.body.error).toMatch(/^Choose /);
    }
    expect((await save('school', { ...school, FITNESS_ENABLED: true })).status).toBe(400);
    expect((await save('school', { SCHOOL_ENABLED: false })).status).toBe(400);
    expect((await request(app).post('/setup/nope').send({ answers: {} })).status).toBe(404);
    expect((await request(app).post('/setup/school').send([])).status).toBe(400);
    expect(existsSync(at(SCHOOL))).toBe(false);
  });

  it.each([SCHOOL, 'household/school/school.yaml', 'system/config/school.yml'])('never writes over settings it did not write (%s)', async path => {
    write(path, 'learners: [someone]\n# a note\n');
    const refused = await save('school', school);
    expect([refused.status, refused.body.code]).toEqual([409, 'edited_by_hand']);
    expect(refused.body.error).toContain('Change them in Config.');
    expect(await get('school')).toMatchObject({ state: 'by-hand' });
    expect(readFileSync(at(path), 'utf8')).toBe('learners: [someone]\n# a note\n');
  });

  it.each(['yml', 'yaml'])('directs hand-edited OMR settings to the operator (.%s)', async ext => {
    const path = 'household/hardware/omr/readers.' + ext;
    const source = 'relay_input: false\n# manual\n';
    write(path, source);
    const refused = await save('omr-readers', { OMR_READERS_ENABLED: true, OMR_READERS_ACCEPT_INPUT: true });
    expect([refused.status, refused.body.code]).toEqual([409, 'edited_by_hand']);
    expect(refused.body.error).toContain('station operator');
    expect(refused.body.error).not.toContain('Config');
    expect(await get('omr-readers')).toMatchObject({ state: 'by-hand' });
    expect(readFileSync(at(path), 'utf8')).toBe(source);
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves a file alone once somebody edits it', async () => {
    await save('school', school);
    writeFileSync(at(SCHOOL), readFileSync(at(SCHOOL), 'utf8') + 'extra: true\n');
    expect((await save('school', { SCHOOL_ENABLED: false })).body.code).toBe('edited_by_hand');
    expect(read(SCHOOL)).toMatchObject({ enabled: true, extra: true });
  });

  it('refuses a second tab working from old answers', async () => {
    const { revision } = await get('school');
    const results = await Promise.all([save('school', school, revision), save('school', { ...school, SCHOOL_LEARNERS: ['unknown-age'] }, revision)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it('can finish a save that stopped between its two writes', async () => {
    await save('school', school);
    const old = readFileSync(at(SCHOOL), 'utf8');
    await save('school', { SCHOOL_ENABLED: false });
    writeFileSync(at(SCHOOL), old);
    expect(await get('school')).toMatchObject({ state: 'unfinished' });
    expect((await save('school', school)).status).toBe(200);
    rmSync(at(SCHOOL));
    expect(await get('school')).toMatchObject({ state: 'unfinished' });
    expect((await save('school', school)).status).toBe(200);
    expect(await get('school')).toMatchObject({ state: 'on' });
  });

  it('is absent for a household kept elsewhere, or when the templates cannot be read', () => {
    expect(start('household-other')).toBeNull();
    expect(createAppSetup({
      configService: { getDataDir: () => root, getDefaultHouseholdId: () => 'default', getHouseholdPath: () => at('household') },
      templatesRoot: at('missing'), logger: { error() {} },
    })).toBeNull();
  });
});

it('leaves existing households alone and saves guide choices independently of app settings', async () => {
  const { onboarding: old } = await get();
  expect(old.step).toBe('existing');
  const choices = { step: 'library', interests: ['fitness'] };
  expect((await save('onboarding', choices, old.revision)).status).toBe(200);
  expect((await save('onboarding', choices, old.revision)).status).toBe(409);
  const { onboarding } = await get();
  expect((await save('onboarding', { step: 'other', interests: [] }, onboarding.revision)).status).toBe(400);
  await save('school', school);
  app = serve(start());
  expect((await get()).onboarding).toMatchObject(choices);
  for (const step of ['deferred', 'services', 'review', 'finished']) {
    const { onboarding: current } = await get();
    expect((await save('onboarding', { ...choices, step }, current.revision)).status).toBe(200);
    expect((await get()).onboarding.step).toBe(step);
  }
});
