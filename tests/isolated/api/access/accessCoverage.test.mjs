// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import Ajv2020 from 'ajv/dist/2020.js';
import yaml from 'js-yaml';
import express from 'express';
import request from 'supertest';
import { sharedScreenGrants } from '#apps/auth/sharedScreen.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { createAccessModelSources } from '#composition/access/accessModelSources.mjs';
import { createUnscopedPolicyAdministration } from '#composition/access/unscopedPolicyAdministration.mjs';
import { createAccessModel, createAccessModelRouter, createAdministration } from '../../../../__capabilities/iam/server/public.mjs';
import { settle, together } from '../../../../__capabilities/iam/server/application/AccessCoverage.mjs';
import { profiles, unscopedHousehold } from './_unscopedHousehold.mjs';

const contract = yaml.load(readFileSync('__capabilities/iam/api.contract.yml', 'utf8'));
const validCoverage = new Ajv2020({ allowUnionTypes: true, strict: false }).compile(contract.operations
  .find(row => row.operationId === 'iam.model.coverage').http.responses[200].content['application/json'].schema);

// One invented household: pat is a teacher who may map tags on phone A, and may read them anywhere.
const householdId = 'home';
const leaf = (id, extra = {}) => ({ id, label: 'Fixture ' + id, serviceId: id.split('.')[0], resourceType: 'device', scope: 'household', defaultRoles: [], effects: ['read'], sensitive: false,
  authority: null, operations: [], callerKinds: ['account', 'device', 'service'], surfaces: ['browser', 'service'], proof: ['session', 'device', 'service'], relationship: null, ...extra });
const leaves = [leaf('nfc.tags.map', { effects: ['write'] }), leaf('nfc.tags.remove', { effects: ['write'] }), leaf('nfc.tags.read'),
  leaf('nfc.taps.submit', { relationship: 'device-owner', callerKinds: ['account', 'device'], effects: ['write', 'execute'], defaultRoles: ['member'] }),
  leaf('nfc.tags.list', { relationship: 'device-owner', callerKinds: ['account', 'device'] }),
  leaf('records.read', { resourceType: 'person', scope: 'person', relationship: 'subject' }),
  leaf('door.open', { resourceType: 'router', proof: ['biometric_user'] }), leaf('admin.enter', { serviceId: 'iam', resourceType: 'app', authority: 'admin' })];
const entry = (operationId, operation, action, extra = {}) => ({ operationId, channel: 'http', operation, variant: '', action, access: 'protected', ...extra });
const operations = [entry('tag.map', 'POST /tag', 'nfc.tags.map', { additionalActions: ['nfc.tags.read'] }), entry('tag.remove', 'DELETE /tag', 'nfc.tags.remove', { additionalActions: ['nfc.tags.read'] }),
  entry('nfc.taps', 'POST /api/v1/device/:deviceId/nfc/taps', 'nfc.taps.submit',
    { additionalActions: ['nfc.tags.read'], additionalActionConditions: { 'nfc.tags.read': 'tag_lookup' } }),
  entry('tag.read', 'GET /tag', 'nfc.tags.read'), entry('tag.list', 'GET /tags', 'nfc.tags.read'), entry('open', 'GET /open', null, { access: 'public' }),
  entry('page', '/tags', 'nfc.tags.read', { channel: 'spa' })];
let facts, root, runtime, app, targets, screens, workloads, identity, seen, rosterDown;
const people = { ola: ['owner', 'admin'], ada: ['admin'], pat: ['member'], sam: ['member'] };
const grant = (id, action, effect, grantee, extra = {}) => ({ id, action, scope: 'household', effect, mandatory: false, grantee, ...extra });
const change = fields => runtime.policies.activate(householdId, runtime.policies.read(householdId).revision, { ...runtime.policies.read(householdId), ...fields });
const pat = { kind: 'person', id: 'pat' };
const A = { type: 'device', id: 'A' };
const ask = async (path, status = 200) => {
  const { body, headers } = await request(app).get('/coverage' + path).expect(status);
  expect(headers['cache-control']).toBe('no-store');
  if (status === 200) expect(validCoverage(body), JSON.stringify(validCoverage.errors)).toBe(true);
  return body;
};
const of = (body, id) => { const { id: _id, ...row } = [...body.permissions, ...body.operations].find(item => item.id === id) ?? {}; return row; };
const phone = id => `/person/pat?targetType=device&targetId=${id}`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dayside-coverage-'));
  targets = ['A', 'B'].map(id => ({ type: 'device', id, label: 'Phone ' + id, householdId, binding: 'enrollment-' + id, ownerId: { A: 'pat', B: 'ada' }[id] }));
  screens = { paired: [{ id: 'den', label: 'Den', opens: [{ operation: 'GET /tag', area: 'tags', kind: 'view' }], areas: [] }] };
  workloads = [];
  rosterDown = false;
  const configService = { getDataDir: () => root, getHouseholdPath: (path, id) => join(root, id, path), getAllHouseholdIds: () => ['home'], householdExists: id => id === 'home' };
  const dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1, homes: [{ householdId, primary: true, personIds: Object.keys(people) }] });
  const extra = [{ id: 'grants.change', scope: 'household', authority: 'admin', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }];
  const catalog = { permissions: () => leaves, action: id => [...leaves, ...extra].find(row => row.id === id) };
  runtime = createAccessFoundation({ dataService, configService, catalog });
  runtime.memberships.write(householdId, { householdId, schema: 'household-memberships/v1', revision: 1, members: Object.entries(people).map(([personId, roles]) => ({
    householdId, personId, accountId: personId === 'sam' ? null : personId, storageKey: personId, ageClass: 'adult', active: true, revision: 1, roles })) });
  runtime.policies.activate(householdId, 0, {
    roles: [{ id: 'teacher', name: 'Teacher', direct: ['nfc.tags.map'], parents: [] }, { id: 'reader', name: 'Reader', direct: ['nfc.tags.read'], parents: [] }],
    groups: [], assignments: [{ id: 'pat.maps', roleId: 'teacher', subject: pat, resource: A, targetBinding: 'enrollment-A', subjectAccountId: 'pat' },
      { id: 'pat.reads', roleId: 'reader', subject: pat, resource: null }],
    grants: [...['admin.enter', 'grants.change'].map(id => grant(id, id, 'allow', { kind: 'role', id: 'admin' })), grant('own', 'records.read', 'allow', pat), grant('list', 'nfc.tags.list', 'allow', pat), grant('door', 'door.open', 'allow', pat)],
  });
  identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada'),
    session: { id: 'session', authMethod: 'passkey', proofAt: Date.now() }, evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
  const administration = createAdministration({ ...runtime, hash: value => createHash('sha256').update(JSON.stringify(value)).digest('hex'), history: () => [], current: () => true,
    eligibleTargets: async (_identity, role) => role.permissions[0].resourceType === 'device' ? targets : [], permissions: () => leaves, services: () => [],
    actions: () => leaves.map(row => ({ ...row, resource: { type: row.resourceType, id: { app: 'admin', router: 'door' }[row.resourceType] ?? null, householdId }, editable: false })),
    enrolledWorkloads: () => workloads, targetVersion: () => workloads,
    workloadTargets: async (_identity, role, subject) => workloads.filter(row => row.id === subject.id).flatMap(row => row.grants)
      .filter(row => row.action === role.permissions[0].id).map(row => ({ ...row.resource, householdId, label: 'Phone ' + row.resource.id })) });
  facts = {};
  seen = 0;
  app = express().use(createAccessModelRouter({
    authorize: async () => ({ allowed: true }),
    coverage: (_req, question) => { seen += 1; return administration.coverage(identity, { ...question, facts }); },
    model: async () => createAccessModel({ manifests: [{ owner: 'fixture', permissions: leaves, operations }], policy: runtime.policies.read(householdId),
      roster: rosterDown ? null : runtime.directory.snapshot(householdId), screens, reasons: { ...(rosterDown ? { people: 'member_list_unreadable' } : {}), ...(screens ? {} : { screens: 'pairing_records_unreadable' }) },
      services: [{ id: 'upkeep', name: 'Upkeep', calls: [{ entry: 'GET /tags when due', operation: 'GET /tags', conditional: true }] }] }),
  }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('one person', () => {
  it('answers the ordinary tap from the owner and phone checks while a lookup still needs read', async () => {
    change({ assignments: runtime.policies.read(householdId).assignments.filter(row => row.roleId !== 'reader') });
    for (const [path, status] of [['/person/pat', 'depends'], [phone('A'), 'covered'], [phone('B'), 'not_covered']]) {
      const answer = await ask(path);
      expect(of(answer, 'nfc.taps.submit').status).toBe(status);
      expect(of(answer, 'nfc.tags.read').status).toBe('not_covered');
      expect(of(answer, 'nfc.taps')).toEqual(status === 'not_covered' ? {} : {
        status: 'unknown', reason: 'condition_unverified',
      });
    }
    facts = { tag_lookup: true };
    expect(of(await ask(phone('A')), 'nfc.taps')).toEqual({ status: 'not_covered', missing: ['nfc.tags.read'] });
    facts = { tag_lookup: false };
    const ordinary = await ask(phone('A'));
    expect(of(ordinary, 'nfc.taps.submit')).toEqual({ status: 'covered' });
    expect(of(ordinary, 'nfc.taps')).toEqual({}); // No override of the primary answer.
    expect(of(await ask(phone('A')), 'tag.map')).toEqual({ status: 'not_covered', missing: ['nfc.tags.read'] });
    rosterDown = true;
    expect(of(await ask(phone('A')), 'nfc.taps.submit').status).toBe('unknown');
  });

  it('is covered on the phone the role is limited to, not on another, and depends when none is chosen', async () => {
    const onA = await ask(phone('A'));
    expect(onA.target).toEqual({ ...A, label: 'Phone A', verified: true });
    expect(of(onA, 'nfc.tags.map')).toEqual({ status: 'covered' });
    const onB = await ask(phone('B'));
    expect(of(onB, 'nfc.tags.map')).toEqual({ status: 'not_covered' });
    const none = await ask('/person/pat');
    expect(none.target).toBeNull();
    expect(of(none, 'nfc.tags.map')).toEqual({ status: 'depends', limits: [{ kind: 'target', type: 'device', only: [{ id: 'A', label: 'Phone A' }] }] });
    for (const body of [onA, onB, none]) {
      expect(of(body, 'nfc.tags.remove')).toEqual({ status: 'not_covered' });
      expect(of(body, 'nfc.tags.read')).toEqual({ status: 'covered' });
    }
    expect(seen).toBe(3);
  });

  it('says the same as the explanation of one decision', async () => {
    const administration = createAdministration({ ...runtime, hash: value => JSON.stringify(value), history: () => [], current: () => true, services: () => [], permissions: () => leaves,
      eligibleTargets: async () => targets, actions: () => leaves.map(row => ({ ...row, resource: { type: row.resourceType, id: null, householdId } })) });
    for (const id of ['A', 'B']) {
      const one = await administration.effective(identity, { subject: pat, action: 'nfc.tags.map', resource: { type: 'device', id }, revision: runtime.policies.read(householdId).revision });
      const covered = of(await ask(phone(id)), 'nfc.tags.map').status === 'covered';
      expect([id, covered]).toEqual([id, one.conditional && one.reason === 'unauthenticated']);
    }
  });

  it('is covered for an operation with two permissions only with both, on the same phone', async () => {
    // Nothing to add while the operation answers as its permission does.
    expect(of(await ask(phone('A')), 'tag.map')).toEqual({});
    change({ assignments: runtime.policies.read(householdId).assignments.filter(row => row.id !== 'pat.reads') });
    expect(of(await ask(phone('A')), 'nfc.tags.map')).toEqual({ status: 'covered' });
    expect(of(await ask(phone('A')), 'tag.map')).toEqual({ status: 'not_covered', missing: ['nfc.tags.read'] });
    expect(of(await ask('/person/pat'), 'tag.map')).toEqual({ status: 'not_covered', missing: ['nfc.tags.read'] });
    // Reading on the other phone does not help mapping on this one.
    change({ assignments: [...runtime.policies.read(householdId).assignments,
      { id: 'pat.reads.b', roleId: 'reader', subject: pat, resource: { type: 'device', id: 'B' }, targetBinding: 'enrollment-B', subjectAccountId: 'pat' }] });
    expect(of(await ask('/person/pat'), 'tag.map')).toEqual({ status: 'not_covered', missing: ['nfc.tags.map', 'nfc.tags.read'] });
  });

  it('needs both permissions on the phone that is asked about, wherever each of them comes from', async () => {
    const reads = (resource, extra = {}) => ({ id: 'reads.' + (resource?.id ?? 'all'), roleId: 'reader', subject: pat, resource, subjectAccountId: 'pat', ...extra });
    const maps = resource => ({ id: 'maps.' + (resource?.id ?? 'all'), roleId: 'teacher', subject: pat, resource, subjectAccountId: 'pat', ...(resource ? { targetBinding: 'enrollment-' + resource.id } : {}) });
    const B = { type: 'device', id: 'B' };
    // An operation is listed only where it differs, so ask for the answer it stands for.
    const answer = async path => { const body = await ask(path); const own = of(body, 'tag.map'); return own.status ? own : of(body, 'nfc.tags.map'); };
    const onlyA = { status: 'depends', limits: [{ kind: 'target', type: 'device', only: [{ id: 'A', label: 'Phone A' }] }] };

    change({ assignments: [maps(A), reads(A, { targetBinding: 'enrollment-A' })] });
    expect(await answer(phone('A'))).toEqual({ status: 'covered' });
    expect((await answer(phone('B'))).status).toBe('not_covered');
    expect(await answer('/person/pat')).toEqual(onlyA);

    change({ assignments: [maps(null), reads(A, { targetBinding: 'enrollment-A' })] });
    expect(await answer(phone('A'))).toEqual({ status: 'covered' });
    expect(await answer(phone('B'))).toEqual({ status: 'not_covered', missing: ['nfc.tags.read'] });
    expect(await answer('/person/pat')).toEqual(onlyA);

    change({ assignments: [maps(A), reads(B, { targetBinding: 'enrollment-B' })] });
    expect(await answer('/person/pat')).toEqual({ status: 'not_covered', missing: ['nfc.tags.map', 'nfc.tags.read'] });
    for (const id of ['A', 'B']) expect((await answer(phone(id))).status).toBe('not_covered');
  });

  it('a personal denial takes the action away and says so', async () => {
    change({ grants: [...runtime.policies.read(householdId).grants, grant('no', 'nfc.tags.map', 'deny', pat)] });
    expect(of(await ask(phone('A')), 'nfc.tags.map')).toEqual({ status: 'not_covered', reason: 'explicit_denial' });
    expect(of(await ask('/person/pat'), 'nfc.tags.map')).toEqual({ status: 'not_covered', reason: 'explicit_denial' });
  });

  it('names whose records, and which further proof, an action depends on', async () => {
    const body = await ask('/person/pat');
    expect(of(body, 'records.read')).toEqual({ status: 'depends', limits: [{ kind: 'owner', of: 'own' }] });
    expect(of(body, 'door.open')).toEqual({ status: 'depends', limits: [{ kind: 'proof', anyOf: ['biometric_user'] }] });
    expect(of(body, 'admin.enter')).toEqual({ status: 'not_covered' });
    expect(of(await ask('/person/ada'), 'admin.enter')).toEqual({ status: 'covered' });
  });

  it('an action kept for the phone\'s owner is covered on their own phone only', async () => {
    expect(of(await ask(phone('A')), 'nfc.tags.list')).toEqual({ status: 'covered' });
    expect(of(await ask(phone('B')), 'nfc.tags.list')).toEqual({ status: 'not_covered' });
    expect(of(await ask('/person/pat'), 'nfc.tags.list')).toEqual({ status: 'depends', limits: [
      { kind: 'target', type: 'device', except: [{ id: 'B', label: 'Phone B' }] }, { kind: 'owner', of: 'own' }] });
    // Whose phone it is cannot be known without verifying it.
    targets = [];
    expect(of(await ask(phone('A')), 'nfc.tags.list')).toEqual({ status: 'unknown', reason: 'target_unverified' });
    expect(of(await ask('/person/pat'), 'nfc.tags.list')).toEqual({ status: 'depends', limits: [{ kind: 'owner', of: 'own' }] });
  });

  it('a phone that cannot be verified is unknown where the phone decides, and only there', async () => {
    targets = targets.filter(row => row.id !== 'A');
    const body = await ask(phone('A'));
    expect(body.target).toEqual({ ...A, verified: false });
    expect(of(body, 'nfc.tags.map')).toEqual({ status: 'unknown', reason: 'target_unverified' });
    expect(of(body, 'nfc.tags.read')).toEqual({ status: 'covered' });
    expect(of(await ask('/person/pat'), 'nfc.tags.map').limits).toEqual([{ kind: 'target', type: 'device', only: [{ id: 'A', verified: false }] }]);
  });

  it('a rule for one target is never taken for a rule for all, whatever that target is called', async () => {
    for (const id of ['any-other-target', 'any-other-target~', '*']) {
      change({ assignments: [], grants: [...runtime.policies.read(householdId).grants.filter(row => row.id !== 'one'),
        grant('one', 'nfc.tags.remove', 'allow', pat, { scope: 'resource', resource: { type: 'device', id } })] });
      expect([id, of(await ask('/person/pat'), 'nfc.tags.remove')]).toEqual([id, { status: 'depends', limits: [{ kind: 'target', type: 'device', only: [{ id, verified: false }] }] }]);
      expect([id, of(await ask('/person/pat?targetType=device&targetId=' + encodeURIComponent(id)), 'nfc.tags.remove')]).toEqual([id, { status: 'unknown', reason: 'target_unverified' }]);
    }
  });

  it('a replaced phone is not the one the role was given for', async () => {
    targets = targets.map(row => ({ ...row, binding: 'replacement' }));
    expect(of(await ask(phone('A')), 'nfc.tags.map')).toEqual({ status: 'not_covered' });
  });

  it('a person with no account is not covered, with the reason', async () => {
    const body = await ask('/person/sam');
    expect(body).toMatchObject({ reason: 'no_account', counts: { covered: 0, depends: 0, unknown: 0 } });
  });

  it('refuses half a target or a mistyped one instead of answering for none', async () => {
    for (const query of ['?targetId=A', '?targetType=device', '?target=A', '?targetType=device&targetId=A&targetId=B']) await ask('/person/pat' + query, 400);
    await ask('/person/nobody', 404);
    await ask('/group/pat', 404);
    expect(seen).toBe(0);
  });
});

describe('what could not be read', () => {
  const allUnknown = (body, reason) => {
    expect(body.permissions).toHaveLength(leaves.length);
    expect(body.permissions.every(row => row.status === 'unknown' && row.reason === reason)).toBe(true);
    expect(body).toMatchObject({ reason, operations: [] });
    // The id that was asked about is repeated. Nothing else may name anybody.
    expect(JSON.stringify({ ...body, id: null })).not.toMatch(/\b(?:ada|ola|sam|Phone|enrollment)\b/);
  };

  it('an unreadable member list is unknown for everything, with no name, even for an id nobody has', async () => {
    rosterDown = true;
    allUnknown(await ask('/person/pat'), 'member_list_unreadable');
    allUnknown(await ask('/person/nobody'), 'member_list_unreadable');
    allUnknown(await ask(phone('A')), 'member_list_unreadable');
  });

  it('an area or a list does not make up for a review that failed', async () => {
    // The den opens every operation of one permission here, the service one of them.
    screens.paired[0].opens = ['GET /tag', 'GET /tags'].map(operation => ({ operation, area: 'tags', kind: 'view' }));
    expect(of(await ask('/screen/den'), 'tag.read').status).toBe('covered');
    rosterDown = true;
    allUnknown(await ask('/screen/den'), 'member_list_unreadable');
    allUnknown(await ask('/service/upkeep'), 'member_list_unreadable');
    rosterDown = false;
    identity = { ...identity, membership: runtime.directory.member(householdId, 'pat'), actor: { kind: 'account', id: 'pat' } };
    allUnknown(await ask('/screen/den'), 'review_not_allowed');
    allUnknown(await ask('/service/upkeep'), 'review_not_allowed');
  });

  it('a viewer who may not review gets unknown, not an empty answer', async () => {
    identity = { ...identity, membership: runtime.directory.member(householdId, 'pat'), actor: { kind: 'account', id: 'pat' } };
    allUnknown(await ask('/person/ola'), 'review_not_allowed');
    facts = { tag_lookup: true };
    const hidden = await ask(phone('A'));
    allUnknown(hidden, 'review_not_allowed');
    expect(hidden.operations).toEqual([]);
    expect(hidden.target).toEqual({ ...A, verified: false });
  });

  it('unreadable pairings leave a screen unknown, not closed', async () => {
    screens = null;
    const body = await ask('/screen/den');
    expect(body.reason).toBe('pairing_records_unreadable');
    expect(of(body, 'nfc.tags.read')).toEqual({ status: 'unknown', reason: 'pairing_records_unreadable' });
    expect(body.counts.covered).toBe(0);
  });
});

describe('a screen and a service', () => {
  it('are covered by the operations their areas and lists open', async () => {
    const den = await ask('/screen/den');
    expect(of(den, 'nfc.tags.read')).toEqual({ status: 'depends', limits: [{ kind: 'operations', reached: 1, of: 3 }] });
    expect(of(den, 'tag.read')).toEqual({ status: 'covered' });
    expect(of(den, 'tag.list')).toEqual({ status: 'not_covered' });
    expect(of(den, 'nfc.tags.map')).toEqual({ status: 'not_covered' });
    expect(of(await ask('/service/upkeep'), 'tag.list')).toEqual({ status: 'depends', limits: [{ kind: 'call', entry: 'GET /tags when due' }] });
    await ask('/screen/hall', 404);
  });

  it('a changed pairing is answered at once, with the same policy revision', async () => {
    const before = await ask('/screen/den');
    screens.paired[0].opens = [];
    const after = await ask('/screen/den');
    expect([of(before, 'tag.read').status, of(after, 'nfc.tags.read').status]).toEqual(['covered', 'not_covered']);
    expect(after.policyRevision).toBe(before.policyRevision);
  });

  it('a service with a scoped role is covered on the target its own key also names', async () => {
    const key = { workloadBinding: 'key', scope: 'resource', grantee: { kind: 'service', id: 'agent' } };
    workloads = [{ kind: 'service', id: 'agent', label: 'Agent', grants: [{ ...key, action: 'nfc.tags.map', resource: A }] }];
    change({ assignments: [{ id: 'agent.maps', roleId: 'teacher', subject: { kind: 'service', id: 'agent' }, resource: A, workloadBinding: 'key', workloadActions: ['nfc.tags.map'] }] });
    expect(of(await ask('/service/agent'), 'nfc.tags.map')).toEqual({ status: 'depends', limits: [{ kind: 'target', type: 'device', only: [{ id: 'A', label: 'Phone A' }] }] });
    expect(of(await ask('/service/agent'), 'nfc.tags.read')).toEqual({ status: 'not_covered' });
    // The role alone is not enough once the key no longer names the action.
    workloads = [{ ...workloads[0], grants: [{ ...key, action: 'nfc.tags.read', resource: A }] }];
    expect(of(await ask('/service/agent'), 'nfc.tags.map')).toEqual({ status: 'not_covered' });
  });
});

it('a changed place is answered at once, with the same policy revision', async () => {
  const before = await ask('/person/pat');
  const saved = runtime.memberships.read(householdId);
  runtime.memberships.write(householdId, { ...saved, revision: saved.revision + 1, members: saved.members.map(row => row.personId === 'pat' ? { ...row, roles: ['member', 'admin'], revision: 2 } : row) });
  const after = await ask('/person/pat');
  expect([of(before, 'admin.enter').status, of(after, 'admin.enter').status]).toEqual(['not_covered', 'covered']);
  expect(after.policyRevision).toBe(before.policyRevision);
});

describe('summing up', () => {
  const target = id => ({ target: { id } });
  it('never calls a partly unread answer covered or not covered', () => {
    expect(settle([{ status: 'covered' }, { status: 'unknown', reason: 'store_unreadable' }], 'device')).toEqual({ status: 'unknown', reason: 'store_unreadable' });
    expect(settle([], 'device').status).toBe('unknown');
  });
  it('names the exceptions when all other targets are covered', () => {
    expect(settle([{ status: 'covered' }, { status: 'not_covered', ...target('B') }], 'device')).toEqual({ status: 'depends', limits: [{ kind: 'target', type: 'device', except: [{ id: 'B' }] }] });
  });
  it('adds no refusal for other targets where one requirement has named them all', () => {
    const row = (id, ...cases) => ({ id, type: 'device', ...settle(cases, 'device'), cases });
    const onA = { status: 'covered', ...target('A') };
    expect(together([row('a', onA), row('b', onA)])).toEqual({ status: 'covered' });
    expect(together([row('a', onA), row('b', { status: 'covered' })])).toEqual({ status: 'covered' });
  });
  it('a lacking permission settles it, before one that could not be read', () => {
    expect(together([{ id: 'a', status: 'unknown', reason: 'x' }, { id: 'b', status: 'not_covered' }])).toEqual({ status: 'not_covered', missing: ['b'] });
  });
});

describe('without scoped sign-in, over the real contracts', () => {
  let house;
  afterEach(() => house?.remove());

  /** Both keep what they read. The clock stands still, so nothing they keep runs out. */
  function station(ownProfiles = structuredClone(profiles)) {
    const now = Date.now();
    const clock = () => now;
    house = unscopedHousehold(undefined, ownProfiles);
    const { configService, dataService } = house;
    configService.getHouseholdDevices = () => ({ devices: { panel: { fleet: true } } });
    const panel = { id: 'panel', credentialId: 'key', grants: sharedScreenGrants('panel', [{ id: 'media', act: false }]) };
    const survey = () => ({ routes: new Map(), rules: { ruleFor: () => null } });
    const sources = createAccessModelSources({ configService, dataService, clock, stations: { registry: { stations: async () => [panel] } }, readMode: () => ({ mode: 'warn', live: 'on' }) });
    const policy = createUnscopedPolicyAdministration({ configService, dataService, clock, readMode: () => ({ mode: 'warn' }), authorize: async () => ({ allowed: true }), sessionLive: () => true });
    sources.setAdvise(survey);
    policy.setAdvise(survey);
    const live = express().use((req, _res, next) => { req.user = { sub: 'adult-a', sid: 'session' }; next(); },
      createAccessModelRouter({ model: sources.model, coverage: policy.coverage, authorize: async () => ({ allowed: true }) }));
    const read = async path => {
      const start = performance.now();
      const { body, text } = await request(live).get(path).expect(200);
      return { body, text, ms: Math.round(performance.now() - start) };
    };
    return { sources, panel, read, dataService };
  }

  it('answers every permission in one request, and measures it', async () => {
    const { sources, read } = station();
    await read('/coverage/person/adult-b');
    const measured = {};
    for (const path of ['/permission-tree', '/operation-tree?channel=spa&rows=1', '/permissions/admin.enter', '/coverage/person/adult-a', '/coverage/person/adult-b', '/coverage/screen/panel', '/coverage/service/house-upkeep']) {
      const { body, text, ms } = await read(path);
      measured[path] = { bytes: text.length, gzip: gzipSync(text).length, ms, ...(body.counts ? { counts: body.counts, operations: body.operations.length } : {}) };
      if (process.env.MEASURE) writeFileSync(join(process.env.MEASURE, path.replaceAll(/[^a-z]+/g, '-') + '.json'), text);
      if (!body.counts) continue;
      expect(validCoverage(body), JSON.stringify(validCoverage.errors)).toBe(true);
      expect(body.permissions).toHaveLength((await sources.model()).summary().counts.permissions);
      expect([path, body.reason]).toEqual([path, null]);
    }
    if (process.env.MEASURE) writeFileSync(join(process.env.MEASURE, 'measured.json'), JSON.stringify(measured, null, 1));
    expect(measured['/coverage/person/adult-a'].counts.covered).toBeGreaterThan(measured['/coverage/person/adult-b'].counts.covered);
    expect(measured['/coverage/screen/panel'].counts.covered + measured['/coverage/screen/panel'].counts.depends).toBeGreaterThan(0);
  }, 60_000);

  it('does not answer a changed pairing or place from what was kept, though no policy revision tells of it', async () => {
    const own = structuredClone(profiles);
    const { read, panel, dataService } = station(own);
    const opened = ({ body }) => body.counts.covered + body.counts.depends;
    // The outline fills what is kept.
    await read('/permission-tree');
    const [paired, member] = [await read('/coverage/screen/panel'), await read('/coverage/person/adult-b')];
    panel.grants = [];
    own['adult-b'].roles = ['household-admin'];
    dataService.user.writeAtomic('profile', own['adult-b'], 'adult-b');
    const [closed, administrator] = [await read('/coverage/screen/panel'), await read('/coverage/person/adult-b')];
    expect(opened(paired)).toBeGreaterThan(0);
    expect(opened(closed)).toBe(0);
    expect([of(member.body, 'admin.enter').status, of(administrator.body, 'admin.enter').status]).toEqual(['not_covered', 'covered']);
    expect([closed.body.policyRevision, administrator.body.policyRevision]).toEqual([paired.body.policyRevision, member.body.policyRevision]);
  }, 60_000);
});
