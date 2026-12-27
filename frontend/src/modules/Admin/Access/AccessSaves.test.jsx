import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The reads are the real ones; only the network is invented. What is saved changes the invented household.
const api = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: api, daysideApiResponse: respond }));
import { answer, currentModel, membershipServer, policyNow, publishFixture, resetFixtures } from './accessFixtures.js';
import { inAccess, policyServer } from './accessTestKit.jsx';
import { useAccessRead } from './useAccessModel.js';
import { PROBLEM } from './words.js';

const POLICY = 'api/v1/admin/access';
const MODEL = `${POLICY}/model`;
const refusal = status => Object.assign(new Error(`HTTP ${status}`), { status });
const LONG = 10 * 60_000;

let forced;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  Element.prototype.scrollIntoView ??= () => {};
  forced = {};
  api.mockImplementation(async path => {
    if (forced[path]) return forced[path]();
    if (path === MODEL) return structuredClone(currentModel());
    const { status, body } = answer(path);
    if (status !== 200) throw refusal(status);
    return structuredClone(body);
  });
  const membership = membershipServer(), policy = policyServer();
  respond.mockImplementation((path, init) => (path.startsWith(`${POLICY}/membership/`) ? membership(path, init) : policy(path, init)));
});
afterEach(() => { cleanup(); api.mockReset(); respond.mockReset(); resetFixtures(); vi.useRealTimers(); });

const asked = path => api.mock.calls.filter(([called]) => called === path).length;
const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const open = async at => { render(inAccess(at)); await settle(); };
const click = async element => { await act(async () => { fireEvent.click(element); }); await settle(); };
const button = name => screen.getByRole('button', { name });
const pane = name => within(screen.getByRole('navigation', { name }));
const inPane = (name, id) => pane(name).getAllByRole('link').find(link => link.getAttribute('href').endsWith(`/${id}`))?.textContent ?? null;
const at = () => screen.getByTestId('address').textContent;

async function makeAdmin() {
  await click(button('Edit'));
  await click(button('Make an administrator'));
  await click(button('Publish'));
}

it('shows a role taken from a person after one new read of the summary, and reads it no more', async () => {
  await open('/admin/access/person/adult-three');
  expect(asked(MODEL)).toBe(1);
  const through = () => screen.getByRole('region', { name: 'Gets access through' }).textContent;
  expect(through()).toMatch(/helper/i);
  const history = `${POLICY}/history?kind=person&id=adult-three`;
  expect(asked(history)).toBe(1);
  await click(button('Edit'));
  await click(button('Remove role helper'));
  await click(button('Publish'));
  expect(asked(MODEL)).toBe(2);
  expect(asked(history)).toBe(2);
  expect(through()).not.toMatch(/helper/i);
  const policies = asked(POLICY);
  await settle(LONG);
  expect([asked(MODEL), asked(POLICY), asked(history)]).toEqual([2, policies, 2]);
});

it('lists a new group beside the page after one new read, though it was saved in two steps', async () => {
  await open('/admin/access/groups/new');
  fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: 'Garden crew' } });
  await click(screen.getByRole('checkbox', { name: 'adult-three' }));
  await click(screen.getByRole('textbox', { name: 'Role' }));
  await click(screen.getByRole('option', { name: 'Helper', hidden: true }));
  await click(button('Review'));
  expect(inPane('People', 'policy.garden-crew')).toBeNull();
  await click(button('Publish'));
  expect(respond.mock.calls.filter(([path]) => path === `${POLICY}/activate`)).toHaveLength(2);
  expect(asked(MODEL)).toBe(2);
  expect(inPane('People', 'policy.garden-crew')).toContain('Garden crew');
  await settle(LONG);
  expect(asked(MODEL)).toBe(2);
});

it('shows a new place beside the page after one new read, though the policy’s revision is the same', async () => {
  await open('/admin/access/person/adult-three');
  const { revision } = policyNow();
  expect(inPane('People', 'adult-three')).toContain('Member');
  await makeAdmin();
  expect(policyNow().revision).toBe(revision);
  expect(inPane('People', 'adult-three')).toContain('Administrator');
  expect(asked(MODEL)).toBe(2);
  await settle(LONG);
  expect(asked(MODEL)).toBe(2);
});

it('opens the page of a new role at once, and lists it', async () => {
  await open('/admin/access/roles/new');
  fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: 'Gardener' } });
  await click(button('Review'));
  await click(button('Publish'));
  expect(at()).toBe('/admin/access/role/gardener');
  expect(inPane('Roles', 'gardener')).toContain('Gardener');
});

it('takes the answer of the last of two quick saves, and reads nothing late after the page is left', async () => {
  await open('/admin/access/person/adult-three');
  const answers = [];
  forced[MODEL] = () => new Promise(resolve => { const as = structuredClone(currentModel()); answers.push(() => resolve(as)); });
  await makeAdmin();
  await click(button('Undo'));
  await click(button('Publish'));
  expect(answers).toHaveLength(2);
  await act(async () => { answers[1](); });
  await act(async () => { answers[0](); });
  await settle();
  expect(inPane('People', 'adult-three')).toContain('Member');
  delete forced[MODEL];
  await click(within(screen.getByRole('navigation', { name: 'Access' })).getByRole('link', { name: 'History' }));
  const before = asked(MODEL);
  await settle(LONG);
  expect(asked(MODEL)).toBe(before);
});

it.each([
  ['a role', async () => { await click(button('Edit')); await click(button('Remove role helper')); }, async () => { await click(button('Publish')); }, 2],
  ['a place', async () => { await click(button('Edit')); await click(button('Make an administrator')); }, async () => { await click(button('Publish')); }, 2],
  ['the ownership', async () => { await click(button('Edit')); await click(button('Hand over ownership')); await click(button('Hand over')); }, async () => { await click(button('Hand over')); }, 1],
])('tells the frame when %s is saved after its page was left', async (_, prepare, publish, reads) => {
  await open(`/admin/access/person/${reads === 1 ? 'adult-two' : 'adult-three'}`);
  await prepare();
  const real = respond.getMockImplementation();
  let release;
  respond.mockImplementation(async (path, init) => { const reply = await real(path, init); if (path.endsWith('/activate')) await new Promise(resolve => { release = resolve; }); return reply; });
  await publish();
  await click(within(screen.getByRole('navigation', { name: 'Access' })).getByRole('link', { name: 'History' }));
  expect(asked(MODEL)).toBe(1);
  await act(async () => { release(); });
  await settle(LONG);
  expect(asked(MODEL)).toBe(reads);
});

it('reads nothing at all after a handover', async () => {
  await open('/admin/access/person/adult-two');
  await click(button('Edit'));
  await click(button('Hand over ownership'));
  await click(button('Hand over'));
  const before = api.mock.calls.length;
  await click(button('Hand over'));
  await settle(LONG);
  expect(respond.mock.calls.at(-1)[0]).toBe(`${POLICY}/membership/activate`);
  expect(api.mock.calls.length).toBe(before);
});

it('shows nothing of a summary that is refused later, and keeps it when it only fails', async () => {
  await open('/admin/access/person/adult-three');
  forced[MODEL] = () => { throw refusal(503); };
  await makeAdmin();
  await settle(LONG);
  expect(inPane('People', 'adult-three')).toContain('Member');
  forced[MODEL] = () => { throw refusal(403); };
  await click(button('Undo'));
  await click(button('Publish'));
  expect(inPane('People', 'adult-three')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Access mode/ })).toBeNull();
});

it('reads the summary once more, and only once, when the policy beside it is newer', async () => {
  const old = structuredClone(currentModel());
  const now = { ...policyNow(), revision: old.policyRevision + 1 };
  forced[MODEL] = () => structuredClone(old);
  forced[POLICY] = () => structuredClone(now);
  await open('/admin/access/people');
  const row = () => document.querySelector('.access-index a[href="/admin/access/person/adult-three"]').closest('tr').textContent;
  expect(row()).toContain('1 role');
  expect(row()).not.toContain('Helper');
  expect(asked(MODEL)).toBe(2);
  await settle(LONG);
  expect(asked(MODEL)).toBe(2);
});

it('never shows the name of a role that was taken away while the summary could not be read', async () => {
  forced[MODEL] = () => { throw refusal(503); };
  await open('/admin/access/people');
  await settle(LONG);
  publishFixture({ kind: 'revoke', assignmentId: 'assignment.adult-three.helper' });
  delete forced[MODEL];
  const seen = [];
  const watch = new MutationObserver(() => seen.push(document.querySelector('.access-index a[href="/admin/access/person/adult-three"]')?.closest('tr').textContent ?? ''));
  watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  await click(button(/try again|retry/i));
  watch.disconnect();
  expect(seen.some(text => text.includes('adult-three'))).toBe(true);
  expect(seen.filter(text => text.includes('Helper'))).toEqual([]);
});

it('hands on nothing of a refused read until it is allowed again, and keeps it through other failures', async () => {
  const path = `${POLICY}/targets`;
  const seen = [];
  let reply = () => ({ round: 1 });
  forced[path] = () => reply();
  const { result } = renderHook(() => { const read = useAccessRead(path); seen.push(read.data?.round ?? null); return read; });
  const again = async next => { reply = next; seen.length = 0; act(() => result.current.reload()); await settle(LONG); };
  await settle();
  expect(result.current.data).toEqual({ round: 1 });
  await again(() => { throw refusal(503); });
  expect([result.current.data, result.current.error.status]).toEqual([{ round: 1 }, 503]);
  await again(() => { throw refusal(403); });
  expect([result.current.data, result.current.error.status]).toEqual([null, 403]);
  // Asked again after that, the refused answer is not shown while it waits, nor when it fails in another way.
  await again(() => { throw refusal(503); });
  expect(seen.filter(Boolean)).toEqual([]);
  await again(() => ({ round: 2 }));
  expect(result.current.data).toEqual({ round: 2 });
  await again(() => { throw refusal(401); });
  expect(result.current.data).toBeNull();
});

const changes = () => screen.getByRole('region', { name: 'Changes' });
const historyOf = (kind, id) => `${POLICY}/history?kind=${kind}&id=${id}`;

it.each([[401, PROBLEM.signIn.title], [403, PROBLEM.notAdmin.title]])('shows none of a person’s changes once their history answers %i', async (status, title) => {
  await open('/admin/access/person/adult-three');
  await makeAdmin();
  expect(changes().querySelectorAll('li').length).toBeGreaterThan(0);
  forced[historyOf('person', 'adult-three')] = () => { throw refusal(status); };
  await click(button('Undo'));
  await click(button('Publish'));
  await settle(LONG);
  expect(changes().querySelectorAll('li')).toHaveLength(0);
  expect(within(changes()).getByText(title)).toBeTruthy();
});

it('keeps a person’s changes on screen when their history could not be read again', async () => {
  await open('/admin/access/person/adult-three');
  await makeAdmin();
  const rows = changes().querySelectorAll('li').length;
  forced[historyOf('person', 'adult-three')] = () => { throw refusal(503); };
  await click(button('Undo'));
  await click(button('Publish'));
  await settle(LONG);
  expect(changes().querySelectorAll('li')).toHaveLength(rows);
});

it('asks for the whole policy in place of a role’s history only on a server without that address', async () => {
  const reads = async status => {
    cleanup();
    api.mockClear();
    if (status) forced[historyOf('role', 'helper')] = () => { throw refusal(status); };
    await open('/admin/access/role/helper');
    await settle(LONG);
    return asked(POLICY);
  };
  const usual = await reads(null);
  for (const status of [401, 403, 503]) expect(await reads(status), String(status)).toBe(usual);
  expect(await reads(404)).toBe(usual + 1);
});

/** Holds the next publish before the server has it: what is read meanwhile is the state before the save. */
function slowly() {
  const real = respond.getMockImplementation();
  let go;
  const held = new Promise(resolve => { go = resolve; });
  respond.mockImplementation(async (path, init) => { if (path.endsWith('/activate')) await held; return real(path, init); });
  return async () => { await act(async () => { go(); }); await settle(LONG); };
}
const bar = name => within(screen.getByRole('navigation', { name: 'Access' })).getByRole('link', { name });
const removeHelper = async () => { await click(button('Edit')); await click(button('Remove role helper')); };

it.each([
  ['a role', removeHelper],
  ['a place (which has no revision)', async () => { await click(button('Edit')); await click(button('Make an administrator')); }],
])('shows %s changed in the history opened before it was saved', async (_, prepare) => {
  await open('/admin/access/person/adult-three');
  await prepare();
  const release = slowly();
  await click(button('Publish'));
  await click(bar('History'));
  const lines = () => document.querySelectorAll('.access-history__day li').length;
  const before = lines(), reads = asked(POLICY);
  expect(before).toBeGreaterThan(0);
  await release();
  expect(lines()).toBe(before + 1);
  expect(asked(POLICY)).toBe(reads + 1);
});

it('shows it in the overview opened before it was saved', async () => {
  await open('/admin/access/person/adult-three');
  await removeHelper();
  const release = slowly();
  await click(button('Publish'));
  await click(bar('Overview'));
  const first = () => document.querySelector('.access--overview').textContent;
  const before = first();
  await release();
  expect(first()).not.toBe(before);
  expect(first()).toContain(policyNow().history.at(-1).sentence);
});

it('lists a new group on the page of people opened before it was saved', async () => {
  await open('/admin/access/groups/new');
  fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: 'Garden crew' } });
  await click(screen.getByRole('checkbox', { name: 'adult-three' }));
  await click(button('Review'));
  const release = slowly();
  await click(button('Publish'));
  await click(bar('People'));
  const groups = () => screen.getByRole('region', { name: 'Groups' }).textContent;
  expect(groups()).not.toContain('Garden crew');
  await release();
  expect(groups()).toContain('Garden crew');
});

it('follows it on the page of a role opened before it was saved', async () => {
  await open('/admin/access/person/adult-three');
  await removeHelper();
  const release = slowly();
  await click(button('Publish'));
  await click(bar('Roles'));
  await click(document.querySelector('.access-index a[href="/admin/access/role/helper"]'));
  const holders = () => screen.getByRole('region', { name: 'Who has it' }).textContent;
  expect(holders()).toContain('adult-three');
  await release();
  expect(holders()).not.toContain('adult-three');
});

it('shows a new place on the same person’s page, opened again before it was saved', async () => {
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  await click(button('Make an administrator'));
  const release = slowly();
  await click(button('Publish'));
  await click(bar('People'));
  await click(document.querySelector('.access-index a[href="/admin/access/person/adult-three"]'));
  await settle(LONG);
  const place = () => document.querySelector('.access-through__row--place .access-through__name').textContent;
  expect(place()).toBe('Member');
  const reads = asked(`${POLICY}/membership`);
  await release();
  expect(place()).toBe('Administrator');
  expect(asked(`${POLICY}/membership`)).toBe(reads + 1);
});

it('reads again after a save what it changes, and only that', async () => {
  await open('/admin/access/person/adult-three');
  await removeHelper();
  await settle(LONG);
  api.mockClear();
  await click(button('Publish'));
  await settle(LONG);
  const again = api.mock.calls.map(([path]) => path).filter(path => !path.includes('/refusals'));
  expect([...new Set(again)].sort()).toEqual([POLICY, historyOf('person', 'adult-three'), `${POLICY}/membership`, MODEL, `${POLICY}/principals/person/adult-three?sources=branch`].sort());
  // The policy twice: for the page, and for the groups in the pane beside it.
  expect(again.length).toBeLessThanOrEqual(7);
});

it.each([
  ['answered 503', () => { throw refusal(503); }],
  ['has not been answered', () => new Promise(() => {})],
])('lists a new group beside the page when the first summary %s', async (_, first) => {
  forced[MODEL] = first;
  await open('/admin/access/groups/new');
  fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: 'Garden crew' } });
  await click(screen.getByRole('checkbox', { name: 'adult-three' }));
  await click(button('Review'));
  delete forced[MODEL];
  await click(button('Publish'));
  await settle(LONG);
  expect(inPane('People', 'policy.garden-crew')).toContain('Garden crew');
});

it('reads the policy once after a change published on the history page itself', async () => {
  await open('/admin/access/history?rev=receipt-3');
  await click(button('Restore'));
  const reads = asked(POLICY);
  await click(button('Publish'));
  await settle(LONG);
  expect(asked(POLICY)).toBe(reads + 1);
});

const placeNow = () => document.querySelector('.access-through__row--place .access-through__name').textContent;

it('shows a new place on the page as soon as it is saved, before anything is read again', async () => {
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  await click(button('Make an administrator'));
  const never = () => new Promise(() => {});
  for (const path of [MODEL, POLICY, `${POLICY}/membership`, `${POLICY}/principals/person/adult-three?sources=branch`]) forced[path] = never;
  await click(button('Publish'));
  expect(placeNow()).toBe('Administrator');
});

it('goes by the household’s own list once that is read again', async () => {
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  await click(button('Make an administrator'));
  const old = structuredClone(answer(`${POLICY}/membership`).body);
  forced[`${POLICY}/membership`] = () => structuredClone(old);
  await click(button('Publish'));
  expect(placeNow()).toBe('Member');
});

it('after a handover offers no Edit, shows no old places beside the page, and says to sign in again', async () => {
  await open('/admin/access/person/adult-two');
  expect(inPane('People', 'adult-one')).toContain('Owner');
  await click(button('Edit'));
  await click(button('Hand over ownership'));
  await click(button('Hand over'));
  await click(button('Hand over'));
  expect(placeNow()).toBe('Owner');
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(pane('People').queryByText(/^(Owner|Administrator|Member)$/)).toBeNull();
  expect(pane('People').getByRole('link', { name: 'Sign in again' })).toBeTruthy();
});

/** Refuses what the editors send. `reads` is what the policy's own read answers after that. */
function refuse(status, reads = status) {
  const real = respond.getMockImplementation();
  respond.mockImplementation(async (path, init) => {
    if (/\/(preview|activate)$/.test(path)) return new Response(JSON.stringify({ code: 'forbidden' }), { status });
    return path === POLICY && reads !== 200 ? new Response('{}', { status: reads }) : real(path, init);
  });
  return () => respond.mockImplementation(real);
}
const nameField = () => screen.getByRole('textbox', { name: /^Name/ });
const typeName = async name => { await act(async () => { fireEvent.change(nameField(), { target: { value: name } }); }); };

it.each([['role', 401], ['role', 403], ['group', 401], ['group', 403]])('locks a new %s after a %i and keeps what was typed, until this sign-in may change it again', async (kind, status) => {
  await open(`/admin/access/${kind}s/new`);
  await typeName('Garden crew');
  const allow = refuse(status);
  await click(button('Review'));
  expect(screen.getAllByText(status === 401 ? /sign-in has ended/ : /This sign-in cannot/).length).toBeGreaterThan(0);
  expect(nameField().value).toBe('Garden crew');
  expect(nameField().disabled).toBe(true);
  await click(button('Close'));
  expect(button('Review').disabled).toBe(true);
  expect(screen.getByRole('group', { name: 'Changes not yet published' }).textContent).toContain(status === 401 ? 'Signed out' : 'Administrators only');
  await click(button('Retry'));
  expect(nameField().disabled).toBe(true);
  allow();
  await click(button('Retry'));
  expect(nameField().value).toBe('Garden crew');
  expect(nameField().disabled).toBe(false);
  expect(button('Review').disabled).toBe(false);
});

it('locks a new role when its publish is refused, and keeps what was typed', async () => {
  await open('/admin/access/roles/new');
  await typeName('Gardener');
  await click(button('Review'));
  refuse(403);
  await click(button('Publish'));
  expect(nameField().value).toBe('Gardener');
  expect(nameField().disabled).toBe(true);
});

it('does not lock the editor when only the one change is refused', async () => {
  await open('/admin/access/roles/new');
  await typeName('Gardener');
  refuse(403, 200);
  await click(button('Review'));
  await click(button('Close'));
  expect(nameField().value).toBe('Gardener');
  expect(nameField().disabled).toBe(false);
  expect(button('Review').disabled).toBe(false);
});

it.each([401, 403])('offers no change of a person any more once a change of place answers %i', async status => {
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  refuse(status);
  forced[`${POLICY}/membership`] = () => { throw refusal(status); };
  await click(button('Make an administrator'));
  expect(screen.getByRole('alert').textContent).toMatch(/Nothing was changed/);
  expect(screen.queryByRole('button', { name: 'Make an administrator' })).toBeNull();
  expect(button('Remove role helper').disabled).toBe(true);
});

it('carries nothing published on one person’s page to the next, and empties the search', async () => {
  await open('/admin/access/person/adult-three');
  await makeAdmin();
  expect(screen.getByText(/is now an administrator/)).toBeTruthy();
  const search = () => screen.getByRole('searchbox', { name: 'Search access' });
  fireEvent.change(search(), { target: { value: 'adult' } });
  await click(pane('People').getAllByRole('link').find(link => link.getAttribute('href').endsWith('/adult-two')));
  expect(at()).toBe('/admin/access/person/adult-two');
  expect(screen.queryByText(/is now an administrator/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  expect(search().value).toBe('');
});
