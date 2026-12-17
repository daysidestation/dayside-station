import { expect, it } from 'vitest';
import { YamlJobDatastore } from '#adapters/scheduling/YamlJobDatastore.mjs';
import { CompositeJobDatastore } from '#adapters/scheduling/CompositeJobDatastore.mjs';
import { legacyCredentialHousehold } from '#composition/access/browserCutover.mjs';
import { createJobDispatch, inspectInstalledCli, inspectRuntimeJobs } from '#composition/access/workloadSurfaceInventory.mjs';

it('reads actual CLI dispatch keys without invoking any action including the installed health command', async () => {
  const report = await inspectInstalledCli();
  expect(report.mounted.map(row => row.operation)).toEqual(expect.arrayContaining([
    'dscli system reload', 'dscli finance refresh', 'dscli concierge transcript', 'identity-access recover-factor',
  ]));
  expect(report.mounted.map(row => row.operation)).toContain('dscli health aggregate');
  expect(report.opaque).toEqual([]);
});

it('observes successful scheduler loads and invalidates stale inventory on failure', async () => {
  let jobs = [{ id: 'daily', token: 'not-public' }];
  const store = new CompositeJobDatastore({ stores: [{ loadJobs() {
    if (!jobs) throw Error('offline');
    return jobs;
  } }] });
  const read = () => inspectRuntimeJobs({ store, agents: { list: () => ['nightly'] }, ambient: true });
  expect(read().opaque).toHaveLength(1);
  await store.loadJobs();
  expect(read().mounted.map(row => row.operation)).toEqual(['daily', 'nightly', 'ambient-tv']);
  expect(JSON.stringify(read())).not.toContain('not-public');
  jobs = [{ id: 'changed' }];
  await store.loadJobs();
  expect(read().mounted[0].operation).toBe('changed');
  jobs = null;
  await expect(store.loadJobs()).rejects.toThrow('offline');
  expect(read().opaque).toHaveLength(1);
  expect(read().mounted.some(row => row.operation === 'changed')).toBe(false);
});

it('does not silently authorize missing or malformed scheduler identities', () => {
  const report = inspectRuntimeJobs({ store: { loadedJobIds: () => [null] } });
  expect(report.opaque).toHaveLength(2);
  expect(report.mounted).toEqual([]);
});

it('distinguishes a missing YAML source from a configured empty schedule', async () => {
  let config = null;
  const yaml = new YamlJobDatastore({ dataService: { system: { read: () => config } }, logger: {} });
  const store = new CompositeJobDatastore({ stores: [yaml] });
  await store.loadJobs();
  expect(store.loadedJobIds()).toBeNull();
  config = [];
  await store.loadJobs();
  expect(store.loadedJobIds()).toEqual([]);
  yaml.clearCache();
  expect(store.loadedJobIds()).toBeNull();
});


it('leaves dispatch and scheduler state at their legacy defaults for an unbound legacy household', () => {
  const legacyHousehold = legacyCredentialHousehold(['home']);
  expect(createJobDispatch({ householdId: 'home', legacyHousehold, bindings: null })).toBeUndefined();
});

it.each([
  { ids: ['home'], iam: { release_revision: 'pinned' } },
  { ids: ['home'], iam: { households: { home: { sessions: 'scoped' } } } },
  { ids: ['home'], iam: { households: { other: { sessions: 'scoped' } } } },
  { ids: ['home', 'other'] },
  { ids: ['home'], bindings: [] },
  { ids: ['home'], bindings: 'invalid' },
  { ids: ['other'] },
])('requires a delegated job grant outside unbound legacy mode (%j)', async ({ ids, iam, bindings }) => {
  const legacyHousehold = legacyCredentialHousehold(ids, iam);
  const dispatch = createJobDispatch({ householdId: 'home', legacyHousehold, bindings });
  expect(dispatch.stateKey('daily')).toMatch(/^dayside-[0-9a-f]{64}$/);
  await expect(dispatch('daily', () => { throw Error('unexpected execution'); }))
    .rejects.toThrow('Job binding unavailable');
});
