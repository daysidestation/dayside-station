// @vitest-environment node
import { expect, it } from 'vitest';
import { cameraEvidence } from './cameraEvidence.mjs';

const route = 'GET /api/v1/camera';
const refusal = { route, permission: 'camera.read', reason: 'not_permitted', caller: 'member' };
const trace = { ...refusal, effect: 'refuse' };
const warning = { event: 'iam.warning.would_refuse', data: {
  ...refusal, operationId: 'camera.get', callerKind: 'person', callerId: 'resident', policyRevision: 1, count: 1,
} };
const evidence = { status: 200, traces: [trace], warnings: [warning], revision: 1 };

it('matches the first successful camera request with one refusal trace and one Warn event', () => {
  expect(cameraEvidence(evidence)).toBe(true);
});

it.each([
  ['an earlier guard', { status: 403 }],
  ['a missing trace', { traces: [] }],
  ['a duplicate trace', { traces: [trace, trace] }],
  ['an allowance', { traces: [{ ...trace, effect: 'allow' }] }],
  ['a different route', { traces: [{ ...trace, route: 'GET /api/v1/camera/other' }] }],
  ['a different permission', { traces: [{ ...trace, permission: 'camera.write' }] }],
  ['a different reason', { traces: [{ ...trace, reason: 'rules_unavailable' }] }],
  ['an absent event', { warnings: [] }],
  ['a duplicate event', { warnings: [warning, warning] }],
  ['a repeat', { warnings: [{ ...warning, event: 'iam.warning.repeated' }] }],
  ['an earlier policy', { revision: 2 }],
])('rejects %s', (_, change) => {
  expect(cameraEvidence({ ...evidence, ...change })).toBe(false);
});

it.each([
  ['callerId', 'admin'], ['callerKind', 'service'], ['caller', 'screen'],
  ['operationId', 'camera.other'], ['reason', 'unknown'], ['permission', 'camera.write'],
  ['route', 'GET /api/v1/camera/other'], ['count', 2],
])('rejects a mismatched warning %s', (field, value) => {
  const warnings = [{ ...warning, data: { ...warning.data, [field]: value } }];
  expect(cameraEvidence({ ...evidence, warnings })).toBe(false);
});
