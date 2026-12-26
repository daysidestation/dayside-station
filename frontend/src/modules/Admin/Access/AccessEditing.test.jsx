import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import PrincipalPage from './PrincipalPage.jsx';
import RolePage from './RolePage.jsx';
import PolicyHistory from './PolicyHistory.jsx';
import AccessNotFound from './AccessNotFound.jsx';
import { NewRolePage } from './RoleEditing.jsx';
import { summarize } from './ChangeReview.jsx';
import { lockOf } from './usePolicyEditing.js';
import { fixtureModel, policyInOff, policyNow, previewFixture, resetFixtures } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin, policyServer } from './accessTestKit.jsx';

const POLICY = '=api/v1/admin/access';
const SAVED = { 'api/v1/admin/access/model': { ...fixtureModel, policySaved: true, policyRevision: 4 } };
const reload = vi.fn();
afterEach(() => { cleanup(); vi.useRealTimers(); respond.mockReset(); resource.mockReset(); reload.mockReset(); resetFixtures(); });

function open(element, at, path, overrides = {}) {
  resource.mockImplementation(fixtureResource({ ...SAVED, ...overrides }, { reload }));
  respond.mockImplementation(policyServer());
  return render(inAdmin(element, { at, path }));
}
const person = (id, overrides) => open(<PrincipalPage kind="person" />, `/admin/access/person/${id}`, '/admin/access/person/:id', overrides);
const role = (id, overrides) => open(<RolePage />, `/admin/access/role/${id}`, '/admin/access/role/:id', overrides);
const sent = route => respond.mock.calls.filter(([path]) => path === `api/v1/admin/access/${route}`).map(([, init]) => init.data);
const click = async element => { await act(async () => { fireEvent.click(element); }); };
const how = () => within(screen.getByRole('region', { name: 'How this person gets access' }));

it('shows the roles on the profile beside the policy’s, and says which of the two decides today', () => {
  person('adult-three');
  expect(how().getByText(/Today’s checks decide for this person, from the Assigned Roles on their profile\. The access policy below is what warnings judge by; it blocks nothing\./)).toBeTruthy();
  const profile = how().getByText('Assigned Roles on the profile').parentElement;
  expect(profile.querySelector('.access__run').textContent).toBe('member');
  expect(profile.textContent).toMatch(/used by today’s checks/);
  // In the policy: Member from the member list, with nothing to remove; Helper by assignment, removable.
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(false);
  expect(how().queryByRole('button', { name: 'Remove role member' })).toBeNull();
  expect(how().getByText('as a household member with this role; set on the member list')).toBeTruthy();
});

it('takes a role away through a preview in plain words, then publishes and reloads the page', async () => {
  person('adult-three');
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'revoke', assignmentId: 'assignment.adult-three.helper', householdId: 'home' } }]);
  const review = within(screen.getByRole('region', { name: 'Review the change' }));
  expect(review.getByText('Take the role “Helper” away from adult-three.')).toBeTruthy();
  expect(review.getByText('What changes for people')).toBeTruthy();
  expect(review.getByText('loses').parentElement.textContent).toBe('loses school.reports.writeschool.drafts.write');
  // Nothing else can be started while a change is on screen, and nothing is saved yet.
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(true);
  expect(sent('activate')).toEqual([]);
  await click(review.getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toEqual([{ revision: 4, digest: previewDigest }]);
  expect(screen.getByRole('status').textContent).toMatch(/Published\. The policy is now revision 5\. Warnings judge by the new revision within a few seconds/);
  expect(reload).toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Review the change' })).toBeNull();
});
const previewDigest = previewFixture({ kind: 'revoke', assignmentId: 'assignment.adult-three.helper', householdId: 'home' }).digest;

it('gives a role with an explicit household-wide assignment, and says who gains what', async () => {
  person('adult-two');
  fireEvent.click(how().getByRole('textbox', { name: 'Role to give' }));
  const options = await screen.findAllByRole('option');
  expect(options.map(option => option.textContent)).toEqual(['Helper', 'Tutor', 'Tag keeper (bound to one device)', 'Reader', 'Older reader']);
  expect(how().getByText(/A role with a permission bound to one device cannot be assigned yet/)).toBeTruthy();
  expect(options[2].getAttribute('data-combobox-disabled')).toBe('true');
  await click(options[1]);
  await click(how().getByRole('button', { name: 'Review' }));
  const [{ candidate }] = sent('preview');
  expect(candidate).toMatchObject({ kind: 'assign', householdId: 'home', assignment: { roleId: 'tutor', subject: { kind: 'person', id: 'adult-two' }, resource: null } });
  expect(candidate.assignment.id).toMatch(/^assignment\./);
  expect(screen.getByText('Give the role “Tutor” to adult-two.')).toBeTruthy();
});

it('sets a personal allow or deny from a control that shows the setting in force', async () => {
  person('adult-three');
  const setting = how().getByRole('radiogroup', { name: 'Personal setting for finance.reports.read' });
  expect(within(setting).getByRole('radio', { name: 'Allow' }).checked).toBe(true);
  expect(setting.closest('li').textContent).toMatch(/Allowed, by the personal setting/);
  // The ones still following roles are folded away, each with the same control.
  expect(how().getByText('11 following this person’s roles')).toBeTruthy();
  const other = how().getByRole('radiogroup', { name: 'Personal setting for finance.history.read' });
  expect(within(other).getByRole('radio', { name: 'Follow roles' }).checked).toBe(true);
  expect(other.closest('li').textContent).toMatch(/Not allowed, no role gives it/);
  await click(within(setting).getByRole('radio', { name: 'Deny' }));
  expect(sent('preview')[0].candidate).toEqual({ personId: 'adult-three', action: 'finance.reports.read', effect: 'deny', householdId: 'home' });
  expect(screen.getByText('Deny adult-three this permission personally, whatever their roles give.')).toBeTruthy();
  expect(how().getByText(/can be set for the money permissions that are plain reads/)).toBeTruthy();
});

it('says why an administrator cannot change their own access, and why a child is given no role', () => {
  person('adult-one');
  expect(how().getByRole('textbox', { name: 'Role to give' }).disabled).toBe(true);
  expect(how().getByText(/This is the sign-in you are using\. An administrator cannot give themself a role/)).toBeTruthy();
  expect(how().queryByRole('radiogroup')).toBeNull();
  expect(how().getByText(/only for another adult who can sign in, and only for the money permissions that are plain reads/)).toBeTruthy();
  cleanup();
  person('child-one');
  expect(how().getByText(/Roles are given to adults who can sign in/)).toBeTruthy();
  cleanup();
  person('child-two');
  expect(how().getByText(/has no account, so a role would give them nothing/)).toBeTruthy();
});

it('shows the editors switched off in Off, with the reason, and asks the server nothing', async () => {
  person('adult-three', { [POLICY]: policyInOff() });
  expect(how().getByText(/The station is in Off, so the policy is shown and cannot be changed\. Switch to Warn on the Access overview to edit it\./)).toBeTruthy();
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(true);
  expect(how().getByRole('textbox', { name: 'Role to give' }).disabled).toBe(true);
  expect(how().getByRole('button', { name: 'Review' }).disabled).toBe(true);
  expect(respond).not.toHaveBeenCalled();
});

it('reads the policy again and says so when it changed somewhere else', async () => {
  person('adult-three');
  respond.mockImplementation(policyServer({ preview: [409, { status: 409 }] }));
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  expect(screen.getByRole('alert').textContent).toMatch(/changed somewhere else while this was open\. It has been read again and nothing was published/);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('region', { name: 'Review the change' })).toBeNull();
  await click(within(screen.getByRole('alert')).getByRole('button', { name: 'Close' }));
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(false);
});

it.each([
  [[409, { code: 'read_only_in_off' }], /The station is in Off now/],
  [[403, { status: 403 }], /The server refused this change, and nothing was saved/],
  [[401, { code: 'unauthenticated' }], /Sign in again/],
  [[503, { code: 'contracts_invalid' }], /A contract file cannot be read, so publishing is paused/],
  [[503, { code: 'policy_unavailable' }], /could not check or save this change just now\. Nothing was changed/],
])('says what became of a change the server did not take (%j)', async (refusal, text) => {
  person('adult-three');
  respond.mockImplementation(policyServer({ activate: refusal }));
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  await click(screen.getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('alert').textContent).toMatch(text);
  expect(screen.queryByText(/Published/)).toBeNull();
});

it('says so when the policy cannot be read for editing, and keeps the page', () => {
  person('adult-three', { [POLICY]: 403 });
  expect(how().getByText('Only an administrator can change the access policy. This sign-in cannot.')).toBeTruthy();
  expect(how().queryByRole('button', { name: /Remove role/ })).toBeNull();
  expect(screen.getByRole('region', { name: 'What this person can do' })).toBeTruthy();
  cleanup();
  person('adult-three', { [POLICY]: 503 });
  expect(how().getByText(/could not be read just now, so it cannot be changed from here/)).toBeTruthy();
  fireEvent.click(how().getByRole('button', { name: 'Retry' }));
  expect(reload).toHaveBeenCalledTimes(1);
});

it('leaves a shared screen and a background service with nothing to edit, and reads no policy for them', () => {
  open(<PrincipalPage kind="screen" />, '/admin/access/screen/screen-a', '/admin/access/screen/:id');
  expect(screen.queryByRole('button', { name: /Remove|Review|Edit/ })).toBeNull();
  expect(resource.mock.calls.some(([path]) => path === 'api/v1/admin/access')).toBe(false);
});

it('keeps a built-in role read-only and says where its holders come from', () => {
  role('admin');
  expect(screen.getByText(/Built-in roles are not edited here/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit this role' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retire this role' })).toBeNull();
});

it('edits a custom role’s name, parents and permissions, sending the stored role back whole', async () => {
  role('tutor');
  await click(screen.getByRole('button', { name: 'Edit this role' }));
  // Nothing changed yet, so there is nothing to review.
  expect(screen.getByRole('button', { name: 'Review changes' }).disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: ' Reading tutor ' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Filter permissions' }), { target: { value: 'school.labels.read' } });
  await click(screen.getByRole('checkbox', { name: 'school.labels.read' }));
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'saveRole', householdId: 'home',
    role: { id: 'tutor', name: 'Reading tutor', parents: [], selectors: [], direct: ['school.items.write', 'school.notes.write', 'school.labels.read'] } } }]);
  const review = within(screen.getByRole('region', { name: 'Review the change' }));
  expect(review.getByText('Change the role “Reading tutor”.')).toBeTruthy();
  expect(review.getByText(/Renamed from “Tutor”/)).toBeTruthy();
  expect(review.getByText(/It gains/).textContent).toBe('It gains school.labels.read');
  expect(review.getByText('Nobody’s access changes with this.')).toBeTruthy();
  // The permissions offered are the ones a role may carry; a sensitive one is not among them.
  fireEvent.change(screen.getByRole('textbox', { name: 'Filter permissions' }), { target: { value: 'iam.settings.write' } });
  expect(screen.queryByRole('checkbox', { name: 'iam.settings.write' })).toBeNull();
});

it('retires a custom role nobody holds, and says why one that is held cannot be', async () => {
  role('helper');
  expect(screen.getByRole('button', { name: 'Retire this role' }).disabled).toBe(true);
  expect(screen.getByText('This role is given to adult-three, teen-one. Take it away on that person’s page first.')).toBeTruthy();
  cleanup();
  role('tutor');
  await click(screen.getByRole('button', { name: 'Retire this role' }));
  expect(sent('preview')[0].candidate).toEqual({ kind: 'retireRole', roleId: 'tutor', householdId: 'home' });
  expect(screen.getByText('Retire the role “Tutor”.')).toBeTruthy();
});

it('shows a role’s editor switched off in Off', () => {
  role('tutor', { [POLICY]: policyInOff() });
  expect(screen.getByText(/The station is in Off, so the policy is shown and cannot be changed/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Edit this role' }).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Retire this role' }).disabled).toBe(true);
});

it('creates a custom role whose id comes from its name and does not collide', async () => {
  open(<NewRolePage />, '/admin/access/new-role', '/admin/access/new-role');
  expect(screen.getByRole('button', { name: 'Review changes' }).disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Helper' } });
  expect(screen.getByText('helper-2')).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Story reader' } });
  expect(screen.getByText('story-reader')).toBeTruthy();
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(sent('preview')[0].candidate).toEqual({ kind: 'saveRole', householdId: 'home', role: { id: 'story-reader', name: 'Story reader', direct: [], parents: [], selectors: [] } });
  expect(screen.getByText('Create the role “Story reader”.')).toBeTruthy();
  expect(screen.getByText('It names no permission by id.')).toBeTruthy();
  await click(screen.getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('status').textContent).toMatch(/now revision 5/);
  expect(screen.getByRole('link', { name: 'the role’s page' }).getAttribute('href')).toBe('/admin/access/role/story-reader');
});

it('lists the saved revisions newest first and goes back to one through the same review', async () => {
  const { container } = open(<PolicyHistory />, '/admin/access/history', '/admin/access/history');
  const rows = [...container.querySelectorAll('.access__history .access__rows > li')];
  expect(rows.map(row => row.querySelector('.access__revision').textContent)).toEqual(['Revision 4', 'Revision 3', 'Revision 2', 'Revision 1']);
  expect(within(rows[0]).getByText('current')).toBeTruthy();
  expect(within(rows[0]).queryByRole('button')).toBeNull();
  expect(rows[0].textContent).toMatch(/Changed access for 1 person\./);
  expect(rows[3].textContent).toMatch(/Saved when Warn was switched on, from the member profiles and each permission’s default roles\./);
  await click(within(rows[1]).getByRole('button', { name: 'Go back to this' }));
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'restore', sourceRevision: 3, householdId: 'home' } }]);
  const review = within(screen.getByRole('region', { name: 'Review the change' }));
  expect(review.getByRole('heading', { name: 'Go back to revision 3' })).toBeTruthy();
  expect(review.getByText('loses').parentElement.textContent).toBe('loses finance.reports.read');
  await click(review.getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toMatch(/now revision 5/);
});

it('shows the history read-only in Off, and refused to somebody who is not an administrator', () => {
  open(<PolicyHistory />, '/admin/access/history', '/admin/access/history', { [POLICY]: policyInOff() });
  expect(screen.getByText(/The station is in Off/)).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Go back to this' }).every(button => button.disabled)).toBe(true);
  cleanup();
  open(<PolicyHistory />, '/admin/access/history', '/admin/access/history', { 'api/v1/admin/access': 403 });
  expect(screen.getByRole('alert').textContent).toMatch(/Only an administrator can read the access model/);
  expect(screen.queryByRole('button', { name: 'Go back to this' })).toBeNull();
});

it('keeps an address no page answers inside the Access view', () => {
  const { container } = open(<AccessNotFound />, '/admin/access/roles/helper', '/admin/access/*');
  expect(screen.getByRole('status').textContent).toMatch(/There is no Access page at this address/);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('/admin/access/roles/helper');
  expect(hrefs(container)).toEqual(['/admin/access']);
});

it('summarizes a preview from what the server answered, and invents nothing', () => {
  const policy = policyNow();
  expect(summarize({ diff: { kind: 'saveRole', roleChanges: [] }, changes: [] }, policy.roles)).toEqual({ title: 'Review this change', lines: [], people: [], nobody: true });
  const moved = summarize({ diff: { kind: 'assign', assignmentChanges: [{ before: null, after: { id: 'a', roleId: 'unknown-role', subject: { kind: 'group', id: 'policy.staff' }, resource: { type: 'device', id: 'd1' } } }] },
    changes: [
      { subject: { kind: 'person', id: 'p1' }, action: 'x.read', before: { effect: 'deny' }, after: { effect: 'allow', access: 'unavailable' } },
      { subject: { kind: 'person', id: 'p1' }, action: 'y.read', before: { effect: 'allow' }, after: { effect: 'allow' } },
      { subject: { kind: 'person', id: 'p2' }, action: 'y.read', before: { effect: 'allow' }, after: { effect: 'allow' } },
    ] }, policy.roles);
  expect(moved.lines).toEqual([{ text: 'Give the role “unknown-role” to the group policy.staff.', detail: 'Only on device d1.' }]);
  expect(moved.people).toEqual([{ id: 'p1', kind: 'person', gains: ['x.read'], loses: [], cannotUse: true }]);
  expect(moved.nobody).toBe(false);
});

it('locks editing for each reason the server would refuse it', () => {
  expect(lockOf({ data: policyNow() })).toBeNull();
  expect(lockOf({ data: policyInOff() }).reason).toBe('off');
  expect(lockOf({ data: policyNow({ policySaved: false }) }).reason).toBe('unsaved');
  expect(lockOf({ data: policyNow({ canChange: false }) }).reason).toBe('not_allowed');
  expect(lockOf({ data: policyNow({ mode: undefined }) })).toBeNull();
  expect(lockOf({ error: { status: 401 } }).reason).toBe('refused');
  expect(lockOf({ error: { status: 503 } })).toMatchObject({ reason: 'unavailable', retry: true });
});

it('lets an assignment that is not in force be taken away, and names a role that gives nothing yet', () => {
  const policy = policyNow();
  const idle = { id: 'assignment.adult-two.tutor', roleId: 'tutor', subject: { kind: 'person', id: 'adult-two' }, resource: null, personId: 'adult-two', available: false };
  person('adult-two', { [POLICY]: { ...policy, unavailableAssignments: [idle], householdRoles: policy.householdRoles.filter(id => id !== 'helper'),
    roles: policy.roles.map(row => (row.id === 'helper' ? { ...row, direct: [], inherited: [] } : row)) } });
  expect(how().getByText(/not in force: this person cannot use it as things stand/)).toBeTruthy();
  expect(how().getByRole('button', { name: 'Remove role tutor' }).disabled).toBe(false);
  fireEvent.click(how().getByRole('textbox', { name: 'Role to give' }));
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Helper (gives no permission yet)', 'Tag keeper (bound to one device)', 'Reader', 'Older reader']);
});

it('holds the controls after a publish until the policy has been read again, and closes a role form opened on an older policy', async () => {
  // The policy on screen stays at revision 4 here, as it does until the reload lands.
  const frozen = policyNow();
  person('adult-three', { [POLICY]: frozen });
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  await click(screen.getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('status').textContent).toMatch(/now revision 5/);
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(true);
  cleanup();
  resetFixtures();
  const view = role('tutor', { [POLICY]: frozen });
  await click(screen.getByRole('button', { name: 'Edit this role' }));
  expect(screen.getByRole('textbox', { name: 'Name' })).toBeTruthy();
  resource.mockImplementation(fixtureResource({ ...SAVED, [POLICY]: { ...frozen, revision: 5 } }, { reload }));
  view.rerender(inAdmin(<RolePage />, { at: '/admin/access/role/tutor', path: '/admin/access/role/:id' }));
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Edit this role' })).toBeTruthy();
});
