// @vitest-environment node
import { expect, it } from 'vitest';
import { cameraEvidence, cameraTag, cameraAllows, cameraInReport } from './cameraEvidence.mjs';

const route = 'GET /api/v1/camera';
const tag = 'dx.walk-camera-a';
const refusal = { app: tag, route, permission: 'camera.read', reason: 'not_permitted', caller: 'member' };
const trace = { ...refusal, effect: 'refuse' };
const warning = { event: 'iam.warning.would_refuse', data: {
  ...refusal, operationId: 'camera.get', callerKind: 'person', callerId: 'resident', policyRevision: 1, count: 1,
} };
const evidence = { tag, status: 200, traces: [trace], warnings: [warning], revision: 1 };

it('matches the first successful camera request with one refusal trace and one Warn event', () => {
  expect(cameraEvidence(evidence)).toBe(true);
});

it.each([
  ['a missing request tag', { tag: undefined }],
  ['a different trace tag', { traces: [{ ...trace, app: 'dx.walk-camera-b' }] }],
  ['a different warning tag', { warnings: [{ ...warning, data: { ...warning.data, app: 'dx.walk-camera-b' } }] }],
  ['a matching trace and warning from another request', {
    traces: [{ ...trace, app: 'dx.walk-camera-b' }],
    warnings: [{ ...warning, data: { ...warning.data, app: 'dx.walk-camera-b' } }],
  }],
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

it('creates three distinct short tags accepted by the disposable warning observer', () => {
  const tags = [cameraTag(), cameraTag(), cameraTag()];
  expect(new Set(tags).size).toBe(3);
  for (const tag of tags) expect(tag).toMatch(/^dx\.[\w.:-]{1,61}$/);
});

const probes = [{ status: 200, tag }, { status: 200, tag: 'dx.walk-camera-b' }];
const allows = probes.map(probe => ({ ...trace, effect: 'allow', app: probe.tag }));

it('requires one fresh allowance per successful request', () => {
  expect(cameraAllows(probes, allows)).toBe(true);
  expect(cameraAllows(probes, [allows[0], allows[0]])).toBe(false);
  expect(cameraAllows(probes, [allows[0], { ...allows[1], app: 'dx.walk-other' }])).toBe(false);
  expect(cameraAllows(probes, [allows[0], { ...allows[1], effect: 'refuse' }])).toBe(false);
  expect(cameraAllows([probes[0], probes[0]], [allows[0], allows[0]])).toBe(false);
  expect(cameraAllows(probes, [])).toBe(false);
  expect(cameraAllows([probes[0], { ...probes[1], status: 403 }], allows)).toBe(false);
});

it('matches the complete camera route in the member section without a display name', () => {
  const header = 'person resident: 1 request, 1 kind';
  const camera = '       1  GET /api/v1/camera';
  const section = header + '\n' + camera;
  const name = 'Invented Name';
  expect(cameraInReport(section, name)).toBe(true);
  expect(cameraInReport(section, undefined)).toBe(false);
  expect(cameraInReport(section, '')).toBe(false);
  expect(cameraInReport(section, 'resident')).toBe(false);
  expect(cameraInReport(section + '\n' + name, name)).toBe(false);
  expect(cameraInReport(header + '\n       1  GET /api/v1/other\n\nperson other: 1 request, 1 kind\n' + camera, name)).toBe(false);
  expect(cameraInReport(header + '\n\nBy route\n' + camera, name)).toBe(false);
  expect(cameraInReport(section.replace('resident', 'resident-extra'), name)).toBe(false);
  expect(cameraInReport(section + '/other', name)).toBe(false);
});
