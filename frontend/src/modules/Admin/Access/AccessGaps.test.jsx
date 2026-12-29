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
import { fixtureCatalog, fixtureModel, policyInOff, policyNow, resetFixtures, entity } from './accessFixtures.js';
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

const edit = () => click(screen.getByRole('button', { name: 'Edit' }));
const bar = () => within(screen.getByRole('group', { name: 'Changes not yet published' }));

it('shows a whole-app selection saved before patterns as the pattern it is now, its own and its parent’s', () => {
  role('reader');
  const holds = () => within(screen.getByRole('group', { name: 'What it includes' }));
  expect(holds().getByText('school.* (read; ordinary only)').closest('li').textContent).toContain('including future matching actions');
  expect(holds().getByText('1 permission chosen one by one')).toBeTruthy();
  cleanup();
  const { container } = role('older-reader');
  expect(holds().getByText('school.* (read; ordinary only)').closest('li').textContent).toMatch(/including future matching actions.*from reader$/);
  expect(hrefs(container)).toContain('/admin/access/role/reader');
  cleanup();
  role('tutor');
  expect(holds().queryByText(/\*/)).toBeNull();
});

it('shows a role’s content limits with where each comes from, and that they hide nothing before Enforce', () => {
  role('older-reader');
  const made = part('Made of');
  expect(made.getByText('Rated PG-13, TV-14 or below; unrated items are hidden').nextSibling.textContent).toBe('set on this role');
  expect(made.getByText('Always hide items tagged: private').nextSibling.textContent).toBe('from a parent role');
  expect(made.getByText(/saved with the role and hide nothing yet\. They apply once Enforce is on, and warnings do not look at them\./)).toBeTruthy();
  cleanup();
  role('tutor');
  expect(part('Made of').getByText('None. People with this role see everything its actions reach.')).toBeTruthy();
  cleanup();
  // A built-in role has none, and a policy that cannot be read claims nothing about them.
  role('admin');
  expect(part('Made of').queryByText(/Content limit/)).toBeNull();
});

it('keeps an older selection as its pattern when the role is saved, and stores no selection again', async () => {
  role('reader');
  await edit();
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Readers' } });
  await click(bar().getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role).toEqual({ id: 'reader', name: 'Readers', parents: [], direct: ['media.queue.read'],
    patterns: [{ pattern: 'school.*', effects: ['read'], ordinary: true }], content: { maxRating: 'PG', blockLabels: ['private'] } });
});

it('takes a pattern away, and says who loses what it gave', async () => {
  role('reader');
  await edit();
  await click(screen.getByRole('button', { name: 'Stop holding school.* (read; ordinary only)' }));
  expect(bar().getByText('1 change')).toBeTruthy();
  await click(bar().getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role.patterns).toEqual([]);
  const review = part('Review the change');
  expect(review.getByText('Removes school.* (read; ordinary only): the role no longer covers 12 permissions (school 12) through it. It would also have covered eligible permissions added later under school if every effect was read. Ordinary permissions only. Sensitive permissions are excluded.')).toBeTruthy();
  expect(review.getByText(/It loses/).textContent).toMatch(/^It loses school\./);
  await click(review.getByRole('button', { name: 'Publish' }));
  expect(screen.getByText(/Published as revision 5/)).toBeTruthy();
});

it('edits a role’s content limits, and the review names the people whose view changes', async () => {
  role('reader');
  await edit();
  await pick('Highest rating', 'G, TV-Y, TV-G');
  await click(bar().getByRole('button', { name: 'Review' }));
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
  await edit();
  // The parent's limits are said beside the form, and lifting them is offered because there are some.
  expect(screen.getByText(/A limit set here replaces the parent’s\. Tags always hidden add up\./).textContent).toMatch(/From Reader: Rated PG/);
  await click(screen.getByRole('checkbox', { name: 'Lift the limits from parent roles' }));
  expect(screen.getByRole('textbox', { name: 'Highest rating' }).disabled).toBe(true);
  await click(bar().getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role).toEqual({ id: 'older-reader', name: 'Older reader', parents: ['reader'], direct: [], patterns: [], content: { unrestricted: true } });
  // Nobody has this role, and the review does not read as if somebody's access were checked and unchanged.
  expect(part('Review the change').getByText('No permission moves, and nobody has a role whose limits change.')).toBeTruthy();
  await click(part('Review the change').getByRole('button', { name: 'Cancel' }));
  await click(screen.getByRole('checkbox', { name: 'Lift the limits from parent roles' }));
  await click(bar().getByRole('button', { name: 'Review' }));
  expect(Object.keys(sent('preview')[1].candidate.role)).not.toContain('content');
});

it('says before the server does that two parent roles disagree about a limit, until the role settles it', async () => {
  open(<NewRolePage />, '/admin/access/roles/new', '/admin/access/roles/new');
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Both readers' } });
  await pick('Parent roles', 'Reader');
  expect(screen.queryByRole('alert')).toBeNull();
  await pick('Parent roles', 'Older reader');
  expect(screen.getByRole('alert').textContent).toMatch(/^The parent roles disagree about the highest rating\. Set it under Content limits, or change the parent roles\./);
  expect(bar().getByRole('button', { name: 'Review' }).disabled).toBe(true);
  await pick('Highest rating', 'PG-13, TV-14');
  expect(screen.queryByRole('alert')).toBeNull();
  await click(bar().getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role).toEqual({ id: 'both-readers', name: 'Both readers', direct: [], parents: ['reader', 'older-reader'], patterns: [], content: { maxRating: 'PG-13' } });
  expect(part('Review the change').getByText(/^Content limits for “Both readers”: Rated PG-13/)).toBeTruthy();
});

it('keeps what the role holds and its limits on the page in Off, with no Edit', () => {
  role('reader', { ...OFF, [POLICY]: policyInOff() });
  expect(within(screen.getByRole('group', { name: 'What it includes' })).getByText('school.* (read; ordinary only)')).toBeTruthy();
  expect(part('Made of').getByText(/hide nothing yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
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

it('changes a screen’s areas in place on its page, after saying what it gains and loses', async () => {
  const { container } = await shared('screen-a');
  const how = part('Gets access through');
  expect(sent('screens')).toEqual([{}]);
  expect(hrefs(container)).toEqual(expect.arrayContaining(['/admin/household/screens']));
  await edit();
  // Nothing changed yet, so there is nothing to review.
  expect(screen.queryByRole('group', { name: 'Changes not yet published' })).toBeNull();
  await click(how.getByRole('checkbox', { name: 'Media' }));
  await click(how.getByRole('checkbox', { name: 'People can use School' }));
  await click(how.getByRole('checkbox', { name: 'Fitness' }));
  await click(how.getByRole('checkbox', { name: 'People can use Fitness' }));
  expect(bar().getByText('3 changes')).toBeTruthy();
  await click(bar().getByRole('button', { name: 'Review' }));
  const review = part('Review the change');
  expect(review.getByRole('heading', { level: 3 }).textContent).toBe('Change what Display A may show');
  expect([...review.getAllByRole('list')[0].children].map(row => row.firstChild.textContent)).toEqual([
    'It gains Fitness, to look at only.', 'People can use School on it, where they could only look.', 'It loses Media.']);
  expect(review.getByText(/APIs? it can call today will be closed to it\./)).toBeTruthy();
  expect(review.getByText(/warnings use the new areas.*existing checks still apply/i)).toBeTruthy();
  expect(sent('areas')).toEqual([]);
  await click(review.getByRole('button', { name: 'Publish' }));
  expect(sent('areas')).toEqual([{ screenId: 'screen-a', expectedVersion: 3, areas: [{ id: 'school', act: true }, { id: 'fitness', act: false }] }]);
  expect(screen.getByText(/^Published\. It may now show School, Fitness \(look only\)\. The screen follows within a minute\./)).toBeTruthy();
  // The rows are the pairing record's at once; the page's own lists are read again.
  expect(how.getByText('Fitness').closest('li').textContent).toMatch(/look$/);
  expect(how.queryByText('Media')).toBeNull();
  expect(reload).toHaveBeenCalled();
  // The same review puts it back.
  await click(screen.getByRole('button', { name: 'Undo' }));
  expect(part('Review the change').getByText('It gains Media, to look at and to use.')).toBeTruthy();
});

it('keeps at least one area on a paired screen, and sends unpairing to the Screens page', async () => {
  await shared('tablet-b');
  await edit();
  await click(screen.getByRole('checkbox', { name: 'School' }));
  expect(bar().getByText('A paired screen keeps at least one area. To take them all away, unpair it on the Screens page.')).toBeTruthy();
  expect(bar().getByRole('button', { name: 'Review' }).disabled).toBe(true);
});

it('says so when the screen changed somewhere else, was refused, or could not be saved', async () => {
  for (const [status, said] of [
    [409, /changed somewhere else while this was open\. It has been read again\. Nothing was changed\. Make the change again\./],
    [403, /The server refused this change\. Nothing was changed\. Changing a screen takes an administrator’s own sign-in/],
    [401, /The sign-in has ended/], [503, /could not check or save this change just now\. Nothing was changed/],
  ]) {
    await shared('tablet-b', {}, { areas: [status, null] });
    await edit();
    await click(screen.getByRole('checkbox', { name: 'Media' }));
    await click(bar().getByRole('button', { name: 'Review' }));
    await click(screen.getByRole('button', { name: 'Publish' }));
    expect([status, screen.getByRole('alert').textContent]).toEqual([status, expect.stringMatching(said)]);
    expect(sent('screens')).toHaveLength(status === 409 ? 2 : 1);
    // What the screen has is unchanged; a refusal keeps what was chosen, still in Edit.
    if ([401, 403].includes(status)) expect(screen.getByRole('checkbox', { name: 'Media' }).checked).toBe(true);
    else expect(part('Gets access through').queryByText('Media')).toBeNull();
    cleanup(); respond.mockReset();
  }
});

it('keeps the chosen areas locked after a 401, and opens them only once a fresh read of the policy allows it', async () => {
  await shared('tablet-b', {}, { areas: [401, null] });
  await edit();
  await click(screen.getByRole('checkbox', { name: 'Media' }));
  await click(bar().getByRole('button', { name: 'Review' }));
  await click(screen.getByRole('button', { name: 'Publish' }));
  await click(screen.getByRole('button', { name: 'Close' }));
  const media = () => screen.getByRole('checkbox', { name: 'Media' });
  const locked = () => expect([media().checked, media().disabled, bar().getByRole('button', { name: 'Review' }).disabled]).toEqual([true, true, true]);
  locked();
  const works = respond.getMockImplementation();
  respond.mockImplementation(async () => new Response('', { status: 503 }));
  await click(screen.getByRole('button', { name: 'Retry' }));
  locked();
  respond.mockImplementation(works);
  await click(screen.getByRole('button', { name: 'Retry' }));
  expect([media().checked, media().disabled]).toEqual([true, false]);
});

it('offers no Edit, with the reason, when the areas cannot be changed from here', async () => {
  // In Off the Access view changes nothing, and asks the pairing routes nothing.
  await shared('screen-a', OFF);
  expect(screen.getByText(/The station is in Off, so nothing is changed from the Access view/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(respond).not.toHaveBeenCalled();
  cleanup();
  for (const [status, said] of [[403, /This sign-in cannot change a screen’s areas\. It takes an administrator who has signed in; the house network alone is not enough/],
    [401, /This sign-in has ended/], [404, /does not offer its pairing records to Admin/], [503, /pairing record could not be read just now/]]) {
    await shared('screen-a', {}, { screens: [status, null] });
    expect(screen.getByText(said)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getByText(status === 401 ? 'Signed out' : 'Read only here')).toBeTruthy();
    // The areas the model knows are still shown.
    expect(part('Gets access through').getByText('look and use')).toBeTruthy();
    cleanup(); respond.mockReset();
  }
  // A screen that is not paired has no areas to change, and is paired elsewhere.
  const { container } = await shared('panel-c');
  expect(screen.getByText(/This screen is not paired, so it has no areas\. It is paired, with its areas, on the/)).toBeTruthy();
  expect(screen.getByText('Not paired', { selector: '.access-head__fixed' })).toBeTruthy();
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

it('puts the picker first in Edit and the content limits under it: one line while there are none, the fields once somebody sets one', async () => {
  role('helper');
  await edit();
  const limits = screen.getByRole('group', { name: 'Content limits' });
  // The picker comes before the limits on the page.
  expect(screen.getByRole('group', { name: 'What it includes' }).compareDocumentPosition(limits) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(limits.textContent).toBe('Content limitsNone. People with this role see everything its actions reach.Set limits');
  expect(screen.queryByRole('textbox', { name: 'Highest rating' })).toBeNull();
  await click(within(limits).getByRole('button', { name: 'Set limits' }));
  expect(screen.getByRole('textbox', { name: 'Highest rating' })).toBeTruthy();
  cleanup();
  // A role with limits has the fields open.
  role('reader');
  await edit();
  expect(screen.getByRole('textbox', { name: 'Highest rating' }).value).toBe('PG, TV-Y7, TV-PG');
});

// ---- The picker: what a tick does to a row that is already held, and which pattern is named ----
const box = name => screen.getByRole('checkbox', { name });

it('unticks a fully held row instead of widening it, and shows a pattern narrowed to reads as partly held', async () => {
  role('coach');
  await edit();
  expect(box('Everything in Wellness').getAttribute('data-state')).toBe('all');
  // Narrowed to reads, the row is no longer all held: the box says some.
  await click(box('Reads only, for fitness.*'));
  expect(box('Everything in Wellness').getAttribute('data-state')).toBe('some');
  expect(box('Everything in Wellness').checked).toBe(false);
  await click(box('Reads only, for fitness.*'));
  expect(box('Everything in Wellness').getAttribute('data-state')).toBe('all');
  // A tick on a row that is all held takes it away. It never adds a wider pattern.
  await click(box('Everything in Wellness'));
  expect(box('Everything in Wellness').getAttribute('data-state')).toBe('none');
  await click(bar().getByRole('button', { name: 'Review' }));
  expect(sent('preview')[0].candidate.role.patterns).toEqual([]);
});

it('names, for each permission a role covers, the narrowest of its patterns that covers it', async () => {
  const coach = entity('roles', 'coach');
  const wide = coach.patterns[0];
  expect(wide.pattern).toBe('fitness.*');
  role('coach', { 'api/v1/admin/access/roles/coach': { ...coach, patterns: [wide, { ...wide, pattern: 'fitness.sessions.*', label: 'fitness.sessions.*' }] } });
  const covers = within(screen.getByRole('group', { name: 'Covers today' }));
  fireEvent.click(covers.getByRole('button', { name: 'Expand all' }));
  const text = screen.getByRole('group', { name: 'Covers today' }).textContent;
  // Two patterns, and each is named where it is the one that covers.
  expect(text).toMatch(/through fitness\.sessions\.\*/);
  expect(text).toMatch(/through fitness\.\*/);
  expect(text).not.toMatch(/through a pattern it holds/);
});
