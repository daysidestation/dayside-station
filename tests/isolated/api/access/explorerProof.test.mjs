import { expect, it } from 'vitest';
import { checkDocuments, listedDocuments, registeredDocuments } from './explorerProof.mjs';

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

it.each([
  ['omitted', undefined],
  ['duplicated', { in: 'body', name: 'op', value: 'read' }],
])('rejects an %s selector in a listed variant', (_, selector) => {
  const read = { access: 'protected', action: 'fixture.read', selector: { in: 'body', name: 'op', value: 'read' } };
  const remove = { access: 'protected', action: 'fixture.remove', selector };
  const post = { operationId: 'fixture', 'x-dayside-iam': { variants: { read, remove } } };
  expect(() => listedDocuments({ '/fixture': { post } })).toThrow(/selector/);
});

it('rejects a missing selector even when another variant of the same operation is listed', () => {
  const listed = listedDocuments({ '/fixture': { post: entry } });
  const expected = [...listed, ['POST', '/fixture', 'remove', 'fixture.read', null, 'protected', 'fixture.read']];
  expect(() => checkDocuments(expected, listed)).toThrow(/missing Explorer documents/);
});

it.each(['expected', 'listed'])('rejects a duplicate selector in the %s rows', side => {
  const rows = listedDocuments({ '/fixture': { post: entry } });
  const duplicate = [...rows, ...rows];
  expect(() => checkDocuments(side === 'expected' ? duplicate : rows, side === 'listed' ? duplicate : rows))
    .toThrow(/duplicate/);
});

it('rejects a forged alias of a public wildcard document', () => {
  const health = { operationId: 'fixture.health', 'x-dayside-iam': { variants: { '': { access: 'public', action: null } } } };
  const alias = { operationId: 'fixture.alias', 'x-dayside-iam': { ...health['x-dayside-iam'], registeredOperationId: health.operationId } };
  const paths = { '/health': { 'x-dayside-any-method': health } };
  const listed = listedDocuments({ ...paths, '/alias': { 'x-dayside-any-method': alias } });
  expect(() => checkDocuments(listedDocuments(paths), listed)).toThrow(/unexpected Explorer documents/);
});

it('rejects a document for a device the owner cannot target', () => {
  const expected = registeredDocuments(fixture());
  const listed = listedDocuments({ '/fixture/{id}': { get: entry } });
  expect(() => checkDocuments(expected, listed)).toThrow(/unexpected Explorer documents/);
});

it('excludes a device action outside the declared starter role', () => {
  expect(registeredDocuments(fixture())).toEqual([]);
});

it('includes the household template while requiring the owner grant and account browser support', () => {
  const input = fixture();
  const permission = input.manifests[0].permissions[0];
  Object.assign(permission, { defaultRoles: ['owner'], callerKinds: ['account', 'device'], surfaces: ['browser', 'service'] });
  expect(registeredDocuments(input)).toEqual([['GET', '/fixture/{id}', '', 'fixture.read', null, 'protected', 'fixture.read']]);
  expect(registeredDocuments({ ...input, policy: { grants: [] } })).toEqual([]);
  for (const change of [{ callerKinds: ['device'] }, { surfaces: ['service'] }, { defaultRoles: ['member'] }]) {
    const restricted = structuredClone(input);
    Object.assign(restricted.manifests[0].permissions[0], change);
    expect(registeredDocuments(restricted)).toEqual([]);
  }
});

it.each([{ scope: 'system' }, { effects: ['impersonate'] }])(
  'does not let a registration hide a declared household operation with %j', override => {
    const input = fixture();
    input.manifests[0].permissions[0].resourceType = 'router';
    Object.assign(input.contracts[0], override);
    expect(() => registeredDocuments(input)).toThrow(/registration disagrees/i);
  },
);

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
