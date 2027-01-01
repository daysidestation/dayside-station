import request from 'supertest';
import { expect, vi, TestRunner } from 'vitest';
import { runWithRequestContext } from '#system/runtime/requestContext.mjs';
import { observeOutcome } from './observeOutcome.mjs';

// Include this active account in the fixture's directory, with no grants.
export const ungranted = { householdId: 'home', personId: 'visitor', storageKey: 'visitor', accountId: 'visitor',
  roles: ['member'], ageClass: 'adult', active: true };

// Ask the installed dispatcher which operation it selected. A 403 from an
// overlapping route, a missing subject or an earlier middleware is no proof.
export async function observeAccountRefusals({ app, operations, runtime, prepare = () => {} }) {
  const verified = new Set(TestRunner.getCurrentTest().meta.verifiedSelectors);
  for (const { operationId, operation, action, variant } of operations) {
    expect(verified.has(operationId), 'Unverified selector ' + operationId).toBe(true);
    expect(variant, operation).toBe('');
    const [verb, path] = operation.split(' ');
    const method = verb.toLowerCase();
    const url = path.replace(/[{}]/g, '').replace(/[:*](\w+)/g, (_, field) => {
      if (['userId', 'learnerId', 'childId', 'riderId'].includes(field)) return ungranted.storageKey;
      return field === 'gameId' ? 'connect-four' : 'sample';
    });
    for (const [scenario, status] of [['invalid-context', 401], ['denied', 403]]) {
      const reached = [];
      const http = request((req, res) => {
        if (scenario === 'denied') {
          req.user = { sub: ungranted.personId, hid: 'home' };
          req.authIdentity = { membership: ungranted, householdId: 'home', actor: { kind: 'account', id: ungranted.accountId },
            session: { id: 'visitor-session' }, evidence: [{ kind: 'session', ref: 'visitor-session', expiresAt: 100 }] };
        }
        runWithRequestContext({ noteOperation: id => reached.push(id), notedOperation: () => reached.at(-1) },
          () => app(req, res));
      });
      const call = http[method](url);
      prepare(call, { action, method, path });
      const label = operation + ' ' + scenario;
      const trace = vi.spyOn(runtime.accessService.telemetry, 'observeDecision');
      try {
        const response = await call;
        expect(reached, label).toEqual([operationId]);
        expect(response.status, label).toBe(status);
        expect(trace, label).not.toHaveBeenCalledWith(expect.objectContaining({ effect: 'allow' }));
        if (scenario === 'denied') {
          expect(trace, label).toHaveBeenCalledWith(expect.objectContaining({ operationId, effect: 'deny', outcome: 'refused' }));
        }
        observeOutcome(operationId, scenario, response);
      } finally {
        trace.mockRestore();
      }
    }
  }
}
