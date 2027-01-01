import { describe, expect, it, vi } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { registerWorkloadPolicies } from './workloadPolicies.mjs';
import { inspectInstalledCli, inspectRuntimeJobs } from './workloadSurfaceInventory.mjs';

const commandNames = rows => rows.map(row => row.operation).sort();
const [tools] = loadContractManifests(['tools']);
const declared = commandNames(tools.operations.filter(row => row.channel === 'cli'));
// Every dscli command and the operator inventory require scoped dispatch.
// Check names as well as totals so substituting a command cannot hide drift.
const requiresDispatch = name => name.startsWith('dscli ') || name === 'identity-access inventory';

describe('installed workload policies', () => {
  it('covers the installed CLI names and registers only commands requiring the loopback operator', async () => {
    const catalog = new ActionCatalog();
    const { mounted: installed, opaque } = await inspectInstalledCli(catalog);
    expect(opaque).toEqual([]);
    expect(commandNames(installed)).toEqual(declared);

    const { mounted, pending } = registerWorkloadPolicies(catalog, installed);
    expect(mounted).not.toBe(installed);
    expect(commandNames(pending)).toEqual(declared.filter(requiresDispatch));
    expect(catalog.surfaces()).toHaveLength(12);
    expect(commandNames(catalog.surfaces())).toEqual(declared.filter(name => !requiresDispatch(name)));

    const find = operation => mounted.find(row => row.operation === operation);
    const preview = catalog.surface(find('identity-access preview'));
    expect(catalog.projection(preview.action, preview.projectionId)).toMatchObject({ audience: 'actor' });
    const recovery = catalog.surface(find('identity-access recover-owner'));
    expect(recovery.effectTarget).toBe('operator.recover-owner');
    expect(catalog.action(recovery.action).proof).toEqual(['service']);
    expect(pending).toContain(find('identity-access inventory'));
    expect(pending).toContain(find('dscli memory write'));
    expect(pending).toContain(find('dscli life journal'));
    expect(pending).toContain(find('dscli life record'));
    expect(find('dscli health periods').inheritedPolicy.kind).toBe('command');
    expect(installed.every(row => row.surfaceId === 'unattributed-cli')).toBe(true);
    const scoped = new ActionCatalog();
    expect(registerWorkloadPolicies(scoped, installed, { scopedCli: true }).pending).toEqual([]);
    expect(commandNames(scoped.surfaces())).toEqual(declared);
  });

  it('requires installed delegated dispatch and leaves unknown jobs outside the catalog', () => {
    const { mounted: installed } = inspectRuntimeJobs({
      store: { loadedJobDescriptors: () => [{ id: 'budget', executor: 'application' }, { id: 'new-job', executor: null },
        { id: 'gmail', executor: null }, { id: 'morning', executor: 'newsreporter' }, { id: 'evening', executor: 'newsreporter' }] },
      agents: { list: () => ['health-coach:daily-dashboard', 'triage:pass', 'triage:pass:2'] },
      ambient: true,
    });
    const catalog = new ActionCatalog();

    expect(registerWorkloadPolicies(catalog, installed).pending.map(row => row.operation))
      .toEqual(['budget', 'newsreporter:report', 'health-coach:daily-dashboard', 'triage:pass', 'ambient-tv']);
    expect(catalog.surfaces()).toEqual([]);

    const result = registerWorkloadPolicies(catalog, installed, { delegatedJobs: true });
    expect(result.pending).toEqual([]);
    expect(catalog.surface(result.mounted.at(-1))).toMatchObject({ action: 'job.run', effectTarget: 'job.ambient-tv' });
    // An unknown job, and a known one whose executor is not set up here, get no permission.
    expect(result.mounted.slice(1, 3)).toEqual(installed.slice(1, 3));
    expect([catalog.surface(installed[1]), catalog.surface(installed[2])]).toEqual([null, null]);
    expect(catalog.surface(result.mounted[0])).toMatchObject({
      action: 'job.run', effectTarget: 'job.budget',
    });
    expect(catalog.surface(result.mounted[3])).toMatchObject({ action: 'job.run' });
    expect(registerWorkloadPolicies(catalog, installed, { delegatedJobs: true })).toEqual(result);
  });
});


it('refuses a conflicting runtime binding while preserving an identical registration', () => {
  const catalog = new ActionCatalog();
  const { mounted: observed } = inspectRuntimeJobs({ store: { loadedJobIds: () => [] }, agents: { list: () => [] }, ambient: true });
  const first = registerWorkloadPolicies(catalog, observed, { delegatedJobs: true });
  expect(registerWorkloadPolicies(catalog, observed, { delegatedJobs: true })).toEqual(first);
  const conflict = new ActionCatalog([{ id: 'other', scope: 'person', callerKinds: ['service'], surfaces: ['job'], proof: ['service'] }]);
  conflict.registerSurface({ surfaceId: 'delegated-job', channel: 'job', operation: 'ambient-tv', owner: 'ambient-tv',
    action: 'other', kind: 'command', effectTarget: 'other' });
  expect(() => registerWorkloadPolicies(conflict, observed, { delegatedJobs: true })).toThrow('Conflicting workload binding');
});

it('preserves independent installed dispatcher evidence for a reviewed workload', async () => {
  const catalog = new ActionCatalog();
  const { mounted } = await inspectInstalledCli(catalog);
  const result = registerWorkloadPolicies(catalog, mounted, { scopedCli: true });
  expect(result.mounted.find(row => row.operation === 'identity-access recover-owner')).toMatchObject({
    sourceOwner: 'tools', workloadAuthority: 'recovery', mountedBinding: { action: 'operator.recover-owner' },
  });
  expect(result.mounted.find(row => row.operation === 'dscli health periods')).toMatchObject({
    source: 'tools/cli/commands/health.mjs', workloadAuthority: 'delegated-cli',
    mountedBinding: { action: 'cli.health.periods' },
  });
  const corrupted = mounted.map(row => row.operation === 'dscli health periods' ? { ...row, source: 'tools/cli/commands/system.mjs' } : row);
  expect(() => registerWorkloadPolicies(new ActionCatalog(), corrupted, { scopedCli: true })).toThrow('Workload dispatcher drift');
});


it('runs reviewed scheduled work with a real pinned service grant and refuses dispatch and scope drift without effects', async () => {
  const { ServiceCredentialRegistry } = await import('#apps/auth/ServiceCredentialRegistry.mjs');
  const { NodeServiceCredentialSecrets } = await import('#adapters/auth/YamlServiceCredentialStore.mjs');
  const { loadContractManifests } = await import('#system/config/apiContractLoader.mjs');
  const { compileContracts } = await import('./contractCatalog.mjs');
  const { inventory } = await import('./operationInventory.mjs');
  const { createJobDispatch, dispatchForScheduler } = await import('./workloadSurfaceInventory.mjs');
  const catalog = new ActionCatalog();
  const { mounted: installed } = inspectRuntimeJobs({
    store: { loadedJobDescriptors: () => [{ id: 'budget', executor: 'application' }] }, agents: { list: () => [] },
  });
  const { mounted } = registerWorkloadPolicies(catalog, installed, { delegatedJobs: true });
  const rows = inventory({ mounted, registrations: catalog.inventory() }).rows;
  const [owner] = loadContractManifests(['__backend']);
  const manifest = { version: 1, owner: owner.owner, permissions: owner.permissions.filter(row => row.id === 'job.run'),
    operations: owner.operations.filter(row => row.operation === 'budget') };
  expect(compileContracts({ catalog, manifests: [manifest], rows }).issues).toEqual([]);
  expect(catalog.permissions()[0]).toMatchObject({ id: 'job.run', scope: 'person', defaultRoles: [], effects: ['read', 'write', 'execute'] });
  const records = new Map();
  const registry = new ServiceCredentialRegistry({ repository: {
    read: (home, id) => records.get(`${home}/${id}`) ?? null,
    write: (record, _version, { beforeCommit }) => beforeCommit(() => records.set(`${record.householdId}/${record.credentialId}`, record)),
  }, secrets: new NodeServiceCredentialSecrets(), now: Date.now, runManagementAuthorized: (_request, effect) => effect() });
  const actor = { kind: 'service', id: 'runner' };
  const grants = [{ id: 'job-grant', action: 'job.run', scope: 'resource', grantee: actor,
    resource: { type: 'job.alice', id: 'budget' }, effect: 'allow' }];
  const issue = await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'runner',
    kind: actor.kind, id: actor.id, usages: ['job.run'], grants });
  let live = true;
  const pin = { principalId: 'runner', ownerId: 'home', personId: 'alice', operation: 'budget', revision: 1,
    credential: issue.credential };
  const create = (binding = pin) => createJobDispatch({ registry, householdId: 'home', bindings: [binding],
    runtime: { catalog, contractsReady: () => true }, resolveScope: ({ resource }) => live ? resource : null });
  const effect = vi.fn(receipt => receipt.personId);
  const dispatch = dispatchForScheduler(create(), 'scheduler');
  await expect(dispatch('budget', effect, 'application')).resolves.toBe('alice');
  await expect(dispatchForScheduler(create(), 'agent_scheduler')('budget', effect)).rejects.toThrow();
  await expect(dispatch('budget', effect, 'other')).rejects.toThrow();
  await expect(dispatchForScheduler(create({ ...pin, personId: 'bob' }), 'scheduler')('budget', effect, 'application')).rejects.toThrow();
  await expect(dispatchForScheduler(create({ ...pin, ownerId: 'other' }), 'scheduler')('budget', effect, 'application')).rejects.toThrow();
  await expect(dispatchForScheduler(create({ ...pin, revision: 2 }), 'scheduler')('budget', effect, 'application')).rejects.toThrow();
  live = false;
  await expect(dispatch('budget', effect, 'application')).rejects.toThrow();
  live = true;
  await registry.revoke({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'runner', expectedVersion: 1 });
  await expect(dispatch('budget', effect, 'application')).rejects.toThrow();
  expect(effect).toHaveBeenCalledOnce();
  const drift = rows.map(row => ({ ...row, workloadExecutor: 'other' }));
  expect(compileContracts({ catalog, manifests: [manifest], rows: drift }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
});

it('refuses independently installed targets and kinds changed in a fresh declaration', async () => {
  const { loadContractManifests } = await import('#system/config/apiContractLoader.mjs');
  const manifests = loadContractManifests(['tools', '__backend']);
  const { mounted: jobs } = inspectRuntimeJobs({ store: { loadedJobDescriptors: () => [{ id: 'budget', executor: 'application' }] }, agents: { list: () => [] } });
  const { mounted: cli } = await inspectInstalledCli();
  for (const [observed, owner, operation, changes] of [
    [jobs, '__backend', 'budget', { effectTarget: 'job.school.retention-sweep' }],
    [cli, 'tools', 'dscli memory get', { projectionId: 'cli.memory.list.result' }],
    [cli, 'tools', 'dscli memory write', { effectTarget: 'cli.memory.delete' }],
    [cli, 'tools', 'dscli memory get', { kind: 'command', projectionId: undefined, effectTarget: 'cli.memory.get' }],
  ]) {
    const altered = structuredClone(manifests);
    const review = altered.find(row => row.owner === owner).operations.find(row => row.operation === operation).registeredDispatch;
    Object.assign(review, changes);
    for (const key of Object.keys(review)) if (review[key] === undefined) delete review[key];
    expect(() => registerWorkloadPolicies(new ActionCatalog(), observed, { scopedCli: true, delegatedJobs: true, manifests: altered })).toThrow('Workload dispatcher drift');
  }
});

it('retains installed CLI declarations while separately reporting whether the operator listener is configured', async () => {
  for (const listenerConfigured of [false, true]) {
    const report = await inspectInstalledCli(undefined, { listenerConfigured });
    expect(commandNames(report.mounted)).toEqual(declared);
    expect(report.mounted.every(row => row.workloadListenerConfigured === listenerConfigured)).toBe(true);
    expect(report.mounted.every(row => row.workloadListenerListening === false)).toBe(true);
    expect(registerWorkloadPolicies(new ActionCatalog(), report.mounted, { scopedCli: true }).pending).toEqual([]);
  }
});
