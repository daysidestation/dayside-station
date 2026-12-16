import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createStateGatesModule } from './stateGates.mjs';

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('State Gates subject list query', () => {
  it('lists the subjects a gate can be read for, through the public operations', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'state-gates-subjects-'));
    const policy = {
      schema: 'dayside.state-gates-policy/v1', policy_revision: 1,
      publishers: {}, subject_sets: {}, claim_types: {}, gates: {}, entitlements: {},
    };
    const module = await createStateGatesModule({
      householdId: 'home',
      eventBus: { publish: vi.fn() },
      configService: {
        getHouseholdPath: () => path.join(directory, 'state-gates/current'),
        reloadHouseholdAppConfig: () => policy,
        getHouseholdAppConfig: () => policy,
        getHouseholdUsers: () => ['learner_a'],
        getHouseholdDevices: () => ({ devices: { 'screen-1': { room: 'den' } } }),
        getHouseholdTimezone: () => 'UTC',
        getAllHouseholdIds: () => [],
      },
      logger: logger(),
    });
    try {
      await expect(module.administrationOperations.listSubjects('home')).resolves.toEqual([
        { kind: 'household', id: 'home' },
        { kind: 'learner', id: 'learner_a' },
        { kind: 'device', id: 'screen-1' },
        { kind: 'room', id: 'den' },
      ]);
    } finally {
      module.dispose();
    }
  });
});
