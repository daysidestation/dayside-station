import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { INSTALLED_STATE_GATES_POLICY } from '#composition/modules/installedStateGatesPolicy.mjs';
import { createApprovalsModule } from '../../../__capabilities/approvals/server/composition.mjs';
import { YamlTriggerConfigRepository } from '../../../__capabilities/device-dispatch/server/adapters/YamlTriggerConfigRepository.mjs';
import { TriggerDispatchService } from '../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs';
import { YamlStateGatesPolicySource } from '../../../__capabilities/state-gates/server/adapters/config/YamlStateGatesPolicySource.mjs';
import { prepare, requests } from './asks.mjs';
import { CALLERS, people } from './callers.mjs';
import { houseFiles } from './houseFiles.mjs';
import { readOwnSet } from './ownSet.mjs';
import { requests as main } from './requests.mjs';
import { requests as targets } from './targets.mjs';
import { requests as writes } from './writes.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const asks = requests.filter(row => row.path === '/approvals/requests');
let data;
const read = path => houseFiles(data).read(path);
beforeEach(() => {
  data = join(mkdtempSync(join(tmpdir(), 'dayside-asks-')), 'data');
  const { write } = houseFiles(data);
  write('hardware/devices', { devices: { handset: { type: 'phone', owner: people.owner.id } } });
  // provisionCallers leaves the installed policy there, one revision on.
  write('state-gates/config', { ...INSTALLED_STATE_GATES_POLICY, policy_revision: INSTALLED_STATE_GATES_POLICY.policy_revision + 1 });
  prepare({ data });
});
afterEach(() => rmSync(join(data, '..'), { recursive: true, force: true }));

it('is a set of three, apart from the others, and asks for each person once', () => {
  expect(readOwnSet({ requests, prepare }, CALLERS).requests).toHaveLength(3);
  const others = new Set([...main, ...targets, ...writes].map(row => row.id));
  expect(requests.filter(row => others.has(row.id))).toEqual([]);
  expect(new Set(asks.map(row => row.body.subjectId)).size).toBe(asks.length);
});

it('adds to the policy the installation has, one revision on, and replaces no approvals', () => {
  const before = INSTALLED_STATE_GATES_POLICY;
  const after = read('state-gates/config');
  expect(after.policy_revision).toBe(before.policy_revision + 2);
  for (const part of ['publishers', 'claim_types', 'gates', 'entitlements']) expect(Object.keys(after[part])).toEqual(expect.arrayContaining(Object.keys(before[part])));
  expect(() => prepare({ data })).toThrow('already has household/state-gates/approvals.yml');
});

/** A new start of the approvals service on the files as they are, with the policy read by its real reader. */
function approvals() {
  const policy = () => new YamlStateGatesPolicySource({ load: async () => read('state-gates/config') }).loadCandidate('sample');
  const send = vi.fn(async () => []);
  const owned = Object.entries(read('hardware/devices').devices);
  const module = createApprovalsModule({
    stateGates: { observe: vi.fn(), getGates: async () => ({ definitions: Object.values((await policy()).gates) }),
      getEntitlements: async () => ({ definitions: Object.values((await policy()).entitlements) }) },
    notifications: { send, dismiss: vi.fn() }, broadcast: vi.fn(),
    // Every device would count as enrolled: only owning none keeps the approver from being asked.
    deviceTrust: { hasActiveKey: () => true, issueChallenge: () => ({ nonce: 'sample' }) },
    devicesOwnedBy: userId => owned.filter(([, device]) => device.owner === userId).map(([id]) => id),
    readConfig: () => read('state-gates/approvals'), users: () => Object.values(people).map(person => person.id),
    devices: () => owned.map(([id]) => id), requestsPath: () => join(data, 'household/state/approvals/requests'),
    historyDir: () => join(data, 'household/history/approvals'), timezone: () => 'UTC', logger,
  });
  return { module, send };
}

it('takes every request in both runs and asks nobody', async () => {
  for (let start = 0; start < 2; start += 1) {
    const { module, send } = approvals();
    for (const { body } of asks) expect(await module.raise(body)).toMatchObject({ ok: true });
    expect(send).not.toHaveBeenCalled();
  }
  // A third time is one too many: the limit is what the two runs need and no more.
  expect(await approvals().module.raise(asks[0].body)).toMatchObject({ ok: false, code: 'ALREADY_OPEN' });
});

it('finds the registered state in a dry run and dispatches nothing', async () => {
  const config = new YamlTriggerConfigRepository().loadRegistry({ loadFile: read });
  const execute = vi.fn();
  const wakeAndLoadService = { execute };
  const contentDispatcher = vi.fn();
  const later = vi.fn(() => () => {});
  const service = new TriggerDispatchService({ config, contentIdResolver: { resolve: () => null }, wakeAndLoadService, contentDispatcher,
    actuationGateway: undefined, broadcast: vi.fn(), createDispatchId: () => 'sample', scheduler: { after: later }, logger });
  const [, , place, type, value] = requests.at(-1).path.split('?')[0].split('/');
  expect(await service.handleTrigger(place, type, value, { dryRun: true })).toMatchObject({ ok: true, dryRun: true });
  expect(await service.handleTrigger(place, type, 'off', { dryRun: true })).toMatchObject({ ok: false, code: 'TRIGGER_NOT_REGISTERED' });
  expect(execute).not.toHaveBeenCalled();
  expect(contentDispatcher).not.toHaveBeenCalled();
  expect(later).not.toHaveBeenCalled();
});
