import { expect, it, TestRunner } from 'vitest';
import { currentRequestContext } from '#system/runtime/requestContext.mjs';
import { observeAccountRefusals } from '../../../_lib/api-contract/observeAccountRefusals.mjs';

const target = { operationId: 'fixture.read', operation: 'GET /api/v1/fixture/:id', variant: '' };

// Keep the statuses correct even when an earlier guard, a sibling route or a
// different IAM decision supplied them. None should register a refusal.
function exercise({ selectors = ['fixture.read'], route = 'fixture.read', decision = 'fixture.read' } = {}) {
  TestRunner.getCurrentTest().meta.verifiedSelectors = selectors;
  const telemetry = { observeDecision() {} };
  const app = (req, res) => {
    if (route) currentRequestContext().noteOperation(route);
    if (req.authIdentity && decision) {
      telemetry.observeDecision({ operationId: decision, effect: 'deny', outcome: 'refused' });
    }
    res.writeHead(req.authIdentity ? 403 : 401).end();
  };
  return observeAccountRefusals({ app, operations: [target], runtime: { accessService: { telemetry } } });
}

it.each([
  ['an unverified selector', { selectors: ['fixture.other'] }],
  ['a pre-dispatch response', { route: null }],
  ['a sibling route', { route: 'fixture.other' }],
  ['a missing IAM refusal', { decision: null }],
  ['another operation’s refusal', { decision: 'fixture.other' }],
])('does not attribute %s to the requested operation', async (_label, fixture) => {
  await expect(exercise(fixture)).rejects.toThrow(/fixture/);
  expect(TestRunner.getCurrentTest().meta.apiOutcomes?.['fixture.read/denied']).toBeUndefined();
});

it('retains the two observed statuses for the exact checked selector', async () => {
  await exercise();
  expect(TestRunner.getCurrentTest().meta.apiOutcomes).toEqual({
    'fixture.read/invalid-context': [401], 'fixture.read/denied': [403],
  });
});
