import { expect, it, vi } from 'vitest';
import { createRun } from '../../domain/Occurrence.mjs';
import { ParticipantAssignments } from './ParticipantAssignments.mjs';

const identity = { membership: { storageKey: 'alex' } };
const term = { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 2 } };

it.each(['piano.exercise', 'school.lesson', 'fitness.workout'])('limits %s to available, permitted work for this host', async provider => {
  const host = provider.split('.')[0];
  const config = { material: { id: 'native', revision: '1', owner: host }, instructions: 'Private' };
  const program = { id: 'lesson', title: 'Practice', revision: 1, activities: [{ slotId: 'one', provider, config }] };
  const runs = ['alex', 'other'].map(participantId => createRun({
    participantId, program, term, runId: participantId, now: 1,
  }));
  const port = { validate: () => true, permitted: vi.fn(() => true), preflight: vi.fn(() => ({ nativeRevision: 'n' })) };
  const service = new ParticipantAssignments({ access: { participant: (_, write) => !write }, householdId: 'home',
    school: { learners: () => [{ id: 'alex' }] }, clock: () => 1, activities: new Map([[provider, port]]),
    store: { list: () => runs }, sessions: { store: { list: () => [] } } });
  const ctx = { identity, current: () => true, offers: new Map() };
  expect(await service.read(ctx, host === 'school' ? 'piano' : 'school')).toEqual([]);
  expect(port.permitted).not.toHaveBeenCalled();
  const rows = await service.read(ctx, host);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ assignmentId: 'alex:step:1', title: 'Practice', guidance: [] });
  expect(JSON.stringify(rows)).not.toMatch(/other|native|Private|instructions/);
  expect(port.permitted).toHaveBeenCalledWith(identity, false, config, 'alex');
  port.permitted.mockReturnValueOnce(false);
  expect(await service.read(ctx, host)).toEqual([]);
  port.preflight.mockReturnValueOnce(null);
  expect(await service.read(ctx, host)).toEqual([]);
  port.materialAction = 'admin-only';
  expect(await service.read(ctx, host)).toEqual([]);
});
