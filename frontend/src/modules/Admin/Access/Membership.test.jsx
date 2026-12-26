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
const place = () => within(screen.getByRole('region', { name: 'Place in the household' }));
const current = () => place().getByRole('list', { name: 'Place in the household' }).querySelector('[aria-current="true"]').textContent;

it('shows the person’s place and lets the owner make a member an administrator through a review, then publish', async () => {
  person('adult-three');
  expect(current()).toBe('Member');
  expect(place().getByText(/A member uses the house’s apps\. Admin is for administrators/)).toBeTruthy();
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  expect(sent('preview')).toEqual([{ change: { kind: 'role', personId: 'adult-three', role: 'admin' } }]);
  const review = within(place().getByRole('region', { name: 'Review the change' }));
  expect(review.getByText('adult-three becomes an administrator, and can open Admin.')).toBeTruthy();
  expect(review.getByText(/is signed out everywhere and signs in again for it to apply\. Their other roles are kept/)).toBeTruthy();
  // Nothing is saved yet, and nothing else can be started.
  expect(sent('activate')).toEqual([]);
  expect(place().queryByRole('button', { name: 'Hand over ownership' })).toBeNull();
  await click(review.getByRole('button', { name: 'Publish' }));
  expect(sent('activate')).toEqual([{ digest: 'membership-1' }]);
  expect(place().getByRole('status').textContent).toMatch(/Published\. adult-three is now an administrator\./);
  expect(current()).toBe('Administrator');
  expect(place().getByRole('button', { name: 'Make a member' })).toBeTruthy();
  expect(reload).toHaveBeenCalled();
});

it('reads the page again once the server’s kept member list has caught up, so the roles shown agree with the new place', async () => {
  vi.useFakeTimers();
  try {
    person('adult-three');
    await click(place().getByRole('button', { name: 'Make an administrator' }));
    await click(within(place().getByRole('region', { name: 'Review the change' })).getByRole('button', { name: 'Publish' }));
    const atOnce = reload.mock.calls.length;
    expect(atOnce).toBeGreaterThan(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(reload.mock.calls.length).toBeGreaterThan(atOnce);
  } finally { vi.useRealTimers(); }
});

it('hands the ownership over only after a second confirmation that names the successor', async () => {
  person('adult-two');
  expect(current()).toBe('Administrator');
  await click(place().getByRole('button', { name: 'Hand over ownership' }));
  const review = within(place().getByRole('region', { name: 'Review the change' }));
  expect(review.getByRole('heading', { name: 'Hand over ownership to adult-two' })).toBeTruthy();
  expect(review.getByText('adult-one stops being the owner and stays an administrator.')).toBeTruthy();
  expect(review.getByText(/adult-two also becomes the head of the household/)).toBeTruthy();
  expect(review.queryByRole('button', { name: 'Publish' })).toBeNull();
  await click(review.getByRole('button', { name: 'Continue' }));
  expect(sent('activate')).toEqual([]);
  const confirm = within(place().getByRole('region', { name: 'Confirm the handover' }));
  expect(confirm.getByText(/You cannot take this back yourself/)).toBeTruthy();
  // Going back is still nothing saved.
  await click(confirm.getByRole('button', { name: 'Go back' }));
  expect(sent('activate')).toEqual([]);
  await click(within(place().getByRole('region', { name: 'Review the change' })).getByRole('button', { name: 'Continue' }));
  await click(within(place().getByRole('region', { name: 'Confirm the handover' })).getByRole('button', { name: 'Yes, make adult-two the owner' }));
  expect(sent('activate')).toEqual([{ digest: 'membership-1', confirm: 'adult-two' }]);
  expect(place().getByRole('status').textContent).toMatch(/adult-two is now the owner, and you are an administrator\..*You have been signed out/);
  expect(current()).toBe('Owner');
  expect(place().queryByRole('button')).toBeNull();
  // The sign-in has ended: nothing is read again with it.
  expect(reload).not.toHaveBeenCalled();
});

it('gives an administrator who is not the owner the place to read, and no control', () => {
  person('adult-three', { you: 'adult-two' });
  expect(current()).toBe('Member');
  expect(place().getByText(/Only the owner, .* can change this\. This sign-in is an administrator’s/)).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
  cleanup();
  person('adult-two', { you: 'adult-two' });
  expect(place().getByText(/An administrator cannot change their own place/)).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
});

it('tells the owner on their own page that ownership is handed over, never dropped, and to whom it can go', () => {
  const { container } = person('adult-one');
  expect(current()).toBe('Owner');
  expect(place().getByText(/You stop being the owner only by handing the ownership to another adult who can sign in/)).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
  expect(hrefs(container.querySelector('[aria-label="Place in the household"]') ?? container)).toEqual(expect.arrayContaining(['/admin/access/person/adult-two', '/admin/access/person/adult-three']));
  expect(hrefs(container)).not.toContain('/admin/access/person/teen-one?');
});

it('offers a child neither administrator nor ownership, and says why', () => {
  person('teen-one');
  expect(place().getByText('A child’s account cannot be an administrator or the owner.')).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
});

it('works in Off, where the policy below is read only', async () => {
  person('adult-three', { overrides: { '=api/v1/admin/access': policyInOff() } });
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  expect(within(place().getByRole('region', { name: 'Review the change' })).getByRole('button', { name: 'Publish' }).disabled).toBe(false);
});

it.each([
  [[403, { code: 'owner_only' }], /Only the owner can change this/],
  [[409, { code: 'stale' }], /The household’s people changed while this was open/],
  [[409, { code: 'not_adult' }], /A child’s account cannot be an administrator or the owner\. Nothing was changed/],
  [[503, { code: 'history_unavailable' }], /could not be written to the history, so it was not made/],
  [[503, { code: 'membership_unavailable' }], /Open the History to see whether anything was recorded/],
])('says what became of a change the server did not take (%j)', async (refusal, text) => {
  person('adult-three', { refuse: { activate: refusal } });
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  await click(within(place().getByRole('region', { name: 'Review the change' })).getByRole('button', { name: 'Publish' }));
  expect(place().getByRole('alert').textContent).toMatch(text);
  expect(place().queryByRole('region', { name: 'Review the change' })).toBeNull();
  expect(current()).toBe('Member');
});

it('shows no control where the server has no membership route, and a reason when it could not be read', () => {
  person('adult-three', { overrides: { [MEMBERSHIP]: 404 } });
  expect(screen.queryByRole('region', { name: 'Place in the household' })).toBeNull();
  cleanup();
  person('adult-three', { overrides: { [MEMBERSHIP]: 503 } });
  expect(place().getByText(/could not be read just now/)).toBeTruthy();
  expect(place().queryByRole('button')).toBeNull();
});

it('lists a change of membership in the history, in plain words, with nothing to go back to', async () => {
  expect(describeRevision({ kind: 'membership', change: 'handover', actor: 'adult-one', person: 'adult-two' })).toBe('Ownership handed over from adult-one to adult-two.');
  expect(describeRevision({ kind: 'membership', change: 'role', actor: 'adult-one', person: 'adult-three', to: 'admin' })).toBe('adult-three made an administrator by adult-one.');
  expect(describeRevision({ kind: 'membership', change: 'role', actor: 'adult-one', person: 'adult-three', to: 'member', failed: true })).toMatch(/started, and not made\. Nothing changed/);
  person('adult-three');
  await click(place().getByRole('button', { name: 'Make an administrator' }));
  await click(within(place().getByRole('region', { name: 'Review the change' })).getByRole('button', { name: 'Publish' }));
  cleanup();
  render(inAdmin(<PolicyHistory />, { at: '/admin/access/history', path: '/admin/access/history' }));
  const first = screen.getAllByRole('listitem')[0];
  expect(first.textContent).toMatch(/^Place.*adult-three made an administrator by adult-one\./);
  expect(within(first).queryByRole('button')).toBeNull();
});
