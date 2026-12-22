import { describe, expect, it, vi } from 'vitest';
import { shouldScheduleShopping } from './shoppingSchedule.mjs';
import { SchedulerOrchestrator } from '../../3_applications/scheduling/SchedulerOrchestrator.mjs';
import { HarvesterJobExecutor } from '../../3_applications/harvester/HarvesterJobExecutor.mjs';

describe('shopping scheduled-job gate', () => {
  it.each([null, { shopping: { enabled: false } }])('excludes the job with absent or disabled config', async config => {
    const service = { harvest: vi.fn(), has: () => true };
    const configService = { getHeadOfHousehold: () => 'owner', getUserHouseholdId: () => 'home', getHouseholdAppConfig: () => config };
    const executor = new HarvesterJobExecutor({ harvesterService: service, shouldSchedule: (id, opts) => shouldScheduleShopping(configService, id, opts) });
    const orchestrator = new SchedulerOrchestrator({ schedulerService: { checkDependencies: () => ({ satisfied: true }) }, timestampCodec: { format: date => date.toISOString() }, newExecutionId: () => 'id', scheduler: { withDeadline: work => work }, jobStore: {}, stateStore: {}, harvesterExecutor: executor });
    orchestrator.loadJobsWithState = async () => [{ job: { id: 'shopping', enabled: true }, state: { needsToRun: () => true } }];
    expect(await orchestrator.getJobsDueToRun(new Date())).toEqual([]);
    expect(service.harvest).not.toHaveBeenCalled();
  });
  it('allows enabled, malformed and unrelated jobs through for normal handling', () => {
    const config = { getHeadOfHousehold: () => 'owner', getUserHouseholdId: () => 'home', getHouseholdAppConfig: () => ({ shopping: { enabled: true } }) };
    expect(shouldScheduleShopping(config, 'shopping')).toBe(true);
    expect(shouldScheduleShopping(config, 'other')).toBe(true);
  });
});
