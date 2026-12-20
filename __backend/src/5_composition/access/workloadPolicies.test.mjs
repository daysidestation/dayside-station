import { describe, expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { registerWorkloadPolicies } from './workloadPolicies.mjs';
import { inspectInstalledCli, inspectRuntimeJobs } from './workloadSurfaceInventory.mjs';

describe('installed workload policies', () => {
  it('covers the installed CLI names and registers only commands requiring the loopback operator', async () => {
    const catalog = new ActionCatalog();
    const { mounted: installed, opaque } = await inspectInstalledCli(catalog);
    expect(opaque).toEqual([]);
    expect(installed).toHaveLength(48);

    const { mounted, pending } = registerWorkloadPolicies(catalog, installed);
    expect(mounted).not.toBe(installed);
    expect(pending).toHaveLength(36);
    expect(catalog.surfaces()).toHaveLength(12);

    const find = operation => mounted.find(row => row.operation === operation);
    const preview = catalog.surface(find('identity-access preview'));
    expect(catalog.projection(preview.action, preview.projectionId)).toMatchObject({ audience: 'actor' });
    const recovery = catalog.surface(find('identity-access recover-owner'));
    expect(recovery.effectTarget).toBe('operator.recover-owner');
    expect(catalog.action(recovery.action).proof).toEqual(['service']);
    expect(pending).toContain(find('identity-access inventory'));
    expect(pending).toContain(find('dscli memory write'));
    expect(find('dscli health periods').inheritedPolicy.kind).toBe('command');
    expect(installed.every(row => row.surfaceId === 'unattributed-cli')).toBe(true);
    const scoped = new ActionCatalog();
    expect(registerWorkloadPolicies(scoped, installed, { scopedCli: true }).pending).toEqual([]);
    expect(scoped.surfaces()).toHaveLength(48);
  });

  it('requires installed delegated dispatch and leaves unknown jobs outside the catalog', () => {
    const { mounted: installed } = inspectRuntimeJobs({
      store: { loadedJobIds: () => ['school:retention-sweep', 'new-job'] },
      agents: { list: () => ['health-coach:daily-dashboard'] },
      ambient: true,
    });
    const catalog = new ActionCatalog();

    expect(registerWorkloadPolicies(catalog, installed).pending.map(row => row.operation))
      .toEqual(['school:retention-sweep', 'health-coach:daily-dashboard', 'ambient-tv']);
    expect(catalog.surfaces()).toEqual([]);

    const result = registerWorkloadPolicies(catalog, installed, { delegatedJobs: true });
    expect(result.pending).toEqual([]);
    expect(catalog.surface(result.mounted[3])).toMatchObject({ action: 'job.run', effectTarget: 'job.ambient-tv' });
    expect(result.mounted[1]).toBe(installed[1]);
    expect(catalog.surface(result.mounted[0])).toMatchObject({
      action: 'job.run', effectTarget: 'job.school.retention-sweep',
    });
    expect(catalog.surface(result.mounted[2])).toMatchObject({ action: 'job.run' });
    expect(registerWorkloadPolicies(catalog, installed, { delegatedJobs: true })).toEqual(result);
  });
});


it('refuses a conflicting runtime binding while preserving an identical registration', () => {
  const catalog = new ActionCatalog();
  const observed = [{ surfaceId: 'unattributed-job', channel: 'job', operation: 'ambient-tv' }];
  const first = registerWorkloadPolicies(catalog, observed, { delegatedJobs: true });
  expect(registerWorkloadPolicies(catalog, observed, { delegatedJobs: true })).toEqual(first);
  const conflict = new ActionCatalog([{ id: 'other', scope: 'person', callerKinds: ['service'], surfaces: ['job'], proof: ['service'] }]);
  conflict.registerSurface({ surfaceId: 'delegated-job', channel: 'job', operation: 'ambient-tv', owner: 'ambient-tv',
    action: 'other', kind: 'command', effectTarget: 'other' });
  expect(() => registerWorkloadPolicies(conflict, observed, { delegatedJobs: true })).toThrow('Conflicting workload binding');
});
