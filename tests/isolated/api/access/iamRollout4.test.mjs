import { SchedulerOrchestrator } from "#apps/scheduling/SchedulerOrchestrator.mjs";
import { HarvesterJobExecutor } from "#apps/harvester/HarvesterJobExecutor.mjs";
import { expect, it, vi } from 'vitest';
import { createJobDispatch } from '#composition/access/workloadSurfaceInventory.mjs';
import { Scheduler } from '#adapters/scheduling/AgentAssignmentScheduler.mjs';
import { delegatedMemory } from '../../../../__capabilities/agent-runtime/server/shared/jobMemory.mjs';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOperatorRouter } from '#api/v1/routers/operator.mjs';
import { main } from '../../../../tools/cli/identity-access.cli.mjs';


it('Pin background work to its principal', async () => {
  const principal = { kind: 'service', principalId: 'worker', householdId: 'home', version: 2 };
  const verifyWorkload = vi.fn(async () => principal);
  const dispatch = createJobDispatch({
    registry: { verifyWorkload }, householdId: 'home',
    bindings: ['sync', 'coach:daily'].map(operation => ({ operation, principalId: 'worker',
      ownerId: 'home', revision: 2, personId: 'amy', credential: 'fixture' })),
    resolveScope: () => ({ ownerId: 'home', personId: 'amy' }),
  });
  const scheduler = new Scheduler({ dispatch });
  const runAssignment = vi.fn(async (_agent, _task, { userId }) => {
    expect(userId).toBe('amy');
    expect(delegatedMemory(userId, 'daily').thread).not.toBe('daily');
    expect(() => delegatedMemory('bob', 'daily')).toThrow();
  });
  const effect = vi.fn();
  await dispatch('sync', effect);
  expect(verifyWorkload).toHaveBeenCalledWith({
    credential: 'fixture', operation: 'job.run', target: { householdId: 'home', type: 'job.amy', id: 'sync' },
  });
  const other = createJobDispatch({ householdId: 'home', bindings: [
    { operation: 'sync', ownerId: 'home', personId: 'bob', principalId: 'worker', revision: 2 },
  ] });
  expect(dispatch.stateKey('sync')).not.toBe(other.stateKey('sync'));
  await scheduler.trigger('coach:daily', { runAssignment });
  verifyWorkload.mockResolvedValue(null);
  await expect(dispatch('sync', effect)).rejects.toThrow();
  await expect(scheduler.trigger('coach:daily', { runAssignment })).rejects.toThrow();
  expect([effect.mock.calls.length, runAssignment.mock.calls.length]).toEqual([1, 1]);
});

it('rechecks a queued job at execution and performs no store write after revocation', async () => {
  let current = true;
  const writeStore = vi.fn(async () => 'written');
  const verifyWorkload = vi.fn(async () => current ? {
    kind: 'service', principalId: 'worker', householdId: 'home', version: 4,
  } : null);
  const dispatch = createJobDispatch({
    registry: { verifyWorkload },
    householdId: 'home',
    bindings: [{ operation: 'finance.sync', principalId: 'worker', ownerId: 'home', revision: 4,
      personId: 'amy', credential: 'fixture' }],
    resolveScope: () => ({ ownerId: 'home', personId: 'amy' }),
  });
  const queue = [];
  const enqueue = () => queue.push(() => dispatch('finance.sync', writeStore));
  enqueue();
  expect(queue).toHaveLength(1);
  expect(verifyWorkload).not.toHaveBeenCalled();
  expect(writeStore).not.toHaveBeenCalled();
  current = false;
  await expect(queue.shift()()).rejects.toThrow();
  expect(writeStore).not.toHaveBeenCalled();
});


it('requires current operator proof for every CLI write', async () => {
  const key = randomUUID();
  const dir = await mkdtemp(join(tmpdir(), 'dayside-test-'));
  const file = join(dir, 'proof');
  const writes = [];
  const router = createOperatorRouter({
    extractProof: req => req.get('X-Dayside-Operator-Key'),
    authority: {
      bootstrapInstallationOwner(input, proof) {
        if (proof !== key) throw Object.assign(new Error(), { code: 'forbidden' });
        writes.push(input);
        return { ok: true };
      },
    },
  });
  const server = express().use(router).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const env = { DAYSIDE_OPERATOR_URL: 'http://127.0.0.1:' + server.address().port, DAYSIDE_OPERATOR_KEY_FILE: file };
    const sink = { write() {} };
    const run = () => main(['bootstrap-installation-owner', '--household', 'home', '--person', 'amy'],
      { env, output: sink, errors: sink });
    await writeFile(file, key, { mode: 0o600 });
    expect(await run()).toBe(0);
    await writeFile(file, randomUUID());
    expect(await run()).toBe(1);
    expect(writes).toEqual([{ householdId: 'home', personId: 'amy' }]);
  } finally {
    server.close();
    await rm(dir, { recursive: true });
  }
});

it('pins scheduled harvests to the verified person before the executor can select a default', async () => {
  const harvest = vi.fn(async () => ({ status: 'ok' }));
  const orchestrator = new SchedulerOrchestrator({
    timestampCodec: { format: value => value.toISOString() },
    newExecutionId: randomUUID,
    scheduler: { withDeadline: work => work },
    harvesterExecutor: new HarvesterJobExecutor({ harvesterService: { has: () => true, harvest }, logger: {} }),
    runInJobContext: createJobDispatch({
      registry: { verifyWorkload: async () => ({
        kind: 'service', principalId: 'worker', householdId: 'home', version: 1,
      }) },
      householdId: 'home',
      bindings: [{ operation: 'sync', principalId: 'worker', ownerId: 'home', revision: 1, personId: 'amy' }],
      resolveScope: () => ({ ownerId: 'home', personId: 'amy' }),
    }),
  });
  const run = options => orchestrator.executeJob({ id: 'sync', options, timeout: 10000 },
    randomUUID(), false, new Date().toISOString());
  expect((await run({})).status).toBe('success');
  expect((await run({ username: 'bob' })).status).toBe('failed');
  expect(harvest.mock.calls).toEqual([['sync', 'amy', { username: 'amy' }]]);
});
