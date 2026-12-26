import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import PrincipalPage from './PrincipalPage.jsx';
import RolePage from './RolePage.jsx';
import { NewRolePage } from './RoleEditing.jsx';
import { summarize } from './ChangeReview.jsx';
import { areaChanges, taken } from './ScreenAreas.jsx';
import { effectWords, parentsDisagree, selectionPermissions, selectionWords } from './roleSelections.js';
import { fixtureCatalog, fixtureModel, policyInOff, policyNow, resetFixtures } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin, policyServer } from './accessTestKit.jsx';

// What production could not manage from Admin before: a role's whole-service
// selections and content limits, and a shared screen's areas.
const POLICY = '=api/v1/admin/access';
const SAVED = { 'api/v1/admin/access/model': { ...fixtureModel, policySaved: true, policyRevision: 4 } };
const OFF = { 'api/v1/admin/access/model': { ...fixtureModel, mode: 'off', policySaved: true, policyRevision: 4 } };
const reload = vi.fn();
afterEach(() => { cleanup(); vi.useRealTimers(); respond.mockReset(); resource.mockReset(); reload.mockReset(); resetFixtures(); });

function open(element, at, path, overrides = {}, refuse = {}) {
  resource.mockImplementation(fixtureResource({ ...SAVED, ...overrides }, { reload }));
  respond.mockImplementation(policyServer(refuse));
  return render(inAdmin(element, { at, path }));
}
const role = (id, overrides) => open(<RolePage />, `/admin/access/role/${id}`, '/admin/access/role/:id', overrides);
const shared = async (id, overrides, refuse) => {
  const page = open(<PrincipalPage kind="screen" />, `/admin/access/screen/${id}`, '/admin/access/screen/:id', overrides, refuse);
  await act(async () => {});
  return page;
};
const sent = route => respond.mock.calls.filter(([path]) => path.endsWith('/' + route)).map(([, init]) => init.data);
const click = async element => { await act(async () => { fireEvent.click(element); }); };
const part = name => within(screen.getByRole('region', { name }));
const pick = async (name, option) => {
  // A list that takes several values stays open after the first.
  if (!screen.queryAllByRole('option').some(row => row.textContent === option)) fireEvent.click(screen.getByRole('textbox', { name }));
  await click((await screen.findAllByRole('option')).find(row => row.textContent === option));
};

it('shows a custom role’s whole-service selections, its own and its parents’, with what each means', () => {
  role('reader');
  const services = part('Whole services');
  expect(services.getByText('school')).toBeTruthy();
  expect(services.getByText('chosen on this role')).toBeTruthy();
  expect(services.getByText('Everything in school that reads, and whatever is added there later.')).toBeTruthy();
  // What the selection gives today is the projection's own list.
  expect(part('By default or selection').getByText('school.items.read')).toBeTruthy();
  cleanup();
  const { container } = role('older-reader');
  expect(part('Whole services').getByText('from').textContent).toBe('from reader');
  expect(hrefs(container)).toContain('/admin/access/role/reader');
  cleanup();
  role('tutor');
  expect(part('Whole services').getByText('none')).toBeTruthy();
});

it('shows a role’s content limits with where each comes from, and that they hide nothing before Enforce', () => {
  role('older-reader');
  const limits = part('Content limits');
  expect(limits.getByText('Rated PG-13, TV-14 or below; unrated items are hidden').nextSibling.textContent).toBe('set on this role');
  expect(limits.getByText('Always hide items tagged: private').nextSibling.textContent).toBe('from a parent role');
  expect(limits.getByText(/saved with the role and hide nothing yet\. They apply once Enforce is on, and warnings do not judge them\./)).toBeTruthy();
  cleanup();
  role('tutor');
  expect(part('Content limits').getByText('No limit. Holders are shown whatever their permissions reach.')).toBeTruthy();
  cleanup();
  // A built-in role has neither, and a policy that cannot be read claims nothing about them.
  role('admin');
  expect(screen.queryByRole('region', { name: 'Content limits' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Whole services' })).toBeNull();
  cleanup();
  role('reader', { [POLICY]: 503 });
  expect(screen.queryByRole('region', { name: 'Content limits' })).toBeNull();
});

it('adds a whole-service selection in the role editor, saying what it gives today, through the same review', async () => {
  role('tutor');
  await click(screen.getByRole('button', { name: 'Edit this role' }));
  expect(screen.getByRole('button', { name: 'Add selection' }).disabled).toBe(true);
  await pick('Service to select', 'media');
  expect(screen.getByText('Everything in media that reads, and whatever is added there later. That is 12 permissions today.')).toBeTruthy();
  await click(screen.getByRole('checkbox', { name: 'writes' }));
  expect(screen.getByText('Everything in media that reads or writes, and whatever is added there later. That is 24 permissions today.')).toBeTruthy();
  await click(screen.getByRole('button', { name: 'Add selection' }));
  expect(screen.getByRole('button', { name: 'Remove the selection of media that reads or writes' })).toBeTruthy();
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'saveRole', householdId: 'home', role: { id: 'tutor', name: 'Tutor', parents: [],
    direct: ['school.items.write', 'school.notes.write'], selectors: [{ serviceId: 'media', effects: ['read', 'write'], includeFuture: true }] } } }]);
  const review = part('Review the change');
  expect(review.getByText('Select everything in media that reads or writes, and whatever is added there later.')).toBeTruthy();
  expect(review.getByText(/Today that is/).textContent).toMatch(/^Today that is media\./);
  expect(review.getByText(/It gains/).textContent).toMatch(/^It gains media\./);
});

it('takes a selection away, and says who loses what it gave', async () => {
  role('reader');
  await click(screen.getByRole('button', { name: 'Edit this role' }));
  await click(screen.getByRole('button', { name: 'Remove the selection of school that reads' }));
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(sent('preview')[0].candidate.role).toEqual({ id: 'reader', name: 'Reader', parents: [], direct: ['media.queue.read'], selectors: [],
    content: { maxRating: 'PG', blockLabels: ['private'] } });
  const review = part('Review the change');
  expect(review.getByText('Stop selecting everything in school that reads.')).toBeTruthy();
  expect(review.getByText(/It loses/).textContent).toMatch(/^It loses school\./);
  await click(review.getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('status').textContent).toMatch(/Published\. The policy is now revision 5/);
});

it('does not offer a selection this sign-in may not hand on, or one the role already has', async () => {
  const policy = policyNow();
  role('reader', { [POLICY]: { ...policy, roleActions: policy.roleActions.filter(id => id !== 'fitness.items.read') } });
  await click(screen.getByRole('button', { name: 'Edit this role' }));
  await pick('Service to select', 'fitness');
  expect(screen.getByRole('status').textContent).toBe('This sign-in may not hand on fitness.items.read, so the server would refuse this selection.');
  expect(screen.getByRole('button', { name: 'Add selection' }).disabled).toBe(true);
  await pick('Service to select', 'school');
  expect(screen.getByRole('status').textContent).toBe('The role already has this selection.');
  expect(screen.getByRole('button', { name: 'Add selection' }).disabled).toBe(true);
});

it('edits a role’s content limits, and the review names the holders whose view changes', async () => {
  role('reader');
  await click(screen.getByRole('button', { name: 'Edit this role' }));
  await pick('Highest rating', 'G, TV-Y, TV-G');
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(sent('preview')[0].candidate.role.content).toEqual({ maxRating: 'G', blockLabels: ['private'] });
  const review = part('Review the change');
  expect(review.getByText('Content limits for “Reader”: Rated G, TV-Y, TV-G or below; unrated items are hidden. Always hide items tagged: private.')).toBeTruthy();
  expect(review.getByText('Before: Rated PG, TV-Y7, TV-PG or below; unrated items are hidden. Always hide items tagged: private.')).toBeTruthy();
  // No permission moves, and the change is still not "nobody".
  expect(review.queryByText('Nobody’s access changes with this.')).toBeNull();
  expect(review.getByText('what they are shown changes, through the role Reader').closest('li').textContent).toMatch(/^adult-four/);
  expect(review.getByText(/hide nothing yet\. They apply once Enforce is on/)).toBeTruthy();
});

it('takes every limit away by clearing the form, and sends no empty limits', async () => {
  role('older-reader');
  await click(screen.getByRole('button', { name: 'Edit this role' }));
  // The parent's limits are said beside the form, and lifting them is offered because there are some.
  expect(screen.getByText(/A limit set here replaces the parent’s\. Tags always hidden add up\./).textContent).toMatch(/From Reader: Rated PG/);
  await click(screen.getByRole('checkbox', { name: 'Lift the limits from parent roles' }));
  expect(screen.getByRole('textbox', { name: 'Highest rating' }).disabled).toBe(true);
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(sent('preview')[0].candidate.role).toEqual({ id: 'older-reader', name: 'Older reader', parents: ['reader'], direct: [], selectors: [], content: { unrestricted: true } });
  // Nobody holds this role, and the review does not read as if somebody's access were checked and unchanged.
  expect(part('Review the change').getByText('No permission moves, and nobody holds a role whose limits change.')).toBeTruthy();
  await click(part('Review the change').getByRole('button', { name: 'Cancel' }));
  await click(screen.getByRole('checkbox', { name: 'Lift the limits from parent roles' }));
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(Object.keys(sent('preview')[1].candidate.role)).not.toContain('content');
});

it('says before the server does that two parent roles disagree about a limit, until the role settles it', async () => {
  open(<NewRolePage />, '/admin/access/new-role', '/admin/access/new-role');
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Both readers' } });
  await pick('Parent roles', 'Reader');
  expect(screen.queryByRole('alert')).toBeNull();
  await pick('Parent roles', 'Older reader');
  expect(screen.getByRole('alert').textContent).toMatch(/^The parent roles disagree about the highest rating\. Set it here, or change the parent roles\./);
  expect(screen.getByRole('button', { name: 'Review changes' }).disabled).toBe(true);
  await pick('Highest rating', 'PG-13, TV-14');
  expect(screen.queryByRole('alert')).toBeNull();
  await click(screen.getByRole('button', { name: 'Review changes' }));
  expect(sent('preview')[0].candidate.role).toEqual({ id: 'both-readers', name: 'Both readers', direct: [], parents: ['reader', 'older-reader'], selectors: [], content: { maxRating: 'PG-13' } });
  expect(part('Review the change').getByText(/^Content limits for “Both readers”: Rated PG-13/)).toBeTruthy();
});

it('keeps the selections and limits on the page in Off, with the editor switched off', () => {
  role('reader', { ...OFF, [POLICY]: policyInOff() });
  expect(part('Whole services').getByText('school')).toBeTruthy();
  expect(part('Content limits').getByText(/hide nothing yet/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Edit this role' }).disabled).toBe(true);
  expect(respond).not.toHaveBeenCalled();
});

it('puts selections and limits in plain words, from the server’s own diff', () => {
  expect(effectWords(['read'])).toBe('reads');
  expect(effectWords(['execute', 'read'])).toBe('reads or runs things');
  expect(effectWords('*')).toBe('does anything ordinary');
  expect(selectionWords({ serviceId: 'media', effects: ['write'], includeFuture: false })).toBe('Everything in media that writes, as it stood when chosen. Nothing is added later.');
  // A permission that reads and writes is no part of "reads", and a sensitive one is never picked up.
  const { permissions } = fixtureCatalog();
  expect(selectionPermissions({ serviceId: 'school', effects: ['read'], includeFuture: true }, permissions).every(row => row.id.endsWith('.read'))).toBe(true);
  expect(selectionPermissions({ serviceId: 'finance', effects: '*', includeFuture: true }, permissions).map(row => row.id)).not.toContain('finance.reports.write');
  expect(selectionPermissions({ serviceId: 'iam', effects: '*', includeFuture: true }, permissions)).toEqual([]);
  const policy = policyNow();
  expect(parentsDisagree({ parents: ['reader', 'older-reader'] }, policy.roles)).toEqual(['the highest rating']);
  expect(parentsDisagree({ parents: ['reader', 'older-reader'], content: { maxRating: 'G' } }, policy.roles)).toEqual([]);
  // A role that inherits the edited one is listed by its limits alone, and a group's members are named.
  const summary = summarize({ candidate: { kind: 'saveRole', role: { id: 'a' } }, diff: { kind: 'saveRole', roleChanges: [
    { roleId: 'a', before: { name: 'A', parents: [], content: { maxRating: 'R' } }, after: { name: 'A', parents: [] }, added: [], removed: [],
      addedFuture: [], removedFuture: [{ path: ['a'], serviceId: 'media', effects: '*', actions: ['media.items.read'] }] },
    { roleId: 'b', before: { name: 'B', parents: ['a'], content: { maxRating: 'R' } }, after: { name: 'B', parents: ['a'] }, added: [], removed: [], addedFuture: [], removedFuture: [] },
  ] }, changes: [] }, [], { assignments: [{ roleId: 'b', subject: { kind: 'group', id: 'policy.staff' } }, { roleId: 'a', subject: { kind: 'person', id: 'p1' } }],
    groups: [{ id: 'policy.staff', personIds: ['p1', 'p2'] }] });
  expect(summary.lines.map(line => line.text)).toEqual(['Change the role “A”.', 'Stop selecting everything in media that does anything ordinary.',
    'Content limits for “A”: No limit.', 'Content limits for “B”: No limit.']);
  expect(summary.people).toEqual([{ id: 'p1', kind: 'person', gains: [], loses: [], cannotUse: false, shown: ['A', 'B'] },
    { id: 'p2', kind: 'person', gains: [], loses: [], cannotUse: false, shown: ['B'] }]);
  expect(summary.nobody).toBe(false);
});

it('changes a shared screen’s areas on its page, after saying what it gains and loses', async () => {
  const { container } = await shared('screen-a');
  const how = part('How this screen gets access');
  expect(sent('screens')).toEqual([{}]);
  expect(hrefs(container)).toEqual(expect.arrayContaining(['/admin/household/screens', '/admin/household/devices/screen-a']));
  await click(how.getByRole('button', { name: 'Change areas' }));
  // Nothing changed yet, so there is nothing to review.
  expect(how.getByRole('button', { name: 'Review changes' }).disabled).toBe(true);
  await click(how.getByRole('checkbox', { name: 'Media' }));
  await click(how.getByRole('checkbox', { name: 'People can use School' }));
  await click(how.getByRole('checkbox', { name: 'Fitness' }));
  await click(how.getByRole('checkbox', { name: 'People can use Fitness' }));
  await click(how.getByRole('button', { name: 'Review changes' }));
  const review = part('Review the change');
  expect(review.getByRole('heading').textContent).toBe('Change what Shared screen A may show');
  expect([...review.getByRole('list').children].map(row => row.firstChild.textContent)).toEqual([
    'It gains Fitness, to look at only.', 'People can use School on it, where they could only look.', 'It loses Media.']);
  expect(review.getByText(/APIs? it can call today will be closed to it\./)).toBeTruthy();
  expect(review.getByText(/Today’s checks still answer the screen, so nothing is blocked; warnings judge it by the new areas\./)).toBeTruthy();
  expect(sent('areas')).toEqual([]);
  await click(review.getByRole('button', { name: 'Save areas' }));
  expect(sent('areas')).toEqual([{ screenId: 'screen-a', expectedVersion: 3, areas: [{ id: 'school', act: true }, { id: 'fitness', act: false }] }]);
  expect(screen.getByRole('status').textContent).toMatch(/^Saved\. Shared screen A may now show School, Fitness \(look only\)\. The screen follows within a minute\./);
  // The rows are the pairing record's at once; the page's own lists are read again.
  expect(how.getByText('fitness').closest('li').textContent).toMatch(/may view$/);
  expect(how.queryByText('media')).toBeNull();
  expect(reload).toHaveBeenCalled();
});

it('keeps at least one area on a paired screen, and sends unpairing to the Screens page', async () => {
  await shared('tablet-b');
  await click(screen.getByRole('button', { name: 'Change areas' }));
  await click(screen.getByRole('checkbox', { name: 'School' }));
  expect(screen.getByText('A paired screen keeps at least one area. To take them all away, unpair it on the Screens page.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Review changes' }).disabled).toBe(true);
});

it('says so when the screen changed somewhere else, was refused, or could not be saved', async () => {
  for (const [status, said] of [
    [409, /changed somewhere else while this was open\. Its areas have been read again and nothing was saved/],
    [403, /The server refused this change, and nothing was saved\. Changing a screen takes an administrator’s own sign-in/],
    [401, /The sign-in has ended/], [503, /could not save this change just now\. Nothing was changed/],
  ]) {
    await shared('tablet-b', {}, { areas: [status, null] });
    await click(screen.getByRole('button', { name: 'Change areas' }));
    await click(screen.getByRole('checkbox', { name: 'Media' }));
    await click(screen.getByRole('button', { name: 'Review changes' }));
    await click(screen.getByRole('button', { name: 'Save areas' }));
    expect([status, screen.getByRole('alert').textContent]).toEqual([status, expect.stringMatching(said)]);
    expect(sent('screens')).toHaveLength(status === 409 ? 2 : 1);
    // What the screen has is unchanged.
    expect(part('How this screen gets access').queryByText('media')).toBeNull();
    cleanup(); respond.mockReset();
  }
});

it('switches the control off, with the reason, when the areas cannot be changed from here', async () => {
  // In Off the Access view changes nothing, and asks the pairing routes nothing.
  await shared('screen-a', OFF);
  expect(screen.getByText(/The station is in Off, so nothing is changed from the Access view/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Change areas' }).disabled).toBe(true);
  expect(respond).not.toHaveBeenCalled();
  cleanup();
  for (const [status, said] of [[403, /This sign-in cannot change a screen’s areas\. It takes an administrator who has signed in; the house network alone is not enough/],
    [401, /Sign in as an administrator/], [404, /does not offer its pairing records to Admin/], [503, /pairing record could not be read just now/]]) {
    await shared('screen-a', {}, { screens: [status, null] });
    expect(screen.getByText(said)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change areas' }).disabled).toBe(true);
    // The areas the model knows are still shown.
    expect(part('How this screen gets access').getByText('may view and act')).toBeTruthy();
    cleanup(); respond.mockReset();
  }
  // A screen that is not paired has no areas to change, and is paired elsewhere.
  const { container } = await shared('panel-c');
  expect(screen.getByText('This screen is not paired, so it has no areas. It is paired, with its areas, on the Screens page.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Change areas' })).toBeNull();
  expect(hrefs(container)).toContain('/admin/household/screens');
  expect(respond).not.toHaveBeenCalled();
});

it('names each move of an area once', () => {
  expect(areaChanges([{ id: 'media', act: true }, { id: 'school', act: false }, { id: 'home', act: true }],
    [{ id: 'school', act: true }, { id: 'home', act: false }, { id: 'piano', act: true }])).toEqual([
    { id: 'piano', kind: 'gains', act: true }, { id: 'school', kind: 'more', act: true }, { id: 'home', kind: 'less', act: false }, { id: 'media', kind: 'loses', act: true }]);
  expect(areaChanges([{ id: 'media', act: true }], [{ id: 'media', act: true }])).toEqual([]);
});

it('counts an API as closed only when no area the screen keeps still opens it', () => {
  const data = { services: [{ operations: [
    { id: 'one', via: { area: 'media', kind: 'view' } }, { id: 'two', via: { area: 'media', kind: 'act' } },
    { id: 'two', via: { area: 'school', kind: 'act' } }, { id: 'three', via: { area: 'media', kind: 'view' } },
    { id: 'three', via: { area: 'any', kind: 'view' } }, { id: 'four', via: { area: 'school', kind: 'act' } }] }] };
  // Losing media closes only the one API that nothing else opens.
  expect(taken(data, { id: 'media', kind: 'loses' }, [{ id: 'school', act: true }])).toBe(1);
  // With school look-only as well, the API both areas let it use goes too.
  expect(taken(data, { id: 'media', kind: 'loses' }, [{ id: 'school', act: false }])).toBe(2);
  expect(taken(data, { id: 'school', kind: 'less' }, [{ id: 'media', act: true }, { id: 'school', act: false }])).toBe(1);
  expect(taken(data, { id: 'home', kind: 'gains' }, [{ id: 'home', act: true }])).toBe(0);
});

it('reads the server\u2019s sources as they are: a built-in parent, a parent\u2019s selection, and what a new role names', () => {
  const roles = [{ id: 'made', name: 'Made' }, { id: 'reader', name: 'Reader' }, { id: 'child', name: 'Child' }];
  const role = (extra = {}) => ({ id: 'made', name: 'Made', parents: [], direct: [], inherited: [], future: [], futureActions: [], ...extra });
  // A built-in parent arrives as a source with no service or effects, and a custom parent's selection with a longer path.
  const changed = summarize({ candidate: { kind: 'saveRole', role: { id: 'made', direct: [] } }, diff: { kind: 'saveRole', roleChanges: [
    { roleId: 'made', before: role(), after: role({ parents: ['member', 'reader'] }), added: ['school.items.read'], removed: [],
      addedFuture: [{ path: ['made', 'member'], defaultRole: 'member', actions: ['media.items.read'] },
        { path: ['made', 'reader'], serviceId: 'school', effects: ['read'], includeFuture: true, actions: ['school.items.read'] }],
      removedFuture: [{ path: ['made', 'member'], defaultRole: 'member', actions: [] }] },
    { roleId: 'child', before: role({ id: 'child', name: 'Child' }), after: role({ id: 'child', name: 'Child' }), added: ['school.items.read'], removed: [], addedFuture: [], removedFuture: [] },
  ] }, changes: [] }, roles);
  const texts = changed.lines.map(line => line.text);
  expect(texts).toContain('Through \u201cReader\u201d, it selects everything in school that reads, and whatever is added there later.');
  expect(texts.some(text => /^Select |^Stop selecting /.test(text))).toBe(false);
  expect(changed.lines.find(line => line.text === '\u201cChild\u201d, which inherits from it, gains').ids).toEqual(['school.items.read']);

  // The server's `direct` holds what a selection gives as well; only what the candidate names is said to be named.
  const selection = { path: ['made'], serviceId: 'school', effects: ['read'], includeFuture: true };
  const created = summarize({ candidate: { kind: 'saveRole', role: { id: 'made', direct: [] } }, diff: { kind: 'saveRole', roleChanges: [
    { roleId: 'made', before: null, after: role({ direct: ['school.items.read'], future: [selection] }), added: ['school.items.read'], removed: [],
      addedFuture: [{ ...selection, actions: ['school.items.read'] }], removedFuture: [] }] }, changes: [] }, roles);
  expect(created.lines[0]).toMatchObject({ text: 'Create the role \u201cMade\u201d.', ids: [], detail: 'It names no permission by id.' });
  expect(created.lines[1]).toMatchObject({ text: 'Select everything in school that reads, and whatever is added there later.', ids: ['school.items.read'] });
});
