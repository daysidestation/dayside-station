import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import request from 'supertest';
import yaml from 'js-yaml';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { ConfigUserDirectory } from '#adapters/identity/ConfigUserDirectory.mjs';
import { createSecretsProvider } from '#adapters/secrets/createSecretsProvider.mjs';
import { HouseholdAdminService } from '#apps/admin/HouseholdAdminService.mjs';
import { createAdminHouseholdRouter } from '#api/v1/routers/admin/household.mjs';
import { createAdminSetupRouter } from '#api/v1/routers/admin/setup.mjs';
import { createConfigService } from '#system/config/index.mjs';
import { ConfiguredSchoolLearningDirectory } from '../../../__app_modules/learning/school/server/adapters/progress/ConfiguredSchoolLearningDirectory.mjs';
import { issueSetupCode } from '../../../tools/cli/setup-code.cli.mjs';
import { createAppSetup } from './appSetup.mjs';
import { createHouseholdSetup } from './setupBoot.mjs';

/**
 * Households of different shapes, each made the way a person makes one: create
 * the owner, add people in Members, turn apps on in App setup, restart.
 */
const YEAR = new Date().getUTCFullYear();
const adult = YEAR - 40, child = YEAR - 10;
const SCHOOL = 'household/school/school.yml', FITNESS = 'household/fitness/config.yml', MEDIA = 'household/media/app.yml';
const hall = (name, count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`${name}-${String(index + 1).padStart(2, '0')}`, child]));

let base, dataDir, app;
const read = path => yaml.load(readFileSync(join(dataDir, path), 'utf8'));

/** What a fresh start reads from these files. */
async function restart() {
  const config = await createConfigService(dataDir, { secretsProviderFactory: (dir, system) => createSecretsProvider(dir, system, { env: {}, logger: {} }) });
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  const householdAdminService = new HouseholdAdminService({ configStore: new YamlAdminConfigStore({ dataRoot: dataDir, configService: config }), logger });
  app = express().use(express.json())
    .use('/household', createAdminHouseholdRouter({ householdAdminService, logger }))
    .use('/setup', createAdminSetupRouter({ appSetup: createAppSetup({ configService: config, householdAdminService, logger }), logger }));
  const school = config.getHouseholdAppConfig('default', 'school');
  const directory = new ConfiguredSchoolLearningDirectory({ userService: new ConfigUserDirectory(config), config: school ?? {}, householdId: 'default', logger });
  return { config, school, learners: school?.enabled ? directory.listLearners().map(({ id }) => id) : null };
}

async function household(people) {
  const [[owner, birthyear], ...others] = Object.entries(people);
  const { code } = await issueSetupCode({ dataDir, username: owner });
  await createHouseholdSetup(dataDir).create({
    username: owner, displayName: owner, birthyear, code, householdName: 'Test House', timezone: 'UTC', password: 'correct horse',
  });
  await restart();
  for (const [username, year] of others) await add(username, year);
}
const add = async (username, birthyear) => {
  const { status } = await request(app).post('/household/members').send({ username, display_name: username, ...(birthyear && { birthyear }) });
  expect(status).toBeLessThan(300);
};
const setupOf = async id => (await request(app).get('/setup')).body.apps.find(item => item.id === id);
const save = async (id, answers) => request(app).post(`/setup/${id}`).send({ revision: (await setupOf(id)).revision, answers });
const school = (learners, teachers) => save('school', { SCHOOL_ENABLED: true, SCHOOL_LEARNERS: learners, SCHOOL_TEACHERS: teachers });
const fitness = people => save('fitness', { FITNESS_ENABLED: true, FITNESS_PARTICIPANTS: people });

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'household-shapes-')); dataDir = join(base, 'data'); mkdirSync(dataDir);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); rmSync(base, { recursive: true, force: true }); });

describe('households of different shapes', () => {
  it('one person with every app off', async () => {
    await household({ owner: adult });
    const { config, learners } = await restart();
    expect(config.getHouseholdUsers()).toEqual(['owner']);
    expect(learners).toBeNull();
    expect((await request(app).get('/setup')).body.apps.filter(item => item.state !== 'off')).toEqual([]);
  });

  it('a family: suggests both children, and School gets only the one chosen', async () => {
    await household({ owner: adult, partner: adult, pupil: child, toddler: YEAR - 2 });
    expect((await setupOf('school')).answers.SCHOOL_LEARNERS).toEqual(['pupil', 'toddler']);
    expect((await school(['pupil'], ['owner'])).status).toBe(200);
    const after = await restart();
    expect(after.learners).toEqual(['pupil']);
    expect(after.school.teachers).toEqual(['owner']);
    expect((await setupOf('fitness')).state).toBe('off');
  });

  it('a couple who only want media', async () => {
    await household({ alex: adult, sam: adult });
    expect((await save('media-app', { MEDIA_APP_ENABLED: true, MEDIA_APP_SEARCH_LABEL: 'Music library' })).status).toBe(200);
    expect((await restart()).learners).toBeNull();
    expect(JSON.stringify(read(MEDIA))).toContain('Music library');
  });

  it('roommates: the teacher need not be the owner, and only the chosen roommate is in Fitness', async () => {
    await household({ owner: adult, roommate: adult, learner: adult });
    expect((await school(['learner'], ['roommate'])).status).toBe(200);
    expect((await fitness(['learner'])).status).toBe(200);
    const after = await restart();
    expect([after.learners, after.school.teachers]).toEqual([['learner'], ['roommate']]);
    expect(JSON.stringify(read(FITNESS))).toContain('learner');
    expect(JSON.stringify(read(FITNESS))).not.toMatch(/owner|roommate/);
  });

  it('adults who only want Fitness', async () => {
    const people = ['trainer', 'runner', 'walker', 'cyclist'];
    await household(Object.fromEntries(people.map(name => [name, adult])));
    expect((await fitness(people)).status).toBe(200);
    expect((await restart()).learners).toBeNull();
    for (const name of people) expect(JSON.stringify(read(FITNESS))).toContain(name);
  });

  it('a boarding house of 25, with a learner added later', async () => {
    const north = hall('north', 12);
    await household({ warden: adult, ...north, ...hall('south', 11), steward: adult });
    expect((await school(Object.keys(north), ['warden'])).status).toBe(200);
    let after = await restart();
    expect(after.config.getHouseholdUsers()).toHaveLength(25);
    expect(after.learners).toEqual(Object.keys(north));
    expect((await school([...Object.keys(north), 'south-01'], ['warden'])).status).toBe(200);
    after = await restart();
    expect(after.learners).toHaveLength(13);
  });

  it('a camp: a new camper joins without being enrolled, and one who leaves stops being a learner', async () => {
    await household({ director: adult, returning: child, leaving: child });
    await school(['returning', 'leaving'], ['director']);
    await restart();
    const before = readFileSync(join(dataDir, SCHOOL), 'utf8');
    mkdirSync(dirname(join(dataDir, 'users/leaving/apps/record.yml')), { recursive: true });
    writeFileSync(join(dataDir, 'users/leaving/apps/record.yml'), 'kept: true\n');

    await add('arriving', child);
    expect((await request(app).delete('/household/members/leaving')).status).toBe(200);
    expect(readFileSync(join(dataDir, SCHOOL), 'utf8')).toBe(before);
    expect((await restart()).learners).toEqual(['returning']);
    expect(read('users/leaving/apps/record.yml')).toEqual({ kept: true });
    // The next save has to name people who are still here.
    expect(await school(['returning', 'leaving'], ['director'])).toMatchObject({ status: 400, body: { field: 'SCHOOL_LEARNERS' } });
    expect((await school(['returning', 'arriving'], ['director'])).status).toBe(200);
    expect((await restart()).learners).toEqual(['returning', 'arriving']);
  });

  it('someone turning adult, and someone with no birth year: neither may teach until it is certain', async () => {
    await household({ owner: adult, turning: YEAR - 18, grown: YEAR - 19, unknown: null });
    expect((await school(['turning'], ['turning'])).body.field).toBe('SCHOOL_TEACHERS');
    expect((await school(['turning'], ['unknown'])).body.field).toBe('SCHOOL_TEACHERS');
    expect((await school(['turning'], ['grown'])).status).toBe(200);
    expect((await restart()).school.teachers).toEqual(['grown']);
  });
});
