import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import PrincipalPage from './PrincipalPage.jsx';
import PolicyHistory, { describeRevision } from './PolicyHistory.jsx';
import { fixtureModel, membershipNow, membershipServer, policyInOff, resetFixtures } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin, policyServer } from './accessTestKit.jsx';

const MEMBERSHIP = 'api/v1/admin/access/membership';
const SAVED = { 'api/v1/admin/access/model': { ...fixtureModel, policySaved: true, policyRevision: 4 } };
const reload = vi.fn();
afterEach(() => { cleanup(); respond.mockReset(); resource.mockReset(); reload.mockReset(); resetFixtures(); });

function person(id, { you = 'adult-one', overrides = {}, refuse = {} } = {}) {
  // Read on every render, so a published change shows as the page reads again.
  resource.mockImplementation(path => fixtureResource({ ...SAVED, ...(you === 'adult-one' ? {} : { ['=' + MEMBERSHIP]: membershipNow(you) }), ...overrides }, { reload })(path));
  const membership = membershipServer({ you, refuse });
  const policy = policyServer();
  respond.mockImplementation((path, init) => (path.startsWith(MEMBERSHIP + '/') ? membership(path, init) : policy(path, init)));
  return render(inAdmin(<PrincipalPage kind="person" />, { at: `/admin/access/person/${id}`, path: '/admin/access/person/:id' }));
}
const sent = route => respond.mock.calls.filter(([path]) => path === `${MEMBERSHIP}/${route}`).map(([, init]) => init.data);
const click = async element => { await act(async () => { fireEvent.click(element); }); };
const place = () => within(document.querySelector('.access-through__row--place'));
const current = () => document.querySelector('.access-through__row--place .access-through__name').textContent;
const edit = () => click(screen.getByRole('button', { name: 'Edit' }));
const review = () => within(screen.getByRole('region', { name: 'Review the change' }));

it('shows the person’s place as in force today, and lets the owner make a member an administrator through the one review', async () => {
  person('adult-three');
  expect(current()).toBe('Member');
  expect(place().getByText(/A member uses the house’s apps\. Admin is for administrators/)).toBeTruthy();
  expect(place().getByText('in force today')).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
  await edit();
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  expect(sent('preview')).toEqual([{ change: { kind: 'role', personId: 'adult-three', role: 'admin' } }]);
  expect(review().getByText('adult-three becomes an administrator, and can open Admin.')).toBeTruthy();
  expect(review().getByText(/is signed out everywhere and signs in again for it to apply\. Their other roles are kept/)).toBeTruthy();
  // The page says which value the edit changes: the profile, which is what is in force.
  expect(review().getByText(/publishing changes the person’s profile, which is what is in force today/)).toBeTruthy();
  // Nothing is saved yet, and nothing else can be started.
  expect(sent('activate')).toEqual([]);
  expect(place().queryByRole('button', { name: 'Hand over ownership' })).toBeNull();
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toEqual([{ digest: 'membership-1' }]);
  expect(screen.getByText(/Published\. adult-three is now an administrator/)).toBeTruthy();
  expect(current()).toBe('Administrator');
  expect(reload).toHaveBeenCalled();
  // The way back is the reverse change, through the same review.
  await click(screen.getByRole('button', { name: 'Undo' }));
  expect(sent('preview').at(-1)).toEqual({ change: { kind: 'role', personId: 'adult-three', role: 'member' } });
});

it('reads the page again once the server’s kept list of people has caught up, so the roles shown agree with the new place', async () => {
  vi.useFakeTimers();
  try {
    person('adult-three');
    await edit();
    await click(place().getByRole('button', { name: 'Make an administrator' }));
    await click(review().getByRole('button', { name: 'Publish' }));
    const atOnce = reload.mock.calls.length;
    expect(atOnce).toBeGreaterThan(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(reload.mock.calls.length).toBeGreaterThan(atOnce);
  } finally { vi.useRealTimers(); }
});

it('hands the ownership over only after it is asked twice, both times in red and by name', async () => {
  person('adult-two');
  expect(current()).toBe('Administrator');
  await edit();
  await click(place().getByRole('button', { name: 'Hand over ownership' }));
  expect(review().getByRole('heading', { name: 'Hand over ownership to adult-two' })).toBeTruthy();
  expect(review().getByText('adult-one stops being the owner and stays an administrator.')).toBeTruthy();
  expect(review().getByText(/adult-two also becomes the head of the household/)).toBeTruthy();
  expect(review().queryByRole('button', { name: 'Publish' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Review the change' }).className).toMatch(/access-dock--danger/);
  await click(review().getByRole('button', { name: 'Hand over' }));
  expect(sent('activate')).toEqual([]);
  expect(review().getByRole('heading', { name: 'Make adult-two the owner?' })).toBeTruthy();
  expect(review().getByText(/You cannot take this back yourself/)).toBeTruthy();
  // Cancel on the second step goes back to the first, and still nothing is saved.
  await click(review().getByRole('button', { name: 'Cancel' }));
  expect(sent('activate')).toEqual([]);
  await click(review().getByRole('button', { name: 'Hand over' }));
  await click(review().getByRole('button', { name: 'Hand over' }));
  expect(sent('activate')).toEqual([{ digest: 'membership-1', confirm: 'adult-two' }]);
  expect(screen.getByText(/adult-two is now the owner, and you are an administrator\. You have been signed out/)).toBeTruthy();
  expect(current()).toBe('Owner');
  // It cannot be undone from here, and the sign-in has ended: nothing is read again with it.
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  expect(reload).not.toHaveBeenCalled();
});

it.each(['handover_incomplete', 'handover_history_incomplete'])('shows who became the owner and warns about unfinished steps (%s)', async warning => {
  person('adult-two', { refuse: { activate: [200, { done: true, summary: { kind: 'handover', personId: 'adult-two', warning, signedOut: [],
    text: 'adult-two is now the owner. Check both profiles and sign-ins. Do not repeat the handover.'
      + (warning === 'handover_history_incomplete' ? ' History could not record the unfinished steps.' : '') } }] } });
  await edit();
  await click(place().getByRole('button', { name: 'Hand over ownership' }));
  await click(review().getByRole('button', { name: 'Hand over' }));
  await click(review().getByRole('button', { name: 'Hand over' }));
  const notice = screen.getByText(/adult-two is now the owner.*Check both/i).textContent;
  expect(notice.includes('History could not record')).toBe(warning === 'handover_history_incomplete');
  expect(screen.queryByText(/You have been signed out/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  expect(reload).not.toHaveBeenCalled();
});

it('gives an administrator who is not the owner the place to read, and says who changes it', async () => {
  person('adult-three', { you: 'adult-two' });
  expect(current()).toBe('Member');
  await edit();
  expect(place().getByText(/Only the owner, .*, changes this\./)).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
  cleanup();
  person('adult-two', { you: 'adult-two' });
  await edit();
  expect(place().getByText(/An administrator cannot change their own place/)).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
});

it('tells the owner on their own page that ownership is handed over, never dropped, and to whom it can go', async () => {
  person('adult-one');
  expect(current()).toBe('Owner');
  await edit();
  expect(place().getByText(/You stop being the owner only by handing the ownership to another adult who can sign in/)).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
  expect(hrefs(document.querySelector('.access-through__row--place'))).toEqual(expect.arrayContaining(['/admin/access/person/adult-two', '/admin/access/person/adult-three']));
});

it('offers a child neither administrator nor ownership, and says why', async () => {
  person('teen-one');
  await edit();
  expect(place().getByText('A child’s account cannot be an administrator or the owner.')).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
});

it('works in Off, where the policy’s own rows are read only', async () => {
  person('adult-three', { overrides: { '=api/v1/admin/access': policyInOff() } });
  await edit();
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  expect(review().getByRole('button', { name: 'Publish' }).disabled).toBe(false);
});

it.each([
  [[403, { code: 'owner_only' }], /Only the owner can change this/],
  [[409, { code: 'stale' }], /The household’s people changed while this was open/],
  [[409, { code: 'not_adult' }], /A child’s account cannot be an administrator or the owner\. Nothing was changed/],
  [[503, { code: 'history_unavailable' }], /could not be written to the history, so it was not made.*Review.*again/],
  [[503, { code: 'handover_unconfirmed' }], /Could not confirm who owns the household/],
  [[503, { code: 'membership_history_incomplete' }], /History may show a change that did not finish/],
  [[503, { code: 'membership_unavailable' }], /Open the History to see whether anything was recorded/],
])('says what became of a change the server did not take (%j)', async (refusal, text) => {
  person('adult-three', { refuse: { activate: refusal } });
  await edit();
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  await click(review().getByRole('button', { name: 'Publish' }));
  expect(screen.getByRole('alert').textContent).toMatch(text);
  expect(screen.queryByRole('region', { name: 'Review the change' })).toBeNull();
  expect(current()).toBe('Member');
});

it('shows the place from the roles where the server has no route for it, and a reason when it could not be read', () => {
  person('adult-three', { overrides: { [MEMBERSHIP]: 404 } });
  expect(document.querySelector('.access-through__row--place')).toBeNull();
  expect(screen.getByText('comes with the place')).toBeTruthy();
  cleanup();
  person('adult-three', { overrides: { [MEMBERSHIP]: 503 } });
  expect(screen.getByText(/could not be read just now, so this person’s place is not shown and cannot be changed from here/)).toBeTruthy();
});

it('lists a change of membership in the history, in plain words, with nothing to go back to', async () => {
  expect(describeRevision({ kind: 'membership', change: 'handover', actor: 'adult-one', person: 'adult-two' })).toBe('Ownership handed over from adult-one to adult-two.');
  expect(describeRevision({ kind: 'membership', change: 'role', actor: 'adult-one', person: 'adult-three', to: 'admin' })).toBe('adult-three made an administrator by adult-one.');
  expect(describeRevision({ kind: 'membership', change: 'role', actor: 'adult-one', person: 'adult-three', to: 'member', failed: true })).toMatch(/started, and not made\. Nothing changed/);
  person('adult-three');
  await edit();
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  await click(review().getByRole('button', { name: 'Publish' }));
  cleanup();
  render(inAdmin(<PolicyHistory />, { at: '/admin/access/history', path: '/admin/access/history' }));
  const first = document.querySelector('.access-history__day li');
  expect(first.textContent).toMatch(/Place.*adult-one made adult-three an administrator\./);
  // A change of place is not a revision: there is nothing to restore.
  expect(screen.getByText(/A change of place is not a revision of the policy/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
});
