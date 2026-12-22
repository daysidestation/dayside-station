import { expect, it } from 'vitest';
import { createAssignmentTargets } from '../../../../__capabilities/iam/server/application/AssignmentTargets.mjs';

const sam = { personId: 'sam', accountId: 'sam-account', active: true, ageClass: 'adult' };
const identity = { householdId: 'home', actor: { kind: 'account', id: 'owner' } };
const entry = (id, serviceId, resourceType) => ({ id, serviceId, resourceType });
const calendar = entry('calendar.read', 'calendar', 'router'), tags = entry('nfc.tags.map', 'nfc', 'device');
const assignment = { id: 'a', roleId: 'helper', subject: { kind: 'person', id: 'sam' }, resource: null };
const verify = (permissions, held = () => true) => createAssignmentTargets({
  eligibleTargets: async () => [], externalSubject: async () => null, workloadTargets: async () => [],
  directory: { member: () => sam, forAccount: () => sam }, canDelegate: async (_identity, _policy, row) => held(row.id),
  accessService: {}, householdWide: row => row.resourceType === 'router',
}).verify(identity, {}, {}, assignment, { future: [], permissions }, { newGrant: true });

it('assigns a household service role across the household', async () => {
  expect(await verify([calendar])).toMatchObject({ people: [sam], assignment: { resource: null, subjectAccountId: 'sam-account' } });
});

it('refuses a household-wide grant of a device permission, alone or mixed in', async () => {
  expect(await verify([tags])).toEqual({ status: 403 });
  expect(await verify([calendar, tags])).toEqual({ status: 403 });
});

it('refuses a permission the administrator does not hold', async () => {
  expect(await verify([calendar], id => id !== calendar.id)).toEqual({ status: 403 });
});
