import { expect, it } from 'vitest';
import { listedDocuments, registeredDocuments } from './explorerProof.mjs';

const entry = {
  operationId: 'fixture.read',
  'x-dayside-iam': { variants: { '': { action: 'fixture.read', access: 'protected' } } },
};

it('accepts a direct lowercase method and the public wildcard extension', () => {
  const publicEntry = { operationId: 'fixture.public', 'x-dayside-iam': { variants: { '': { action: null, access: 'public' } } } };
  expect(listedDocuments({ '/fixture': { get: entry, summary: 'Read' }, '/public': { 'x-dayside-any-method': publicEntry } })).toEqual([
    ['GET', '/fixture', '', 'fixture.read', null, 'protected', 'fixture.read'],
    ['*', '/public', '', 'fixture.public', null, 'public', null],
  ]);
});

it.each([
  ['a nested standard method', { additionalOperations: { GET: entry } }],
  ['an uppercase direct method', { GET: entry }],
  ['a nested wildcard', { additionalOperations: { 'x-dayside-any-method': entry } }],
  ['a nested literal star', { additionalOperations: { '*': entry } }],
])('rejects %s before normalizing the method', (_, item) => {
  expect(() => listedDocuments({ '/fixture': item })).toThrow();
});

function fixture() {
  const operation = { channel: 'http', surfaceId: 'http.fixture', operation: 'GET /fixture/:id', variant: '',
    operationId: 'fixture.read', access: 'protected', action: 'fixture.read' };
  const permission = { id: operation.action, scope: 'household', resourceType: 'device', relationship: 'device-owner' };
  return {
    contracts: [operation],
    actions: [{ id: permission.id, callerKinds: ['account'], surfaces: ['browser'] }],
    manifests: [{ permissions: [permission], operations: [{ ...operation, http: {} }] }],
    members: [{ active: true, accountId: 'admin', personId: 'admin', roles: ['owner'] }],
    effectiveSubjects: [{ kind: 'person', id: 'admin', actions: [] }],
    policy: { grants: [{ action: permission.id, effect: 'allow', scope: 'household', grantee: { kind: 'role', id: 'owner' } }] },
  };
}

it('does not count an owner grant when the trace has no verified device', () => {
  expect(registeredDocuments(fixture())).toEqual([]);
});

it('rejects a personal denial alongside the starter owner grant', () => {
  const input = fixture();
  input.manifests[0].permissions[0].resourceType = 'router';
  input.policy.grants.push({ action: 'fixture.read', scope: 'household', effect: 'deny', grantee: { kind: 'person', id: 'admin' } });
  expect(() => registeredDocuments(input)).toThrow();
});

it('rejects a grant and review that refer to different device IDs', () => {
  const input = fixture();
  input.policy.grants.push({ action: 'fixture.read', effect: 'allow', scope: 'resource', grantee: { kind: 'account', id: 'admin' },
    resource: { type: 'device', id: 'first' } });
  input.effectiveSubjects[0].actions.push({ id: 'fixture.read', resources: [{ type: 'device', id: 'second' }] });
  expect(() => registeredDocuments(input)).toThrow();
});

it('requires a fresh review of trace assumptions when a device target becomes available', () => {
  const input = fixture();
  input.effectiveSubjects[0].actions.push({ id: 'fixture.read', resources: [{ type: 'device', id: 'first' }] });
  expect(() => registeredDocuments(input)).toThrow(/reviewed device target/);
});
