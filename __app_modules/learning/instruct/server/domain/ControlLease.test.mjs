import { it, expect } from 'vitest';
import { holds, leaseFor, canDirect, local } from './ControlLease.mjs';

it('binds one connection, actor, session and generation up to the exact expiry instant', () => {
  const identity = { actor: { id: 'adult' }, session: { id: 'signed-in' }, membership: { personId: 'instructor' } };
  const ctx = { identity, endpointId: 'connection' };
  const lease = leaseFor(ctx, 'generation', 'lesson', 10);
  expect(holds(lease, ctx, 'generation', 30009)).toBe(true);
  expect(holds(lease, ctx, 'generation', 30010)).toBe(false);
  expect(holds(lease, ctx, 'old', 10)).toBe(false);
  expect(holds(lease, { ...ctx, endpointId: 'other' }, 'generation', 10)).toBe(false);
  const session = { mode: 'independent', participantId: 'student', ownerId: 'other' };
  expect(local(session, identity)).toBe(false);
  expect(canDirect(session, identity)).toBe(false);
  expect(canDirect({ ...session, mode: 'supervised' }, identity)).toBe(true);
});
