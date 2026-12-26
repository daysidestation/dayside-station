// @vitest-environment node
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createWarningMode, createJudgeRuntime } from '#composition/access/accessWarningMode.mjs';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { createPolicySeeder } from '#composition/access/seedPolicy.mjs';
import { unscopedHousehold } from './_unscopedHousehold.mjs';

// A house as one runs today: the guard on, warn on, no saved policy, no scoped
// sign-in, and the roles that decide written on the profiles.
const year = new Date().getUTCFullYear();
const people = {
  'adult-a': { household_id: 'home', birthyear: 1980, type: 'owner', roles: ['sysadmin'] },
  'adult-b': { household_id: 'home', birthyear: 1982, type: 'family_member', roles: ['parent', 'member'] },
  'adult-d': { household_id: 'home', birthyear: 1985, type: 'family_member', roles: ['admin'] },
  'adult-e': { household_id: 'home', birthyear: 1990, type: 'family_member', roles: [] },
  'child-c': { household_id: 'home', birthyear: year - 9, type: 'family_member', roles: ['member'] },
};
const actions = ['admin.enter', 'finance.enter', 'access.sessions.manage', 'access.invite.manage'];

let house;
afterEach(() => { house?.remove(); house = null; });

function guards() {
  const live = createLiveBrowserPolicy({ dataService: house.dataService, configService: house.configService, clock: Date.now,
    sessionStore: { list: () => Object.keys(people).map(id => ({ id: 'session-' + id, username: id })) } });
  return async () => {
    expect(live.enabled()).toBe(true);
    const verdicts = {};
    for (const id of Object.keys(people)) for (const action of actions) {
      verdicts[id + ' ' + action] = await live.run({ action, householdId: 'home',
        user: { sub: id, sid: 'session-' + id, hid: 'home', expiresAt: Date.now() + 3_600_000 } }, () => 'allowed')
        .catch(error => 'refused: ' + (error.code ?? error.message));
    }
    return verdicts;
  };
}

function warningMode(logger) {
  const ticks = [];
  const mode = createWarningMode({ configService: house.configService, dataService: house.dataService, clock: Date.now, logger,
    seed: createPolicySeeder({ dataService: house.dataService, logger }),
    advise: () => ({ routes: new Map(), rules: {} }), signedIn: () => null, setTimer: fn => { ticks.push(fn); return {}; }, clearTimer() {} });
  return { mode, tick: () => ticks[0]() };
}

it('saving the policy changes no answer of the guards that refuse today, for the owner, a profile admin, a parent, an adult with no role and a child', async () => {
  house = unscopedHousehold({ enabled: true, warn: true }, people);
  const verdicts = guards();
  const before = await verdicts();
  expect(before).toMatchObject({
    'adult-a admin.enter': 'allowed', 'adult-a finance.enter': 'allowed',
    'adult-d admin.enter': 'allowed', 'adult-d finance.enter': 'allowed',
    'adult-b admin.enter': 'refused: forbidden', 'adult-b finance.enter': 'allowed',
    'adult-e admin.enter': 'refused: forbidden', 'adult-e finance.enter': 'refused: forbidden',
  });
  for (const action of actions) expect(before['child-c ' + action]).toMatch(/^refused/);

  const switchFile = house.switchFile();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const { mode } = warningMode(logger);
  expect(logger.warn).toHaveBeenCalledWith('iam.policy.seeded', expect.objectContaining({ revision: 1 }));
  expect(house.policyFile()).not.toBeNull();
  expect(await verdicts()).toEqual(before);

  // Those guards do not read the saved policy at all: one that grants nothing changes nothing either.
  const saved = createJudgeRuntime({ configService: house.configService, dataService: house.dataService, clock: Date.now }).savedPolicies;
  saved.activate('home', 1, { grants: [] });
  expect(saved.read('home')).toMatchObject({ revision: 2, grants: [] });
  expect(await verdicts()).toEqual(before);
  expect(house.switchFile()).toBe(switchFile);
  expect(house.rosterFile()).toBeNull();
  mode.close();
});

it('a volume that cannot be written leaves the start, the judge and the guards as they were', async () => {
  house = unscopedHousehold({ enabled: true, warn: true }, people);
  const verdicts = guards();
  const before = await verdicts();
  const folder = join(house.root, 'household', 'auth');
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o555);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  let started;
  try {
    expect(() => { started = warningMode(logger); }).not.toThrow();
    started.tick();
    started.tick();
    expect(started.mode.active()).toBe(true);
    expect(house.policyFile()).toBeNull();
    expect(logger.error.mock.calls.filter(([event]) => event === 'iam.policy.seed_failed')).toHaveLength(1);
    expect(await verdicts()).toEqual(before);
  } finally { chmodSync(folder, 0o755); }
  started.tick();
  expect(house.policyFile()).not.toBeNull();
  expect(await verdicts()).toEqual(before);
  started.mode.close();
});
