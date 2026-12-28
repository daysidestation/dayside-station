import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import { currentModel, policyInOff, policyNow, publishFixture, resetFixtures, seedGroups } from './accessFixtures.js';
import { fixtureResource, hrefs, inAccess, inAdmin, policyServer } from './accessTestKit.jsx';
import { summarize } from './ChangeReview.jsx';
import GivenTree from './GivenTree.jsx';
import { choosable, groupIdOf, groupName, madeHere, nameTaken, selfOf } from './groups.js';

const POLICY = 'api/v1/admin/access';
// Seeding groups advances the policy too. Serve the summary of that revision.
const savedModel = () => ({ 'api/v1/admin/access/model': currentModel() });
const HELPERS = 'policy.weekend-helpers';
beforeEach(() => { Element.prototype.scrollIntoView ??= () => {}; });
afterEach(() => { cleanup(); respond.mockReset(); resource.mockReset(); resetFixtures(); });

/** The whole view at an address. `server` plays the two routes; what is read comes from the household as it is now. */
function open(at, { server = policyServer(), overrides = {} } = {}) {
  resource.mockImplementation(fixtureResource({ ...savedModel(), ...overrides }));
  respond.mockImplementation(server);
  return render(inAccess(at));
}
const click = async element => { await act(async () => { fireEvent.click(element); }); };
const button = name => screen.getByRole('button', { name });
const part = name => within(screen.getByRole('region', { name }));
const review = () => part('Review the change');
const sent = route => respond.mock.calls.filter(([path]) => path === `${POLICY}/${route}`).map(([, init]) => init.data);
const candidates = () => sent('preview').map(data => data.candidate);
const choose = async (label, option) => {
  await click(screen.getByRole('textbox', { name: label }));
  await click(screen.getByRole('option', { name: option, hidden: true }));
};
/** Plays the server, with some of its answers replaced: `on(route, nth, answer)` may return a Response, throw, or return null. */
function server(on) {
  const real = policyServer(), count = {};
  return async (path, init) => {
    const route = path.split('/').at(-1);
    count[route] = (count[route] ?? 0) + 1;
    return await on(route, count[route], () => real(path, init)) ?? real(path, init);
  };
}
const refusal = (status, code) => new Response(JSON.stringify({ code }), { status });
async function fill({ name = 'Garden crew', people = ['adult-three', 'adult-four'], role = null } = {}) {
  fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: name } });
  for (const id of people) await click(screen.getByRole('checkbox', { name: id }));
  if (role) await choose('Role', role);
}

it('names a group from its id, and an id from its name', () => {
  expect(groupIdOf('Garden crew')).toBe('policy.garden-crew');
  expect(groupIdOf('  Règles & more ')).toMatch(/^policy\.[a-z0-9-]+$/);
  expect(groupIdOf(' ! ')).toBeNull();
  expect(groupName('policy.garden-crew')).toBe('Garden crew');
  expect(groupName('imported-list')).toBeNull();
  // An accent does not break a word, and what is cut short does not end in a gap.
  expect(groupIdOf('Règles d’été')).toBe('policy.regles-dete');
  for (const name of ['Kids\' room', 'Kids’ room', 'Kids‘ room']) expect(groupName(groupIdOf(name))).toBe('Kids room');
  expect(groupIdOf('Kids’ room')).toBe('policy.kids-room');
  expect(groupName(groupIdOf(`${'a'.repeat(59)} b`))).toBe(`A${'a'.repeat(58)}`);
  // An id that these pages would not have made is shown as it is, and never as a name another group has.
  for (const id of ['policy.Weekend-helpers', 'policy.weekend_helpers', 'policy.a--b', 'policy.v2.staff', 'policy.-', `policy.${'x'.repeat(80)}`]) expect(groupName(id), id).toBeNull();
  expect(groupName('policy.2031')).toBe('2031');
  expect([madeHere('policy.x'), madeHere('policy.'), madeHere('imported-list')]).toEqual([true, false, false]);
});

it('finds a name taken by a group, a person or the household’s own list, whatever its capitals', () => {
  const policy = { groups: [{ id: 'policy.Crew' }], membershipGroups: [{ id: 'policy.club' }], subjects: [{ kind: 'person', id: 'policy.one' }] };
  expect(nameTaken('policy.crew', policy)).toMatch(/a group with this name already/);
  expect(nameTaken('policy.club', policy)).toMatch(/something else/);
  expect(nameTaken('policy.one', policy)).toMatch(/something else/);
  expect(nameTaken('policy.free', policy)).toBeNull();
});

it('knows who is signed in from who can be in a group and given nothing', () => {
  const policy = policyNow();
  expect(selfOf(policy)).toBe('adult-one');
  expect(selfOf({ ...policy, canChange: false })).toBeNull();
  const { can, cannot } = choosable(policy, id => (id === 'child-two' ? false : id === 'teen-one' ? true : null));
  expect(can).toEqual(['adult-two', 'adult-three', 'adult-four']);
  const why = Object.fromEntries(cannot.map(row => [row.id, row.why]));
  expect(why).toEqual({ 'adult-one': 'this is the sign-in you are using, and nobody changes their own access', 'child-two': 'no account', 'teen-one': 'not an adult', 'child-one': 'not an adult with an account' });
});

it('lists the groups under the people, and those not made here apart', () => {
  seedGroups();
  const { container } = open('/admin/access/people');
  const groups = part('Groups');
  expect(groups.getByRole('link', { name: 'Weekend helpers' }).getAttribute('href')).toBe(`/admin/access/group/${HELPERS}`);
  expect(groups.getByRole('link', { name: 'Weekend helpers' }).closest('tr').textContent).toContain('adult-three, adult-four');
  expect(groups.getByRole('link', { name: 'Book club' }).closest('tr').textContent).toContain('nobody');
  const others = within(groups.getByRole('group', { name: 'Other groups' }));
  expect(others.getByRole('link', { name: 'imported-list' })).toBeTruthy();
  expect(others.queryByRole('link', { name: 'Weekend helpers' })).toBeNull();
  expect(hrefs(container)).toContain('/admin/access/groups/new');
});

it('shows a group with an id that makes no name by its id, on its page and in the list', () => {
  seedGroups([{ id: 'policy.v2_STAFF', personIds: ['adult-two'], roles: [] }, { id: 'policy.v2-staff', personIds: [], roles: [] }]);
  open('/admin/access/people');
  expect(part('Groups').getByRole('link', { name: 'policy.v2_STAFF' })).toBeTruthy();
  expect(part('Groups').getByRole('link', { name: 'V2 staff' })).toBeTruthy();
  cleanup();
  open('/admin/access/group/policy.v2_STAFF');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('policy.v2_STAFF');
});

it('says when there is no group, and offers no new one where the policy cannot be changed', () => {
  open('/admin/access/people');
  expect(part('Groups').getByText('No group has been made yet.')).toBeTruthy();
  cleanup();
  open('/admin/access/people', { overrides: { ['=' + POLICY]: policyInOff() } });
  expect(part('Groups').queryByRole('link', { name: 'New group' })).toBeNull();
});

it('shows a group in the fixed parts, with who is in it and what its role gives', () => {
  seedGroups();
  open(`/admin/access/group/${HELPERS}`);
  expect(screen.getByRole('heading', { level: 1, name: /Weekend helpers/ })).toBeTruthy();
  const page = document.querySelector('.access--entity');
  expect([...page.querySelectorAll('section h2')].map(heading => heading.firstChild.textContent)).toEqual(['Made of', 'Gives', 'Who has it', 'Warnings', 'Changes']);
  expect(part('Made of').getByRole('link', { name: 'Reader' })).toBeTruthy();
  expect(part('Made of').getByText(/name is set once/)).toBeTruthy();
  expect(part('Who has it').getByRole('link', { name: 'adult-four' })).toBeTruthy();
  // The server is asked about this one group for both of the last parts.
  const asked = resource.mock.calls.map(([path]) => path).filter(Boolean);
  expect(asked.some(path => path.includes('/refusals?') && path.includes(`group=${HELPERS}`))).toBe(true);
  expect(asked).toContain(`${POLICY}/history?kind=group&id=${HELPERS}`);
  expect(part('Changes').getByText(/policy\.weekend-helpers/)).toBeTruthy();
  // Nothing can be changed by a stray click.
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('does not take an answer it could not read for no changes', () => {
  seedGroups();
  open(`/admin/access/group/${HELPERS}`, { overrides: { [`${POLICY}/history`]: 400 } });
  expect(part('Changes').getByText(/changes to this group could not be read/i)).toBeTruthy();
  expect(part('Changes').queryByText(/No saved revision/)).toBeNull();
});

it('says a group it does not know is not there', () => {
  open('/admin/access/group/policy.nobody');
  expect(screen.queryByRole('region', { name: 'Made of' })).toBeNull();
});

it('changes who is in a group through the one review, and says who gains and who loses', async () => {
  seedGroups();
  open(`/admin/access/group/${HELPERS}`);
  await click(button('Edit'));
  // Somebody who cannot be chosen has no box, and the reason is given.
  expect(screen.queryByRole('checkbox', { name: 'adult-one' })).toBeNull();
  expect(screen.getByText(/adult-one: this is the sign-in you are using/)).toBeTruthy();
  await click(screen.getByRole('checkbox', { name: 'adult-two' }));
  await click(screen.getByRole('checkbox', { name: 'adult-three' }));
  expect(sent('preview')).toEqual([]);
  await click(button(/^Review/));
  expect(sent('preview')).toEqual([{ revision: 5, candidate: { kind: 'saveGroup', group: { id: HELPERS, personIds: ['adult-four', 'adult-two'] }, householdId: 'home' } }]);
  expect(review().getByText('Change the group Weekend helpers.')).toBeTruthy();
  expect(review().getByText(/Adds adult-two.*Removes adult-three/)).toBeTruthy();
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(policyNow().groups.find(row => row.id === HELPERS).personIds).toEqual(['adult-four', 'adult-two']);
});

it('keeps what was chosen when the policy moved on, and asks for the review again', async () => {
  seedGroups();
  open(`/admin/access/group/${HELPERS}`, { server: server((route, nth) => (route === 'activate' && nth === 1 ? refusal(409, 'stale') : null)) });
  await click(button('Edit'));
  await click(screen.getByRole('checkbox', { name: 'adult-two' }));
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(screen.getByText(/What you chose is still here: review it again/)).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'adult-two' }).checked).toBe(true);
  expect(policyNow().groups.find(row => row.id === HELPERS).personIds).toEqual(['adult-three', 'adult-four']);
});

it('gives a group a role and takes it away, each reviewed', async () => {
  seedGroups();
  open(`/admin/access/group/${HELPERS}`);
  await click(button('Edit'));
  await click(button('Take the role Reader from this group'));
  expect(candidates()[0]).toMatchObject({ kind: 'revoke', assignmentId: `assignment.${HELPERS}.reader` });
  expect(review().getByText('Take the role “Reader” away from the group Weekend helpers.')).toBeTruthy();
  await click(review().getByRole('button', { name: 'Cancel' }));
  await choose('Role to give to the group', 'Helper');
  expect(candidates()[1]).toMatchObject({ kind: 'assign', assignment: { roleId: 'helper', subject: { kind: 'group', id: HELPERS }, resource: null } });
  expect(sent('activate')).toEqual([]);
});

it('lets nobody change the roles of a group they are in', async () => {
  seedGroups([{ id: 'policy.mine', personIds: ['adult-one', 'adult-two'], roles: ['reader'] }]);
  open('/admin/access/group/policy.mine?give=helper');
  // The address opens the edit, and not a review the person may not ask for.
  expect(button('Take the role Reader from this group').disabled).toBe(true);
  expect(screen.getByRole('textbox', { name: 'Role to give to the group' }).disabled).toBe(true);
  expect(screen.getByText(/You are in this group/)).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: 'adult-one' })).toBeNull();
  expect(sent('preview')).toEqual([]);
});

it('refuses a name that is taken before anything is asked', async () => {
  seedGroups();
  open('/admin/access/groups/new');
  await fill({ name: 'WEEKEND helpers', people: [] });
  expect(screen.getAllByText(/There is a group with this name already/).length).toBeGreaterThan(0);
  const go = screen.queryByRole('button', { name: /^Review/ });
  if (go && !go.disabled) await click(go);
  expect(sent('preview')).toEqual([]);
});

it('makes a group with its people and a role in one review, as two saved changes', async () => {
  open('/admin/access/groups/new');
  expect(screen.queryByText(/There is a group with this name/)).toBeNull();
  await fill({ role: 'Coach', people: ['adult-three'] });
  await click(button(/^Review/));
  // The group first, then what the role would give each person: nothing is saved by asking.
  expect(candidates().map(row => [row.kind, row.group?.id ?? row.assignment.subject.id])).toEqual([['saveGroup', 'policy.garden-crew'], ['assign', 'adult-three']]);
  expect(sent('activate')).toEqual([]);
  expect(review().getByText('Create the group “Garden crew”.')).toBeTruthy();
  expect(review().getByText('In it: adult-three.')).toBeTruthy();
  expect(review().getByText(/gains/)).toBeTruthy();
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toHaveLength(2);
  expect(candidates().at(-1)).toMatchObject({ kind: 'assign', assignment: { roleId: 'coach', subject: { kind: 'group', id: 'policy.garden-crew' } } });
  expect(screen.getByText(/The group “Garden crew” is made, and has the role “Coach”/)).toBeTruthy();
  const policy = policyNow();
  expect(policy.groups).toEqual([{ id: 'policy.garden-crew', personIds: ['adult-three'] }]);
  expect(policy.assignments.filter(row => row.subject.kind === 'group').map(row => row.roleId)).toEqual(['coach']);
});

it('undoes a whole new group: the restore goes to the revision before it', async () => {
  open('/admin/access/groups/new');
  await fill({ role: 'Reader', people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  await click(button(/^Undo/));
  expect(candidates().at(-1)).toMatchObject({ kind: 'restore', sourceRevision: 4 });
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(policyNow().groups).toEqual([]);
});

it('says the group is saved and the role is not when the second change fails, and leads to giving it', async () => {
  // The previews: the group, one person, then the role for the group itself.
  open('/admin/access/groups/new', { server: server((route, nth) => (route === 'preview' && nth === 3 ? refusal(409, 'stale') : null)) });
  await fill({ role: 'Reader', people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  const alert = within(screen.getByRole('alert'));
  expect(alert.getByText(/The group “Garden crew” is saved, and it gives nothing/)).toBeTruthy();
  expect(alert.getByRole('link', { name: 'Give the role now' }).getAttribute('href')).toBe('/admin/access/group/policy.garden-crew?give=reader');
  expect(policyNow().assignments.filter(row => row.subject.kind === 'group')).toEqual([]);
  expect(sent('activate')).toHaveLength(1);
  expect(policyNow().revision).toBe(5);
  // The new page reads the policy after the first publish, including this group.
  resource.mockImplementation(fixtureResource(savedModel()));
  await click(alert.getByRole('link', { name: 'Give the role now' }));
  // A fresh review for the group itself: still nothing given until it is published.
  expect(sent('preview').at(-1)).toMatchObject({ revision: 5, candidate: {
    kind: 'assign', assignment: { roleId: 'reader', subject: { kind: 'group', id: 'policy.garden-crew' } },
  } });
  expect(sent('activate')).toHaveLength(1);
  expect(review().getByRole('button', { name: 'Publish' })).toBeTruthy();
  expect(policyNow().assignments.filter(row => row.subject.kind === 'group')).toEqual([]);
});

it('does not give the role when it would now do something other than what was reviewed', async () => {
  open('/admin/access/groups/new', { server: server(async (route, nth, real) => {
    if (route !== 'preview' || nth !== 3) return null;
    const body = await (await real()).json();
    // One permission the review said they gain is no longer in the answer.
    const gone = body.changes.findIndex(row => row.before.effect !== row.after.effect);
    return new Response(JSON.stringify({ ...body, changes: body.changes.filter((_, index) => index !== gone) }), { status: 200 });
  }) });
  await fill({ role: 'Coach', people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('alert').textContent).toMatch(/something other than what you reviewed/);
  expect(sent('activate')).toHaveLength(1);
});

it('reads the policy again after a save that was not answered, and never sends it twice', async () => {
  // The save lands and its answer is lost: the group is there, so the flow goes on.
  open('/admin/access/groups/new', { server: server(async (route, nth, real) => {
    if (route !== 'activate' || nth !== 1) return null;
    await real(); throw new Error('lost');
  }) });
  await fill({ role: 'Reader', people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toHaveLength(2);
  expect(screen.getByText(/is made, and has the role “Reader”/)).toBeTruthy();
  expect(policyNow().revision).toBe(6);
});

it('says nothing was changed only when the policy read again does not have the group', async () => {
  open('/admin/access/groups/new', { server: server(route => { if (route === 'activate') throw new Error('down'); return null; }) });
  await fill({ people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(screen.getByText(/the policy was read again: the group is not in it/)).toBeTruthy();
  expect(sent('activate')).toHaveLength(1);
});

it('says it does not know while the policy cannot be read, and settles it on Check now without a second save', async () => {
  let down = true;
  open('/admin/access/groups/new', { server: server(async (route, _nth, real) => {
    if (route === 'activate') { await real(); throw new Error('lost'); }
    if (route === 'access' && down) throw new Error('down');
    return null;
  }) });
  await fill({ people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('alert').textContent).toMatch(/not known whether the group “Garden crew” was saved/);
  expect(button('Make another').disabled).toBe(true);
  down = false;
  await click(button('Check now'));
  expect(screen.getByText('The group “Garden crew” is made.', { exact: false })).toBeTruthy();
  expect(sent('activate')).toHaveLength(1);
});

it('locks when the save was not answered and the check after it is answered 401, keeps the draft, and sends the save once', async () => {
  let ended = true;
  open('/admin/access/groups/new', { server: server(async route => {
    if (route === 'activate') throw new Error('lost');
    return route === 'access' && ended ? refusal(401, 'unauthenticated') : null;
  }) });
  await fill({ people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(document.querySelector('.access__lock').textContent).toMatch(/This sign-in has ended/);
  expect(screen.getByRole('alert').textContent).toMatch(/not known whether the group “Garden crew” was saved/);
  ended = false;
  await click(button('Retry'));
  expect(document.querySelector('.access__lock')).toBeNull();
  // It was never saved: the check says so, and what was entered is there for a new review.
  await click(button('Check now'));
  await click(button('Close'));
  expect(screen.getByRole('textbox', { name: /^Name/ }).value).toBe('Garden crew');
  expect(screen.getByRole('checkbox', { name: 'adult-three' }).checked).toBe(true);
  expect(sent('activate')).toHaveLength(1);
});

it('leaves the role to a new review when somebody else saved in between', async () => {
  open('/admin/access/groups/new', { server: server(async (route, nth, real) => {
    if (route !== 'activate' || nth !== 1) return null;
    await real();
    publishFixture({ kind: 'saveGroup', group: { id: 'policy.other', personIds: [] } });
    throw new Error('lost');
  }) });
  await fill({ role: 'Reader', people: ['adult-three'] });
  await click(button(/^Review/));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('alert').textContent).toMatch(/the policy was changed somewhere else/);
  expect(sent('activate')).toHaveLength(1);
});

it('keeps the history to groups once a change names one', () => {
  open('/admin/access/history');
  expect(screen.queryByRole('radio', { name: 'Groups' })).toBeNull();
  cleanup();
  seedGroups();
  open(`/admin/access/history?kind=group&id=${HELPERS}`);
  expect(screen.getByRole('radio', { name: 'Groups' }).checked).toBe(true);
  expect(screen.getAllByText(/Household group \(policy\.weekend-helpers\)/).length).toBeGreaterThan(0);
  // The server calls every group the same: the page tells them apart by name.
  expect(screen.getByRole('link', { name: 'Weekend helpers' })).toBeTruthy();
  expect(screen.getByRole('option', { name: 'Weekend helpers' })).toBeTruthy();
});

it('names whoever is in a new group and gains nothing, and why only where the preview says so', async () => {
  open('/admin/access/groups/new');
  // An administrator has what the role gives already.
  await fill({ role: 'Coach', people: ['adult-three', 'adult-two'] });
  await click(button(/^Review/));
  expect(review().getByRole('link', { name: 'adult-three' })).toBeTruthy();
  expect(review().getByText('No change for adult-two, who already has all of it.')).toBeTruthy();
});

it('does not say somebody has it when the preview only says that nothing moves', () => {
  const row = (id, effect) => ({ subject: { kind: 'person', id }, action: 'x.read', before: { effect }, after: { effect } });
  const preview = { diff: { kind: 'saveGroup', groupChanges: [{ id: 'policy.a', added: ['one', 'two', 'three'], removed: ['four'] }] }, changes: [row('one', 'allow'), row('two', 'deny'), row('four', 'allow')] };
  // Nothing is said of somebody the preview has no row for, or of somebody who leaves.
  expect(summarize(preview, [], { groups: [] }).same).toEqual([{ name: 'one', held: true }, { name: 'two', held: false }]);
});

it('lets an id break after a dot only, and still reads and copies as the id', () => {
  seedGroups();
  open(`/admin/access/group/${HELPERS}`);
  const link = part('Gives').getByRole('link', { name: 'media.queue.read' });
  expect(link.textContent).toBe('media.queue.read');
  expect([...link.querySelectorAll('wbr')].every(mark => mark.previousSibling.textContent.endsWith('.'))).toBe(true);
  expect(link.querySelectorAll('wbr').length).toBe(2);
});

it('says one permission for a branch that holds one', () => {
  resource.mockImplementation(fixtureResource(savedModel()));
  render(inAdmin(<GivenTree name="one" ids={['media.queue.read', 'school.items.read', 'school.items.write']} />));
  expect([...document.querySelectorAll('.access-tree__figure')].map(figure => `${figure.textContent} ${figure.dataset.label}`)).toEqual(expect.arrayContaining(['1 permission', '2 permissions']));
});

it('leaves a button that is a link the button’s own colour', () => {
  // The view colours its links by element, which outweighs the one class of a button: blue on blue. A rule that colours every link says so.
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'Access.scss'), 'utf8');
  const root = css.slice(css.indexOf('.access {'), css.indexOf('\n}\n', css.indexOf('.access {')));
  const every = [...root.matchAll(/^ {2}(a\S*(?:, a\S*)*) \{[^}]*[ {]color:/gm)].map(match => match[1]);
  expect(every).toEqual(['a:where(:not(.mantine-Button-root))']);
});
