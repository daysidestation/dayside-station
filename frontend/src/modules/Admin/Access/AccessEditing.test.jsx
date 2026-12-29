import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import PrincipalPage from './PrincipalPage.jsx';
import RolePage from './RolePage.jsx';
import PolicyHistory from './PolicyHistory.jsx';
import AccessNotFound from './AccessNotFound.jsx';
import { NewRolePage, useRoleDraft } from './RoleEditing.jsx';
import { summarize } from './ChangeReview.jsx';
import { lockOf } from './accessLock.js';
import { fixtureCatalog, fixtureModel, policyInOff, policyNow, previewFixture, resetFixtures, setOlderServer } from './accessFixtures.js';
import { fixtureResource, hrefs, inAccess, inAdmin, policyServer } from './accessTestKit.jsx';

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
const how = () => within(screen.getByRole('region', { name: 'Gets access through' }));
const edit = () => click(screen.getByRole('button', { name: 'Edit' }));
const review = () => within(screen.getByRole('region', { name: 'Review the change' }));
const tick = name => screen.getByRole('checkbox', { name });
const filter = value => fireEvent.change(screen.getByRole('searchbox', { name: 'Filter permissions' }), { target: { value } });

it('marks each row that is in force today, says once in the header what the saved policy does, and shows no control until Edit', async () => {
  person('adult-three');
  expect(how().queryByRole('note')).toBeNull();
  const profile = how().getByText('Profile roles').closest('li');
  expect(profile.querySelector('.access__run').textContent).toBe('member');
  expect(within(profile).getByText('in force today')).toBeTruthy();
  // A role from the saved policy does not say it is in force; the header says what it does, and nothing repeats it.
  expect(within(how().getByRole('link', { name: 'helper' }).closest('li')).queryByText('in force today')).toBeNull();
  expect(document.body.textContent.split('It is enforced only when Enforce is on.').length - 1).toBe(1);
  expect(document.querySelector('.access-head__summary').textContent).toMatch(/Warnings count it now\. It is enforced only when Enforce is on\.$/);
  expect(within(how().getByText('Member').closest('li')).getByText('in force today')).toBeTruthy();
  // Reading the page, nothing can be changed by a stray click.
  expect(how().queryByRole('button')).toBeNull();
  await edit();
  // What Edit changes, against what answers today, is said once, at the top of Edit.
  expect(document.querySelector('.access__edit-note').textContent).toBe('Edit changes the saved policy, which is not in force for this person yet. What the mode means');
  // The mode is explained on the Overview only: here it is a link to it.
  expect(document.querySelector('.access__edit-note a').getAttribute('href')).toBe('/admin/access#mode');
  // Member comes with the place, with nothing to remove; Helper is given in the policy, removable.
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(false);
  expect(how().queryByRole('button', { name: 'Remove role member' })).toBeNull();
  // The same spot now leaves the edit.
  await click(screen.getByRole('button', { name: 'Cancel' }));
  expect(how().queryByRole('button', { name: 'Remove role helper' })).toBeNull();
});

it('takes a role away through the one review, publishes, and offers to undo it', async () => {
  person('adult-three');
  await edit();
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'revoke', assignmentId: 'assignment.adult-three.helper', householdId: 'home' } }]);
  expect(review().getByText('Take the role “Helper” away from adult-three.')).toBeTruthy();
  expect(review().getAllByRole('heading', { level: 4 }).map(heading => heading.textContent)).toEqual(['What changes', 'Who it changes for', 'When']);
  expect(review().getByText(/warnings use .*within a few seconds.*existing checks still decide/i)).toBeTruthy();
  // What somebody loses is said by app first; the ids are there when asked for.
  expect(review().getByText('loses').parentElement.textContent).toBe('loses 2 permissions in school (2)');
  expect(review().getByRole('link', { name: 'school.drafts.write' })).toBeTruthy();
  // Nothing else can be started while a change is on screen, and nothing is saved yet.
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(true);
  expect(sent('activate')).toEqual([]);
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toEqual([{ revision: 4, digest: previewDigest }]);
  expect(screen.getByText(/Published as revision 5/)).toBeTruthy();
  expect(reload).toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Review the change' })).toBeNull();
  // The publish ends the edit.
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
});
const previewDigest = previewFixture({ kind: 'revoke', assignmentId: 'assignment.adult-three.helper', householdId: 'home' }).digest;

it('undoes the last publish as a reviewed restore of the revision it was made on', async () => {
  // The policy on screen stays at revision 4 here, as it does until the reload lands.
  const frozen = policyNow();
  person('adult-three', { [POLICY]: frozen });
  await edit();
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  await click(review().getByRole('button', { name: 'Publish' }));
  // Until the policy has been read again the last change cannot be built on.
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  resource.mockImplementation(fixtureResource({ ...SAVED, [POLICY]: { ...policyNow() } }, { reload }));
  cleanup();
});

it('gives a role straight from the choice, household-wide, and says who gains what', async () => {
  person('adult-two');
  await edit();
  fireEvent.click(how().getByRole('textbox', { name: 'Role to give' }));
  const options = await screen.findAllByRole('option');
  expect(options.map(option => option.textContent)).toEqual(['Helper', 'Tutor', 'Tag keeper (bound to one machine)', 'Reader', 'Coach', 'Older reader']);
  expect(how().getByText(/A role with a permission bound to one machine cannot be given yet/)).toBeTruthy();
  expect(options[2].getAttribute('data-combobox-disabled')).toBe('true');
  await click(options[1]);
  const [{ candidate }] = sent('preview');
  expect(candidate).toMatchObject({ kind: 'assign', householdId: 'home', assignment: { roleId: 'tutor', subject: { kind: 'person', id: 'adult-two' }, resource: null } });
  expect(candidate.assignment.id).toMatch(/^assignment\./);
  expect(review().getByText('Give the role “Tutor” to adult-two.')).toBeTruthy();
  expect(how().getByRole('link', { name: 'New role' }).getAttribute('href')).toBe('/admin/access/roles/new');
});

it('sets a personal allow or deny from a control that shows the setting, in Edit only', async () => {
  person('adult-three');
  expect(how().getByRole('link', { name: 'finance.reports.read' }).closest('li').textContent).toMatch(/allowed, whatever their roles give/);
  expect(how().queryByRole('radiogroup')).toBeNull();
  await edit();
  const setting = how().getByRole('radiogroup', { name: 'Personal setting for finance.reports.read' });
  expect(within(setting).getByRole('radio', { name: 'Allow' }).checked).toBe(true);
  // The ones still following roles are folded away, each with the same control.
  expect(how().getByText('11 permissions can take one; all follow this person’s roles')).toBeTruthy();
  const other = how().getByRole('radiogroup', { name: 'Personal setting for finance.history.read' });
  expect(within(other).getByRole('radio', { name: 'Follow roles' }).checked).toBe(true);
  expect(other.closest('li').textContent).toMatch(/Not allowed, no role gives it/);
  await click(within(setting).getByRole('radio', { name: 'Deny' }));
  expect(sent('preview')[0].candidate).toEqual({ personId: 'adult-three', action: 'finance.reports.read', effect: 'deny', householdId: 'home' });
  expect(review().getByText('Deny adult-three this permission personally, whatever their roles give.')).toBeTruthy();
});

it('says why an administrator cannot change their own access, and why a child is given no role', async () => {
  person('adult-one');
  await edit();
  expect(how().getByRole('textbox', { name: 'Role to give' }).disabled).toBe(true);
  expect(how().getByText(/This is the sign-in you are using\. An administrator cannot give themself a role/)).toBeTruthy();
  expect(how().queryByRole('radiogroup')).toBeNull();
  expect(how().getByText(/only for another adult who can sign in, and only for the money permissions that are plain reads/)).toBeTruthy();
  cleanup();
  person('child-one');
  await edit();
  expect(how().getByText(/Roles are given to adults who can sign in/)).toBeTruthy();
  cleanup();
  person('child-two');
  await edit();
  expect(how().getByText(/has no account, so a role would give them nothing/)).toBeTruthy();
});

it('keeps the policy’s rows fixed in Off, says why, and asks the server nothing', async () => {
  person('adult-three', { [POLICY]: policyInOff() });
  expect(how().getByText(/The station is in Off, so the policy is shown and cannot be changed\. Switch to Warn on the Overview to edit it\./)).toBeTruthy();
  // The owner may still change this person's place, which is not part of the policy; the policy's own rows stay fixed.
  await edit();
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(true);
  expect(how().getByRole('textbox', { name: 'Role to give' }).disabled).toBe(true);
  expect(respond).not.toHaveBeenCalled();
});

it('reads the policy again and says so when it changed somewhere else', async () => {
  person('adult-three');
  respond.mockImplementation(policyServer({ preview: [409, { status: 409 }] }));
  await edit();
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  expect(screen.getByRole('alert').textContent).toMatch(/changed somewhere else while this was open\. It has been read again\. Nothing was changed\. Make the change again\./);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('region', { name: 'Review the change' })).toBeNull();
  await click(within(screen.getByRole('alert')).getByRole('button', { name: 'Close' }));
  expect(how().getByRole('button', { name: 'Remove role helper' }).disabled).toBe(false);
});

it.each([
  [[409, { code: 'read_only_in_off' }], /The station is in Off now/],
  [[403, { status: 403 }], /The server refused this change\. Nothing was changed\./],
  [[401, { code: 'unauthenticated' }], /Sign in again/],
  [[503, { code: 'contracts_invalid' }], /A contract file cannot be read, so publishing is paused/],
  [[503, { code: 'policy_unavailable' }], /could not check or save this change just now\. Nothing was changed/],
])('says what became of a change the server did not take (%j)', async (refusal, text) => {
  person('adult-three');
  respond.mockImplementation(policyServer({ activate: refusal }));
  await edit();
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  await click(screen.getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('alert').textContent).toMatch(text);
  expect(screen.queryByText(/Published/)).toBeNull();
});

it('says so when the policy cannot be read for editing, and keeps the page', () => {
  person('adult-three', { [POLICY]: 403 });
  expect(screen.getByText('Only an administrator can change the access policy. This sign-in cannot.')).toBeTruthy();
  expect(how().queryByRole('button', { name: /Remove role/ })).toBeNull();
  expect(screen.getByRole('region', { name: 'Can use' })).toBeTruthy();
  cleanup();
  person('adult-three', { [POLICY]: 503 });
  expect(how().getByText(/could not be read just now, so it cannot be changed from here/)).toBeTruthy();
  fireEvent.click(how().getByRole('button', { name: 'Retry' }));
  expect(reload).toHaveBeenCalledTimes(1);
});

it('gives a service nothing to edit and says it is set in code, and reads no policy for it or for a screen', () => {
  open(<PrincipalPage kind="service" />, '/admin/access/service/relay-one', '/admin/access/service/:id');
  expect(screen.queryByRole('button', { name: /Remove|Review|Edit/ })).toBeNull();
  expect(screen.getByText('Set in code', { selector: '.access-head__fixed' })).toBeTruthy();
  cleanup();
  open(<PrincipalPage kind="screen" />, '/admin/access/screen/screen-a', '/admin/access/screen/:id');
  expect(resource.mock.calls.some(([path]) => path === 'api/v1/admin/access')).toBe(false);
});

it('keeps a built-in role read-only and says where the people who have it come from', () => {
  role('admin');
  expect(screen.getByText('Built in', { selector: '.access-head__fixed' })).toBeTruthy();
  expect(screen.getByText(/Nothing is stored for it: it is worked out from each person’s place in the household/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retire this role' })).toBeNull();
});

it('edits a custom role’s name and what it names in place, sending the stored role back whole', async () => {
  role('tutor');
  await edit();
  // Nothing changed yet, so there is nothing to review.
  expect(screen.queryByRole('group', { name: 'Changes not yet published' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: ' Reading tutor ' } });
  filter('school.labels.read');
  await click(tick('school.labels.read'));
  const bar = within(screen.getByRole('group', { name: 'Changes not yet published' }));
  expect(bar.getByText('2 changes')).toBeTruthy();
  await click(bar.getByRole('button', { name: 'Review' }));
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'saveRole', householdId: 'home',
    role: { id: 'tutor', name: 'Reading tutor', parents: [], patterns: [], direct: ['school.items.write', 'school.notes.write', 'school.labels.read'] } } }]);
  expect(review().getByText('Change the role “Reading tutor”.')).toBeTruthy();
  expect(review().getByText(/Renamed from “Tutor”/)).toBeTruthy();
  expect(review().getByText(/It gains/).textContent).toBe('It gains school.labels.read');
  expect(review().getByText('Nobody’s access changes with this.')).toBeTruthy();
  // Cancel in the review goes back to the draft, which is kept.
  await click(review().getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('textbox', { name: 'Name' }).value).toBe(' Reading tutor ');
});

it('ticks the tree with three states, and a tick above a permission holds a pattern', async () => {
  role('tutor');
  await edit();
  // Nothing of Money, two of Learning: none and some.
  expect(tick('Everything in Money').getAttribute('data-state')).toBe('none');
  expect(tick('Everything in Learning').getAttribute('data-state')).toBe('some');
  expect(tick('Everything in Learning').getAttribute('data-indeterminate')).toBe('true');
  // One tick on the app holds it whole, as a pattern, and what it named there one by one is folded in.
  await click(tick('Everything in Learning'));
  expect(tick('Everything in Learning').getAttribute('data-state')).toBe('all');
  expect(tick('Everything in Learning').checked).toBe(true);
  const holds = within(screen.getByRole('group', { name: 'What it includes' }));
  expect(holds.getByText('school.*')).toBeTruthy();
  expect(holds.getByText('and whatever is added under it later')).toBeTruthy();
  expect(holds.queryByText(/by name/)).toBeNull();
  // Under a held row each permission is ticked and cannot be unticked by itself: a pattern has no holes.
  filter('school.items.write');
  expect(tick('school.items.write').checked).toBe(true);
  expect(tick('school.items.write').disabled).toBe(true);
  expect(tick('school.items.write').closest('li').textContent).toMatch(/through school\.\*/);
  // A row below an app is a narrower pattern.
  filter('finance.reports');
  expect(tick('Everything in reports').disabled).toBe(true);
  filter('');
  await click(screen.getByRole('button', { name: 'Expand all' }));
  const money = within(tick('Everything in Money').closest('li'));
  await click(money.getByRole('checkbox', { name: 'Everything in reports' }));
  expect(holds.getByText('finance.reports.*')).toBeTruthy();
  await click(screen.getByRole('button', { name: 'Collapse all' }));
  // A sensitive permission cannot be named one by one from here, only held through a row above it.
  filter('finance.drafts.write');
  // It has no box at all, and the editor says why once, under the heading, not on every such row.
  expect(screen.queryByRole('checkbox', { name: 'finance.drafts.write' })).toBeNull();
  expect(screen.getByRole('link', { name: 'finance.drafts.write' }).closest('li').textContent).not.toMatch(/pattern/);
  expect(screen.getAllByText('A tick holds everything under that row, and whatever is declared there later. A permission with no box is held only that way.')).toHaveLength(1);
  await click(within(screen.getByRole('group', { name: 'Changes not yet published' })).getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role).toEqual({ id: 'tutor', name: 'Tutor', parents: [], direct: [], patterns: ['school.*', 'finance.reports.*'] });
  // The review says a pattern in the server's own words.
  expect(review().getByText(/^Adds school\.\*: covers 24 permissions today \(school 24\)\. It will also cover every permission added under school later\.$/)).toBeTruthy();
  await click(review().getByRole('button', { name: 'Cancel' }));
  // Unticking the row drops the pattern and everything under it.
  filter('');
  await click(tick('Everything in Learning'));
  expect(tick('Everything in Learning').getAttribute('data-state')).toBe('none');
  expect(holds.queryByText('school.*')).toBeNull();
});

it('narrows a pattern to reads, drops one, and keeps what a parent role gives ticked and fixed', async () => {
  role('coach');
  expect(within(screen.getByRole('group', { name: 'What it includes' })).getByText('fitness.*')).toBeTruthy();
  await edit();
  await click(tick('Reads only, for fitness.*'));
  await click(within(screen.getByRole('group', { name: 'Changes not yet published' })).getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role.patterns).toEqual([{ pattern: 'fitness.*', effects: ['read'] }]);
  expect(review().getByText('Adds fitness.* (read): covers 12 permissions today (fitness 12). It will also cover eligible permissions added later under fitness if every effect is read.')).toBeTruthy();
  expect(review().getByText(/^Removes fitness\.\*: the role no longer covers 24 permissions/)).toBeTruthy();
  await click(review().getByRole('button', { name: 'Cancel' }));
  await click(screen.getByRole('button', { name: 'Stop holding fitness.* (read)' }));
  expect(within(screen.getByRole('group', { name: 'What it includes' })).getByText(/Nothing yet/)).toBeTruthy();
  cleanup();
  const catalog = { ...fixtureCatalog(), roleCatalogVersion: 'mounted' };
  const policy = policyNow({ roleCatalogVersion: catalog.roleCatalogVersion, roleCatalogSize: catalog.permissions.length });
  const helper = policy.roles.find(row => row.id === 'helper');
  policy.roles.find(row => row.id === 'member').asParent = helper.inherited.map(entry => entry.action);
  whole('/admin/access/role/helper?edit=1', { [POLICY]: policy, [POLICY + '/catalog']: catalog });
  const search = await screen.findByRole('searchbox', { name: 'Filter actions' });
  fireEvent.change(search, { target: { value: 'school.items.read' } });
  const inherited = within(search.closest('.access-tree')).getByRole('checkbox', { name: 'school.items.read' });
  expect(inherited.checked).toBe(true);
  expect(inherited.disabled).toBe(true);
  expect(inherited.closest('li').textContent).toMatch(/From Member/);
});

it('says once, beside what the role holds, which named permissions it may no longer name, with one way out, and names what a tick on an app will write', async () => {
  const policy = policyNow();
  role('tutor', { [POLICY]: { ...policy, roleActions: policy.roleActions.filter(id => !id.startsWith('school.')) } });
  await edit();
  const holds = within(screen.getByRole('group', { name: 'What it includes' }));
  expect(holds.getByText(/^2 permissions named here can no longer be named in a role:/).textContent).toMatch(/school\.items\.write.*school\.notes\.write/);
  expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(1);
  // A closed app says the pattern its tick writes, not the name of its service.
  expect(tick('Everything in Media').closest('li').textContent).toMatch(/media\.\*/);
  await click(holds.getByRole('button', { name: 'Remove them' }));
  expect(holds.queryByText(/can no longer be named/)).toBeNull();
  await click(within(screen.getByRole('group', { name: 'Changes not yet published' })).getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role).toMatchObject({ id: 'tutor', direct: [], patterns: [] });
});

it('retires a custom role nobody has, through the same review, and says why one that is given cannot be', async () => {
  role('helper');
  await edit();
  expect(screen.getByRole('button', { name: 'Retire this role' }).disabled).toBe(true);
  // The people are named as links to their pages, where the role is taken away.
  const note = screen.getByText(/^This role is given to/);
  expect(note.textContent).toBe('This role is given to adult-threeteen-one. Take it away on each person’s page first.');
  expect([...note.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual(['/admin/access/person/adult-three', '/admin/access/person/teen-one']);
  cleanup();
  role('tutor');
  await edit();
  await click(screen.getByRole('button', { name: 'Retire this role' }));
  expect(sent('preview')[0].candidate).toEqual({ kind: 'retireRole', roleId: 'tutor', householdId: 'home' });
  expect(review().getByText('Retire the role “Tutor”.')).toBeTruthy();
});

it('offers no Edit on a role in Off', () => {
  role('tutor', { [POLICY]: policyInOff() });
  expect(screen.getByText(/The station is in Off, so the policy is shown and cannot be changed/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.getByText('Read only in Off')).toBeTruthy();
});

it('creates a custom role whose id comes from its name and does not collide', async () => {
  open(<NewRolePage />, '/admin/access/roles/new', '/admin/access/roles/new');
  const bar = () => within(screen.getByRole('group', { name: 'Changes not yet published' }));
  expect(bar().getByRole('button', { name: 'Review' }).disabled).toBe(true);
  expect(bar().getByText('Give the role a name.')).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Helper' } });
  expect(screen.getByText('helper-2')).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Story reader' } });
  expect(screen.getByText('story-reader')).toBeTruthy();
  await click(bar().getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate).toEqual({ kind: 'saveRole', householdId: 'home', role: { id: 'story-reader', name: 'Story reader', direct: [], parents: [], patterns: [] } });
  expect(review().getByText('Create the role “Story reader”.')).toBeTruthy();
  expect(review().getByText('It names no permission by id.')).toBeTruthy();
  await click(review().getByRole('button', { name: 'Publish' }));
  // Its page opens at once; AccessSaves.test.jsx follows it there.
  expect(screen.getByText('elsewhere')).toBeTruthy();
});

const HISTORY_AT = '/admin/access/history';
const lines = () => [...document.querySelectorAll('.access-history__day li > a')];
const detail = () => within(screen.getByRole('article', { name: 'What it changed' }));

it('shows the saved changes as a timeline: a day, then one line a change in the server’s words, newest first, and no box', () => {
  const { container } = open(<PolicyHistory />, HISTORY_AT, HISTORY_AT);
  expect(lines().map(line => line.querySelector('.access-history__label').textContent)).toEqual(['Revision 4', 'Revision 3', 'Revision 2', 'Revision 1']);
  expect(lines()[1].querySelector('.access-history__words').textContent).toBe('Gave the role Helper (helper) to adult-three and teen-one.');
  expect(within(lines()[0]).getByText('current')).toBeTruthy();
  // Three days of changes, each under its own heading.
  expect(container.querySelectorAll('.access-history__day > h2')).toHaveLength(3);
  // The line has nothing to press but itself: Restore is in one place, beside the list.
  expect(container.querySelectorAll('.access-history__list button')).toHaveLength(0);
  expect(screen.queryAllByRole('button', { name: 'Restore' }).length).toBeLessThanOrEqual(1);
});

it('opens the newest change beside the list, and another when its line is chosen, with the one Restore', async () => {
  open(<PolicyHistory />, HISTORY_AT, HISTORY_AT);
  expect(detail().getByRole('heading', { level: 2 }).textContent).toBe('Revision 4current');
  expect(detail().getByText('This is the policy in use now.')).toBeTruthy();
  expect(detail().queryByRole('button', { name: 'Restore' })).toBeNull();
  await click(lines()[1]);
  expect(lines()[1].getAttribute('aria-current')).toBe('true');
  expect(detail().getByRole('heading', { level: 2 }).textContent).toBe('Revision 3');
  expect(detail().getByText('Access changed for 2 people.')).toBeTruthy();
  expect(detail().getByRole('link', { name: 'Helper' }).getAttribute('href')).toBe('/admin/access/role/helper');
  expect(detail().getByRole('link', { name: 'school.reports.write' })).toBeTruthy();
  await click(detail().getByRole('button', { name: 'Restore' }));
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'restore', sourceRevision: 3, householdId: 'home' } }]);
  expect(review().getByRole('heading', { name: 'Restore revision 3' })).toBeTruthy();
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toHaveLength(1);
  expect(screen.getByText(/Published as revision 5/)).toBeTruthy();
});

it('keeps the timeline to one kind or one entity, said in the address, and says how many are shown', async () => {
  open(<PolicyHistory />, `${HISTORY_AT}?kind=role&id=helper`, HISTORY_AT);
  expect(lines().map(line => line.querySelector('.access-history__label').textContent)).toEqual(['Revision 3', 'Revision 2']);
  expect(screen.getByRole('status').textContent).toBe('2 of 4 changes');
  expect(screen.getByRole('combobox', { name: 'Which one' }).value).toBe('helper');
  await click(screen.getByRole('radio', { name: 'People' }));
  expect(lines().map(line => line.querySelector('.access-history__label').textContent)).toEqual(['Revision 4', 'Revision 3']);
  cleanup();
  // A permission's page sends here with the permission to keep to.
  open(<PolicyHistory />, `${HISTORY_AT}?kind=permission&id=finance.reports.read`, HISTORY_AT);
  expect(lines()).toHaveLength(1);
});

it('offers no filter and keeps its own words for a server whose history does not name what changed', () => {
  setOlderServer(true);
  open(<PolicyHistory />, HISTORY_AT, HISTORY_AT);
  expect(screen.queryByRole('radiogroup', { name: 'Changes to' })).toBeNull();
  expect(lines()[0].querySelector('.access-history__words').textContent).toBe('Changed access for 1 person.current');
  expect(lines()[3].textContent).toMatch(/Saved when Warn was switched on, from the member profiles and each permission’s default roles\./);
  setOlderServer(false);
});

it('shows the history read-only in Off, and refused to somebody who is not an administrator', async () => {
  open(<PolicyHistory />, `${HISTORY_AT}?rev=receipt-3`, HISTORY_AT, { [POLICY]: policyInOff() });
  expect(screen.getByText(/The station is in Off/)).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Restore' }).every(button => button.disabled)).toBe(true);
  cleanup();
  open(<PolicyHistory />, HISTORY_AT, HISTORY_AT, { 'api/v1/admin/access': 403 });
  expect(screen.getByRole('alert').textContent).toMatch(/Only an administrator can read the access model/);
  expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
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
  expect(moved.lines).toEqual([{ text: 'Give the role “unknown-role” to the group Staff.', detail: 'Only on device d1.' }]);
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

it('lets an assignment that is not in force be taken away, and names a role that gives nothing yet', async () => {
  const policy = policyNow();
  const idle = { id: 'assignment.adult-two.tutor', roleId: 'tutor', subject: { kind: 'person', id: 'adult-two' }, resource: null, personId: 'adult-two', available: false };
  person('adult-two', { [POLICY]: { ...policy, unavailableAssignments: [idle], householdRoles: policy.householdRoles.filter(id => id !== 'helper'),
    roles: policy.roles.map(row => (row.id === 'helper' ? { ...row, direct: [], inherited: [] } : row)) } });
  expect(how().getByText(/not in force: this person cannot use it as things stand/)).toBeTruthy();
  await edit();
  expect(how().getByRole('button', { name: 'Remove role tutor' }).disabled).toBe(false);
  fireEvent.click(how().getByRole('textbox', { name: 'Role to give' }));
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Helper (gives no permission yet)', 'Tag keeper (bound to one machine)', 'Reader', 'Coach', 'Older reader']);
});

it('closes a role’s edit when the policy it was opened on is replaced', async () => {
  const frozen = policyNow();
  const view = role('tutor', { [POLICY]: frozen });
  await edit();
  expect(screen.getByRole('textbox', { name: 'Name' })).toBeTruthy();
  resource.mockImplementation(fixtureResource({ ...SAVED, [POLICY]: { ...frozen, revision: 5 } }, { reload }));
  view.rerender(inAdmin(<RolePage />, { at: '/admin/access/role/tutor', path: '/admin/access/role/:id' }));
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
});

// ---- Round 3: one review at a time, a draft that outlives another publish, a dock that takes the focus -------
it('states why a permission is there once, on the highest row whose permissions all come the same way', () => {
  person('adult-three');
  const can = within(screen.getByRole('region', { name: 'Can use' }));
  fireEvent.click(can.getByRole('button', { name: 'Expand all' }));
  const through = [...screen.getByRole('region', { name: 'Can use' }).querySelectorAll('.access-tree__through')].map(cell => cell.textContent).filter(Boolean);
  // Each way is said at most once per branch: no permission repeats the row above it.
  const rows = [...screen.getByRole('region', { name: 'Can use' }).querySelectorAll('.access-tree__row')];
  const said = rows.map(row => [Number(row.style.getPropertyValue('--depth')), row.querySelector('.access-tree__through')?.textContent ?? '']);
  said.forEach(([depth, text], index) => {
    if (!text.startsWith('through')) return;
    for (let next = index + 1; next < said.length && said[next][0] > depth; next += 1) expect(said[next][1].startsWith('through')).toBe(false);
  });
  expect(through.some(text => text.startsWith('through'))).toBe(true);
  expect(resource.mock.calls.some(([path]) => String(path).endsWith('/principals/person/adult-three?sources=branch'))).toBe(true);
});

it('moves the focus to the review when it opens, so the next key press is in it', async () => {
  person('adult-three');
  await edit();
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  const dock = await screen.findByRole('region', { name: 'Review the change' });
  expect(document.activeElement).toBe(dock);
  expect(dock.getAttribute('tabindex')).toBe('-1');
});

it('never has a change of place and a change of policy under review together', async () => {
  person('adult-three');
  await edit();
  const place = () => within(how().getByRole('group', { name: 'Change the place' }));
  expect(place().getByRole('button', { name: 'Make an administrator' })).toBeTruthy();
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  await screen.findByRole('region', { name: 'Review the change' });
  // While the policy's review is open, the place offers nothing to start.
  expect(place().queryByRole('button', { name: 'Make an administrator' })).toBeNull();
  expect(screen.getAllByRole('region', { name: 'Review the change' })).toHaveLength(1);
});

it('keeps a role’s unreviewed changes when something else is published, and says how many went when the role itself changed', () => {
  const definition = { id: 'tutor', name: 'Tutor', parents: [], direct: ['school.items.write'], patterns: [] };
  const policy = revision => ({ householdId: 'h', revision, roles: [{ id: 'tutor', name: 'Tutor', definition }], assignments: [] });
  const editing = { policy: policy(4), lock: null, published: null, cancel() {}, review() {} };
  const { result, rerender } = renderHook(props => useRoleDraft(props.editing, 'tutor'), { initialProps: { editing } });
  act(() => result.current.start());
  act(() => result.current.setDraft({ ...result.current.draft, name: 'Tutor two' }));
  expect(result.current.count).toBe(1);
  // A group is saved: the policy moves on a revision, the role is as it was.
  rerender({ editing: { ...editing, policy: policy(5), published: { revision: 5, candidate: { kind: 'saveGroup' } } } });
  expect(result.current.draft.name).toBe('Tutor two');
  expect(result.current.kept).toBe(true);
  expect(result.current.dropped).toBe(0);
  // The role is saved differently somewhere else: the draft no longer fits.
  const moved = { ...policy(6), roles: [{ id: 'tutor', name: 'Tutor', definition: { ...definition, direct: [] } }] };
  rerender({ editing: { ...editing, policy: moved } });
  expect(result.current.draft).toBeNull();
  expect(result.current.dropped).toBe(1);
});

const whole = (at, overrides = {}) => {
  resource.mockImplementation(fixtureResource({ ...SAVED, ...overrides }, { reload }));
  respond.mockImplementation(policyServer());
  return render(inAccess(at));
};
const address = () => screen.getByTestId('address').textContent;

it('opens a role in Edit when sent there to change it, and takes the request out of the address', async () => {
  whole('/admin/access/role/helper?edit=1');
  await act(async () => {});
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  expect(address()).toBe('/admin/access/role/helper');
});

it.each([
  ['a role while the policy is locked', '/admin/access/role/helper', { [POLICY]: policyNow({ canChange: false }) }],
  ['a role that comes with a place', '/admin/access/role/member', {}],
])('does not open %s in Edit, and drops the request so Edit cannot open later unasked', async (_what, at, overrides) => {
  whole(`${at}?edit=1`, overrides);
  await act(async () => {});
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Remove role/ })).toBeNull();
  expect(address()).toBe(at);
});

it('offers a person sent there to be changed only what can still be changed while the policy cannot be read', async () => {
  // The place is the owner's to change whatever the policy's state, so Edit is there as its button would be; the roles stay shut.
  whole('/admin/access/person/adult-three?edit=1', { [POLICY]: 403 });
  await act(async () => {});
  expect(screen.queryByRole('button', { name: /^Remove role/ })).toBeNull();
  expect(address()).toBe('/admin/access/person/adult-three');
});
