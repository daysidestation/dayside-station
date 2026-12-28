import { readdirSync, readFileSync } from 'node:fs';
import React from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The reads are the real ones; only the network is invented. What is saved changes the invented household.
const api = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: api, daysideApiResponse: respond }));
import { answer, currentModel, membershipServer, policyNow, publishFixture, resetFixtures, seedGroups } from './accessFixtures.js';
import { inAccess, policyServer } from './accessTestKit.jsx';
import { useAccessLock } from './accessLock.js';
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
  const picker = screen.getByRole('combobox', { name: 'Looking at' });
  expect(picker.value).toBe('role:gardener');
  expect(within(picker).getByRole('option', { name: 'Gardener' })).toBeTruthy();
});

it('refreshes the selected role and its three shared reads once after a same-page save', async () => {
  const paths = [MODEL, POLICY, POLICY + '/permission-tree', POLICY + '/roles/helper'];
  const counts = () => paths.map(asked);
  await open('/admin/access/role/helper?edit=1');
  expect(counts()).toEqual([1, 1, 1, 1]);
  await typeName('Reading helper');
  await click(button('Review'));
  await click(button('Publish'));
  expect(screen.getByRole('heading', { name: 'Reading helper' })).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('role:helper');
  expect(counts()).toEqual([2, 2, 2, 2]);
  await settle(LONG);
  expect(counts()).toEqual([2, 2, 2, 2]);
});

it('keeps the fresh role when a mismatched policy answer arrives after Retry', async () => {
  const old = policyNow();
  old.revision -= 1;
  old.roles.find(role => role.id === 'helper').name = 'Former helper';
  let release;
  forced[POLICY] = () => {
    if (asked(POLICY) === 1) return old;
    if (asked(POLICY) === 2) return new Promise(resolve => { release = () => resolve(old); });
    return policyNow();
  };
  await open('/admin/access/role/helper?edit=1');
  const selected = () => screen.getByRole('combobox', { name: 'Looking at' }).value;
  expect(asked(POLICY)).toBe(2);
  expect(selected()).toBe('role:helper');
  expect(asked(POLICY + '/roles/helper')).toBe(0);
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(document.body.textContent).not.toContain('Former helper');
  await click(button('Retry'));
  expect(asked(POLICY)).toBe(3);
  expect(selected()).toBe('role:helper');
  expect(asked(POLICY + '/roles/helper')).toBe(1);
  expect(nameField().value).toBe('Helper');
  await typeName('Typed after Retry');
  await act(async () => { release(); });
  await settle(LONG);
  expect(asked(POLICY)).toBe(3);
  expect(nameField().value).toBe('Typed after Retry');
  expect(selected()).toBe('role:helper');
  expect(asked(POLICY + '/roles/helper')).toBe(1);
  expect(document.body.textContent).not.toContain('Former helper');
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it.each([
  ['permission', 'school.items.write'],
  ['operation', 'school.items.post'],
])('refreshes an open %s once after a role publish with a delayed summary', async (kind, id) => {
  const detail = `${POLICY}/${kind}s/${id}`;
  const paths = [MODEL, POLICY, POLICY + '/roles/helper', POLICY + '/permission-tree', detail];
  const counts = () => paths.map(asked);
  await open('/admin/access/role/helper?edit=1&' + kind + '=' + id);
  const records = () => kind === 'operation' ? within(screen.getByRole('article')) : screen;
  await click(records().getByRole('button', { name: /Who has it/ }));
  expect(records().getByRole('region', { name: 'Who can use it' })).toBeTruthy();
  expect(counts()).toEqual([1, 1, 1, 1, 1]);
  await typeName('Reading helper');
  await click(button('Review'));
  const release = holdRead(MODEL);
  await click(button('Publish'));
  expect(asked(MODEL)).toBe(2);
  expect(screen.queryByRole('region', { name: 'Who can use it' })).toBeNull();
  await release();
  expect(screen.getByRole('heading', { name: 'Reading helper' })).toBeTruthy();
  expect(records().getByRole('region', { name: 'Who can use it' })).toBeTruthy();
  expect(counts()).toEqual([2, 2, 2, 2, 2]);
  await settle(LONG);
  expect(counts()).toEqual([2, 2, 2, 2, 2]);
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
  expect(screen.queryByRole('link', { name: 'New group' })).toBeNull();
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

it('reuses the policy already read for role details on a server without a history address', async () => {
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
  expect(await reads(404)).toBe(usual);
});

/** Holds the next publish before the server has it: what is read meanwhile is the state before the save. */
function slowly() {
  const real = respond.getMockImplementation();
  let go;
  const held = new Promise(resolve => { go = resolve; });
  respond.mockImplementation(async (path, init) => { if (path.endsWith('/activate')) await held; return real(path, init); });
  return async (wait = LONG) => { await act(async () => { go(); }); await settle(wait); };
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
  await click(bar('Actions'));
  fireEvent.change(screen.getByRole('combobox', { name: 'Looking at' }), { target: { value: 'role:helper' } });
  await settle();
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
  // The page and pane read separately. The people and groups within the pane share one policy.
  expect(again.length).toBeLessThanOrEqual(6);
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
  expect(screen.queryByRole('navigation', { name: 'People' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Sign in again' })).toBeTruthy();
});

/** Refuses what the editors send. `reads` is what the policy's own read answers after that: a status, or a function that answers. */
function refuse(status, reads = status) {
  const real = respond.getMockImplementation();
  respond.mockImplementation(async (path, init) => {
    if (/\/(preview|activate)$/.test(path)) return new Response(JSON.stringify({ code: 'forbidden' }), { status });
    if (path === POLICY && typeof reads === 'function') return reads();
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

const EDITORS = [
  ['a new role', '/admin/access/roles/new', async () => {}],
  ['a new group', '/admin/access/groups/new', async () => {}],
  ['an existing role', '/admin/access/role/helper', async () => { await click(button('Edit')); }],
];
const down = () => { throw new TypeError('Failed to fetch'); };
const readOnly = () => new Response(JSON.stringify({ ...policyNow(), canChange: false }), { status: 200 });
const isLocked = () => { expect([nameField().value, nameField().disabled]).toEqual(['Garden crew', true]); };
const isOpen = () => { expect([nameField().value, nameField().disabled, button('Review').disabled]).toEqual(['Garden crew', false, false]); };

it.each(EDITORS.flatMap(([what, url, begin]) => [
  ['the policy cannot be read (503)', 503, /could not be read just now/],
  ['nothing answers', down, /could not be read just now/],
  ['the policy is read and may not be changed', readOnly, /cannot change it/],
].map(([when, reads, said]) => [what, when, url, begin, reads, said])))('keeps %s locked after a 403 when %s', async (_what, _when, url, begin, reads, said) => {
  await open(url);
  await begin();
  await typeName('Garden crew');
  refuse(403, reads);
  await click(button('Review'));
  isLocked();
  expect(document.querySelector('.access__lock').textContent).toMatch(said);
  await click(button('Close'));
  expect(button('Review').disabled).toBe(true);
  await click(button('Retry'));
  isLocked();
});

it.each(EDITORS)('opens %s after a 401 only when the read that Retry asked for says so', async (_what, url, begin) => {
  await open(url);
  await begin();
  await typeName('Garden crew');
  const answers = [];
  const works = respond.getMockImplementation();
  refuse(401, () => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }));
  await click(button('Review'));
  await click(button('Close'));
  isLocked();
  const retry = () => within(document.querySelector('.access__lock')).getByRole('button');
  const good = () => new Response(JSON.stringify(policyNow()), { status: 200 });
  // Held: locked, and a second press asks nothing more.
  await click(retry());
  await click(retry());
  expect(answers).toHaveLength(1);
  isLocked();
  await act(async () => { answers[0].resolve(new Response('{}', { status: 503 })); });
  await settle();
  isLocked();
  // No answer in time: locked, asked again, and the late good answer of the first opens nothing.
  await click(retry());
  await settle(LONG);
  isLocked();
  await click(retry());
  expect(answers).toHaveLength(3);
  await act(async () => { answers[1].resolve(good()); });
  await settle();
  isLocked();
  respond.mockImplementation(works);
  await act(async () => { answers[2].resolve(good()); });
  await settle();
  isOpen();
});

it('stays locked, with what was typed, when an older read of the policy arrives', async () => {
  await open('/admin/access/roles/new?permission=school.items.write');
  await typeName('Garden crew');
  const real = respond.getMockImplementation();
  let late;
  forced[POLICY] = () => new Promise(resolve => { const old = structuredClone(policyNow()); late = () => resolve(old); });
  respond.mockImplementation(async path => new Response('{}', { status: path.endsWith('/preview') ? 409 : 200 }));
  await click(button('Review'));
  await click(button('Close'));
  respond.mockImplementation(real);
  // A 409 hides the editor while a fresh policy is pending. Trigger the
  // refusal from the open action instead of submitting the old revision again.
  expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  forced[POLICY + '/permissions/school.items.write'] = () => { throw refusal(401); };
  await click(button(/Who has it/));
  isLocked();
  await act(async () => { late(); });
  await settle();
  isLocked();
});

it.each([[401, 401], [403, 403], [403, 503]])('closes the place too when a role change answers %i and the policy’s own read %i', async (status, reads) => {
  render(<MemoryRouter initialEntries={['/admin/access/role/helper', '/admin/access/person/adult-three']}>
    <Back />{inAccess().props.children}
  </MemoryRouter>);
  await settle();
  await click(button('Edit'));
  expect(button('Hand over ownership')).toBeTruthy();
  refuse(status, reads);
  await click(button('Remove role helper'));
  expect(screen.queryByRole('button', { name: 'Make an administrator' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hand over ownership' })).toBeNull();
  // The picker is private while locked. A previous role address still stays locked.
  const before = respond.mock.calls.length;
  await click(button('Back'));
  expect(at()).toBe('/admin/access/role/helper');
  expect(screen.queryByRole('combobox', { name: 'Looking at' })).toBeNull();
  expect(document.querySelector('.access__lock')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  expect(respond.mock.calls).toHaveLength(before);
});

const tick = async name => { await click(screen.getByRole('checkbox', { name })); };
// Every page that sends a change, and how one is sent there. A page that writes and is missing here is found by the spec after this one.
const WRITERS = [
  ['a person', '/person/adult-three', async () => { await click(button('Edit')); }, async () => { await click(button('Remove role helper')); }],
  ['a person’s place', '/person/adult-three', async () => { await click(button('Edit')); }, async () => { await click(button('Make an administrator')); }],
  ['a role', '/role/helper', async () => { await click(button('Edit')); await typeName('Gardener'); }, async () => { await click(button('Review')); }],
  ['a role with content limits', '/role/reader', async () => { await click(button('Edit')); await typeName('Gardener'); }, async () => { await click(button('Review')); }],
  ['a new role', '/roles/new', async () => { await typeName('Gardener'); }, async () => { await click(button('Review')); }],
  ['a group', '/group/policy.weekend-helpers', async () => { await click(button('Edit')); await tick(/adult-two/); }, async () => { await click(button('Review')); }],
  ['a new group', '/groups/new', async () => { await typeName('Garden crew'); await tick('adult-three'); }, async () => { await click(button('Review')); }],
  ['a screen', '/screen/screen-a', async () => { await click(button('Edit')); await tick('Fitness'); await click(button('Review')); }, async () => { await click(button('Publish')); }],
  ['the history', '/history?rev=receipt-3', async () => {}, async () => { await click(button('Restore')); }],
  ['the mode', '', async () => { await click(button('Off')); }, async () => { await click(within(screen.getByRole('dialog')).getByRole('button', { name: /Off/ })); }],
];
// What may still be used while Access is locked: it changes only what is shown. Anything else that is open fails the spec.
const LOOKING = /^(Retry|Close|Cancel|Expand all|Collapse all|24 hours|3 days|7 days|Everything|People|Roles|Screens|Groups|Filter .*|Search .*|Show .*|Next.*|Previous.*)$/i;
const nameOfControl = node => node.getAttribute('aria-label') || node.labels?.[0]?.textContent || node.textContent || node.outerHTML.slice(0, 200);
const openControls = () => [...document.querySelectorAll('.access-shell__page :is(button, input, select, textarea), .access-bar__mode, [role="dialog"] button')]
  .filter(node => !node.disabled && node.type !== 'hidden' && !node.matches('[aria-expanded]:not([aria-haspopup])')).map(nameOfControl).filter(name => !LOOKING.test(name.trim()));

it.each(WRITERS)('leaves nothing that changes anything open on %s once this sign-in has ended', async (_what, url, prepare, sends) => {
  seedGroups();
  await open('/admin/access' + url);
  await settle();
  await prepare();
  const real = respond.getMockImplementation();
  respond.mockImplementation(async (path, init) => (path.endsWith('/screens') ? real(path, init) : new Response('{}', { status: 401 })));
  await sends();
  await settle();
  expect(document.querySelector('.access__lock').textContent).toMatch(/This sign-in has ended/);
  const close = screen.queryByRole('button', { name: 'Close' });
  if (close) await click(close);
  // A dialog that closed is gone after its transition.
  await settle(1000);
  expect(openControls()).toEqual([]);
  // And nothing is sent, whatever is pressed.
  const sent = respond.mock.calls.length;
  for (const node of document.querySelectorAll('.access-shell__page button')) if (!LOOKING.test(nameOfControl(node).trim())) await click(node);
  expect(respond.mock.calls.slice(sent).filter(([, init]) => init?.method === 'POST')).toEqual([]);
});

it('offers no Edit and nothing new on any list once this sign-in has ended', async () => {
  seedGroups();
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  refuse(401);
  await click(button('Remove role helper'));
  for (const [name, path] of [['Actions', '/admin/access/actions'], ['Screens', '/admin/access/screens'], ['People', '/admin/access/people']]) {
    await click(bar(name));
    expect(at()).toBe(path);
    expect([...document.querySelectorAll('.access-shell a')].filter(link => /[?&](edit|give)=|\/new$/.test(link.getAttribute('href'))).map(link => link.getAttribute('href'))).toEqual([]);
  }
});

// Every page of Access. What each of them reads is found by opening it, so a read added to one of them is in the spec below by itself.
const PAGES = ['', '/people', '/screens', '/services', '/actions', '/roles', '/roles/new', '/groups/new', '/permissions', '/apis', '/views', '/warnings', '/history', '/system',
  '/person/adult-three', '/screen/screen-a', '/service/relay-one', '/role/helper', '/role/reader', '/group/policy.weekend-helpers', '/permission/school.items.write', '/operation/media.queue.post',
  '/permissions?at=school', '/apis?at=school', '?q=adult'].map(url => '/admin/access' + url);
const endpoint = path => path.replace(/\?.*/, '').replace(/^(.*\/(?:person|screen|service|roles|permissions|operations))\/.+$/, '$1/:id');
const seenReads = new Set();
it.each(PAGES)('is locked by a 401 on any one read of %s', async url => {
  seedGroups();
  await open(url);
  await settle(1000);
  const disclose = async () => {
    if (!url.includes('/permission/') && !url.includes('/operation/')) return;
    const detail = screen.queryByRole('button', { name: /Who has it/ });
    if (detail) await click(detail);
  };
  await disclose();
  const reads = [...new Set(api.mock.calls.map(([path]) => path))];
  if (url.includes('/permission/') || url.includes('/operation/')) {
    const kind = url.includes('/permission/') ? 'permissions' : 'operations';
    expect(reads).toContain(POLICY + '/' + kind + '/' + url.split('/').at(-1));
  }
  expect(reads).toContain(MODEL);
  for (const path of reads) {
    if (seenReads.has(endpoint(path))) continue;
    cleanup();
    forced = { [path]: () => { throw refusal(401); } };
    await open(url);
    await settle(1000);
    await disclose();
    const lock = () => document.querySelector('.access__lock')?.textContent ?? null;
    const requests = () => api.mock.calls.length + respond.mock.calls.length;
    /** What `act` had asked: this one read, and nothing more once it is over. */
    const during = async act => {
      const own = asked(path);
      await act();
      await settle(1000);
      const [times, all] = [asked(path) - own, requests()];
      await settle(LONG);
      expect([path, requests()]).toEqual([path, all]);
      return times;
    };
    const locked = expect.stringMatching(/sign-in has ended|Sign in as/i);
    expect(await during(async () => {})).toBe(0);
    expect([path, lock()]).toEqual([path, locked]);
    // Retry, and the read is refused again: asked once, shut again, and that is all.
    expect([path, await during(() => click(button('Retry')))]).toEqual([path, 1]);
    expect([path, lock()]).toEqual([path, locked]);
    forced = {};
    expect([path, await during(() => click(button('Retry')))]).toEqual([path, 1]);
    expect([path, lock()]).toEqual([path, null]);
    // For good refused with a 403, while the policy may be read and changed: opened by itself, and not asked again.
    cleanup();
    forced = { [path]: () => { throw refusal(403); } };
    const before = asked(path);
    await open(url);
    await disclose();
    const more = await during(async () => {});
    expect([path, asked(path) - before, more]).toEqual([path, 1, 0]);
    if (path !== POLICY) expect([path, lock()]).toEqual([path, null]);
    seenReads.add(endpoint(path));
  }
  forced = {};
}, 60_000);

it('reads the policy beside the list of roles again only once after Retry', async () => {
  forced[POLICY] = () => { throw refusal(401); };
  await open('/admin/access/roles');
  const before = asked(POLICY);
  delete forced[POLICY];
  await click(button('Retry'));
  await settle(LONG);
  expect(asked(POLICY) - before).toBe(1);
});

it('shows the system page again after Retry, though its own read is not one that follows a save', async () => {
  const path = `${POLICY}/system`;
  forced[path] = () => { throw refusal(401); };
  await open('/admin/access/system');
  expect(screen.getByRole('alert').textContent).toMatch(/Sign in/);
  delete forced[path];
  await click(button('Retry'));
  expect(asked(path)).toBe(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('fills the picker of a role being made after Retry, and keeps what was typed', async () => {
  const path = `${POLICY}/catalog`;
  forced[path] = () => { throw refusal(401); };
  await open('/admin/access/roles/new');
  expect(document.querySelector('.access-tree__tick')).toBeNull();
  // Locked from the start here; what is typed before a refusal is the search's spec below.
  delete forced[path];
  await click(button('Retry'));
  expect(asked(path)).toBe(2);
  expect(document.querySelector('.access-tree__tick')).toBeTruthy();
  await typeName('Garden crew');
  isOpen();
});

it('asks for the pairing list again, once, after Retry', async () => {
  const lists = () => respond.mock.calls.filter(([path]) => path.endsWith('/screens')).length;
  const real = respond.getMockImplementation();
  let status = 401;
  respond.mockImplementation((path, init) => (path.endsWith('/screens') && status ? Promise.resolve(new Response('{}', { status })) : real(path, init)));
  await open('/admin/access/screen/screen-a');
  expect([lists(), document.querySelector('.access__lock').textContent]).toEqual([1, expect.stringMatching(/sign-in has ended/)]);
  await click(button('Retry'));
  await settle(LONG);
  expect([lists(), document.querySelector('.access__lock').textContent]).toEqual([2, expect.stringMatching(/sign-in has ended/)]);
  status = 0;
  await click(button('Retry'));
  await settle(LONG);
  expect(lists()).toBe(3);
  expect(button('Edit').disabled).toBe(false);
  cleanup();
  // Refused for good with a 403: asked once.
  status = 403;
  await open('/admin/access/screen/screen-a');
  await settle(LONG);
  expect(lists()).toBe(4);
});

it('reads nothing of Access past the one function that tells the lock', () => {
  const here = new URL('.', import.meta.url);
  const files = readdirSync(here).filter(name => /\.jsx?$/.test(name) && !/test|fixture|Fixtures/i.test(name));
  expect(files.filter(name => /useApiResource|useCachedResource/.test(readFileSync(new URL(name, here), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')))).toEqual(['AccessLayout.jsx', 'useAccessModel.js']);
  // The frame reads the names of the household beside the summary, and tells the lock of both.
  expect(readFileSync(new URL('AccessLayout.jsx', here), 'utf8').match(/useApiResource\(/g)).toHaveLength(1);
  // The searches, trees, history, warnings and single entries were all met above.
  for (const name of ['model', 'search', 'history', 'refusals', 'membership', 'mode', 'system', 'catalog', 'permission-tree', 'operation-tree', 'principals/person/:id', 'principals/screen/:id', 'principals/service/:id', 'roles/:id', 'permissions/:id', 'operations/:id'])
    expect([...seenReads]).toContain(`${POLICY}/${name}`);
  expect([...seenReads]).toContain(POLICY);
  expect([...seenReads]).toContain('/api/v1/admin/household');
});

it.each([401, 403])('protects a group being made when Search access answers %i', async status => {
  await open('/admin/access/groups/new');
  await typeName('Garden crew');
  expect(button('Review').disabled).toBe(false);
  const real = api.getMockImplementation();
  api.mockImplementation(async path => { if (path.startsWith(`${POLICY}/search`)) throw refusal(status); return real(path); });
  const before = respond.mock.calls.length;
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search access' }), { target: { value: 'adult' } });
  await settle(1000);
  expect(api.mock.calls.filter(([path]) => path.startsWith(`${POLICY}/search`))).toHaveLength(1);
  if (status === 401) {
    isLocked();
    expect(button('Review').disabled).toBe(true);
  } else {
    expect(respond.mock.calls.slice(before).map(([path]) => path)).toEqual([POLICY]);
    isOpen();
  }
});

it.each([401, 403])('protects a role being made when an action detail answers %i', async status => {
  await open('/admin/access/roles/new?permission=school.items.write');
  await typeName('Garden crew');
  expect(button('Review').disabled).toBe(false);
  forced[POLICY + '/permissions/school.items.write'] = () => { throw refusal(status); };
  const before = respond.mock.calls.length;
  await click(button(/Who has it/));
  await settle(1000);
  if (status === 401) {
    isLocked();
    expect(button('Review').disabled).toBe(true);
  } else {
    expect(respond.mock.calls.slice(before).map(([path]) => path)).toEqual([POLICY]);
    isOpen();
  }
});

it('keeps a successful disclosure available after a rejected preview and successful policy check', async () => {
  const detail = POLICY + '/permissions/school.items.write';
  await open('/admin/access/role/helper?edit=1&permission=school.items.write');
  await click(button(/Who has it/));
  expect(asked(detail)).toBe(1);
  expect(screen.getByRole('region', { name: 'Who can use it' })).toBeTruthy();
  await typeName('Reading helper');
  let allow;
  refuse(403, () => new Promise(resolve => {
    allow = () => resolve(Response.json(policyNow()));
  }));
  const before = respond.mock.calls.length;
  await click(button('Review'));
  expect(screen.queryByRole('region', { name: 'Who can use it' })).toBeNull();
  expect(asked(detail)).toBe(1);
  await act(async () => { allow(); });
  await settle(1000);
  expect(respond.mock.calls.slice(before).map(([path]) => path)).toEqual([POLICY + '/preview', POLICY]);
  expect(document.querySelector('.access__lock')).toBeNull();
  expect(nameField().value).toBe('Reading helper');
  expect(button(/Who has it/).getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Who can use it' })).toBeTruthy();
  expect(asked(detail)).toBe(2);
  await click(button('Close'));
  expect(button('Review').disabled).toBe(false);
  await settle(LONG);
  expect(asked(detail)).toBe(2);
});

it.each(['roles', 'new'])('uses the newer policy after a 403 on an action while looking at %s', async who => {
  const url = '/admin/access/actions?who=' + who + '&permission=school.items.write';
  await open(who === 'roles' ? url + '&at=learning' : url);
  if (who === 'roles') {
    expect(screen.queryByRole('button', { name: /Who has it/ })).toBeNull();
    expect(within(screen.getByRole('table')).getByRole('link', { name: 'Tutor' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Looking at' }), { target: { value: 'everyone' } });
    await settle();
  }
  if (who === 'new') await typeName('Garden crew');
  expect(screen.getByRole('combobox', { name: 'Looking at' }).textContent).toContain('Tutor');
  const grant = POLICY + '/permissions/school.items.write';
  forced[grant] = () => { throw refusal(403); };
  const definition = policyNow().roles.find(role => role.id === 'tutor').definition;
  publishFixture({ kind: 'saveRole', role: { ...definition, name: 'Reading tutor' } });
  const before = respond.mock.calls.length;
  await click(button(/Who has it/));
  await settle(1000);
  const picker = screen.getByRole('combobox', { name: 'Looking at' });
  expect(picker.textContent).toContain('Reading tutor');
  expect(picker.textContent).not.toContain('Tutor');
  expect(screen.queryByRole('link', { name: 'Tutor' })).toBeNull();
  if (who === 'new') isOpen();
  else {
    fireEvent.change(picker, { target: { value: 'roles' } });
    await settle(1000);
    expect(within(screen.getByRole('table')).getByRole('link', { name: 'Reading tutor' })).toBeTruthy();
  }
  expect(respond.mock.calls.slice(before).map(([path]) => path)).toEqual([POLICY]);
  expect(asked(MODEL)).toBe(2);
  expect(asked(grant)).toBe(1);
  const count = api.mock.calls.length;
  await settle(LONG);
  expect(api.mock.calls).toHaveLength(count);
});

it('sends every change of Access through the one function that goes by the lock', () => {
  const here = new URL('.', import.meta.url);
  const files = readdirSync(here).filter(name => /\.jsx?$/.test(name) && !/test|fixture|Fixtures/i.test(name));
  const raw = files.filter(name => /daysideApiResponse|DaysideAPI|\bfetch\(|sendAccess/.test(readFileSync(new URL(name, here), 'utf8')));
  // ScreenAreas reads its pairing records with a POST, useNewGroup reads the policy; accessShell hands the function on.
  expect(raw.sort()).toEqual(['ScreenAreas.jsx', 'accessLock.js', 'accessShell.js', 'useNewGroup.js']);
  expect(readFileSync(new URL('ScreenAreas.jsx', here), 'utf8').match(/daysideApiResponse\(/g)).toHaveLength(1);
  expect(readFileSync(new URL('useNewGroup.js', here), 'utf8')).not.toMatch(/method:/);
  const writers = files.filter(name => /\bwrite\(/.test(readFileSync(new URL(name, here), 'utf8')));
  expect(writers.sort()).toEqual(['ModeControl.jsx', 'ScreenAreas.jsx', 'accessLock.js', 'useMembership.js', 'usePolicyEditing.js'].sort());
});

it('does not lock Access for a 403 about one change of place, and says that refusal', async () => {
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  refuse(403, 200);
  await click(button('Make an administrator'));
  expect(screen.getByRole('alert').textContent).toMatch(/Nothing was changed/);
  await click(button('Close'));
  expect(document.querySelector('.access-shell__page > .access .access__lock')).toBeNull();
  expect(button('Make an administrator')).toBeTruthy();
  expect(button('Remove role helper').disabled).toBe(false);
});

it.each([['the policy', POLICY], ['the places', `${POLICY}/membership`]])('closes roles and place together when the read of %s is answered 401', async (_what, path) => {
  forced[path] = () => { throw refusal(401); };
  await open('/admin/access/person/adult-three');
  for (const name of ['Edit', 'Make an administrator', 'Hand over ownership']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(document.querySelectorAll('.access__lock')).toHaveLength(1);
  delete forced[path];
  await click(button('Retry'));
  await click(button('Edit'));
  expect(button('Remove role helper').disabled).toBe(false);
  expect(button('Hand over ownership')).toBeTruthy();
});

it('keeps the 401 of an earlier read of the places, though the check of an earlier 403 says the policy may be changed', async () => {
  let places, checked;
  forced[`${POLICY}/membership`] = () => new Promise((resolve, reject) => { places = reject; });
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  refuse(403, () => new Promise(resolve => { checked = () => resolve(new Response(JSON.stringify(policyNow()), { status: 200 })); }));
  await click(button('Remove role helper'));
  await act(async () => { places(refusal(401)); });
  await settle();
  await act(async () => { checked(); });
  await settle();
  expect(document.querySelector('.access__lock').textContent).toMatch(/This sign-in has ended/);
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Remove role helper' })?.disabled ?? true).toBe(true);
});

// What happens, in order, and what stands at the end. `good`/`bad`N answers the Nth read of the policy, counted from 1.
it.each([
  ['403 good1', null],
  ['403 401 good1', 'signedOut'],
  ['403 401 bad1', 'signedOut'],
  ['403 lost good1', 'refused'],
  ['403 handover good1', 'handover'],
  ['403 handover bad1', 'handover'],
  ['403 403 good1', 'checking'],
  ['403 403 good2 bad1', null],
  ['403 403 bad2 good1', 'unavailable'],
  ['403 good1 401', 'signedOut'],
  ['401 403', 'signedOut'],
  ['401 lost', 'signedOut'],
  ['401 retry good1', null],
  ['401 retry 401 good1', 'signedOut'],
  ['401 retry 403 good1', 'signedOut'],
  ['401 retry 403 retry good1', 'signedOut'],
  ['401 retry 403 retry good2 bad1', null],
  ['401 retry moved good1', null],
  ['401 handover', 'handover'],
  ['handover 401', 'handover'],
  ['handover 403', 'handover'],
  ['handover retry 401 good1', 'handover'],
  ['handover retry bad1', 'handover'],
  ['handover retry good1', null],
])('after %s the lock is %s', async (events, expected) => {
  const answers = [];
  respond.mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
  const { result } = renderHook(() => useAccessLock({ here: '/here', opened() {} }));
  const happens = {
    401: () => void result.current.refused(401), 403: () => void result.current.refused(403), lost: () => void result.current.refused(403, 'again'),
    handover: () => result.current.leave(true), retry: () => void result.current.retry(), moved: () => result.current.moved(),
  };
  for (const event of events.split(' ')) {
    const [, how, nth] = /^(good|bad)(\d)$/.exec(event) ?? [];
    await act(async () => {
      if (how) answers[nth - 1](how === 'good' ? new Response(JSON.stringify(policyNow()), { status: 200 }) : new Response('{}', { status: 503 }));
      else happens[event]();
    });
    await settle();
  }
  const { lock } = result.current;
  expect(lock?.handover ? 'handover' : lock?.reason ?? null).toBe(expected);
});

it.each([
  ['a new role', '/roles/new', async () => { await typeName('Garden crew'); }, () => click(button('Review'))],
  ['a new group', '/groups/new', async () => { await typeName('Garden crew'); }, () => click(button('Review'))],
  ['a place', '/person/adult-three', async () => { await click(button('Edit')); }, () => click(button('Make an administrator'))],
  ['a screen', '/screen/screen-a', async () => { await click(button('Edit')); await tick('Fitness'); await click(button('Review')); }, () => click(button('Publish'))],
])('takes away that the sign-in had ended once Retry has opened Access, for %s', async (_what, url, prepare, sends) => {
  await open('/admin/access' + url);
  await prepare();
  const real = respond.getMockImplementation();
  let status = 401;
  respond.mockImplementation(async (path, init) => (init?.method !== 'POST' || path.endsWith('/screens') || !status ? real(path, init) : new Response('{}', { status })));
  await sends();
  expect(button('Close')).toBeTruthy();
  status = 0;
  await click(button('Retry'));
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  // At once, without a Close first.
  await (screen.queryByRole('button', { name: 'Review' }) ? click(button('Review')) : sends());
  expect(button('Publish')).toBeTruthy();
});

it.each([['a refusal of one change', 403], ['a save that failed', 503]])('keeps %s until it is closed, also when Retry opens Access after another refusal', async (_what, status) => {
  await open('/admin/access/roles/new?permission=school.items.write');
  await typeName('Garden crew');
  refuse(status, 200);
  await click(button('Review'));
  const said = screen.getByRole('alert').textContent;
  api.mockImplementationOnce(async () => { throw refusal(401); });
  await click(button(/Who has it/));
  await settle(1000);
  isLocked();
  await click(button('Retry'));
  expect([...document.querySelectorAll('.access-dock')].map(dock => dock.textContent).join()).toContain(said);
  await click(button('Close'));
  isOpen();
});

it('leaves Off its own words, and locks nothing for it', async () => {
  await open('/admin/access/person/adult-three');
  await click(button('Edit'));
  refuse(403, () => new Response(JSON.stringify({ ...policyNow(), mode: 'off', canChange: false }), { status: 200 }));
  await click(button('Remove role helper'));
  expect(screen.queryByText(/Retry asks again/)).toBeNull();
  await click(button('Close'));
  // The check's answer is what is now so, at the same revision: roles are closed for Off, the place is not the policy's.
  expect(screen.getByText(/The station is in Off/)).toBeTruthy();
  expect(button('Remove role helper').disabled).toBe(true);
  const sent = respond.mock.calls.length;
  await click(button('Remove role helper'));
  expect(respond.mock.calls).toHaveLength(sent);
  expect(button('Make an administrator').disabled).toBe(false);
});

async function wideCatalog(check) {
  const original = window.matchMedia;
  window.matchMedia = () => ({ matches: true, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.sessionStorage.clear();
  try {
    await check();
  } finally {
    window.matchMedia = original;
    window.sessionStorage.clear();
  }
}

it.each([
  ['APIs', 'apis', 'media.queue', 'media.queue.get', 'media.queue.post'],
  ['Pages', 'views', 'browser media', 'browser.media', 'browser.media.detail'],
])('keeps the %s outline, query and focus while each selection is read once', (title, list, query, first, second) => wideCatalog(async () => {
  render(<div className="ds-chrome__main">{withBack('/admin/access/' + list + '?q=' + query)}</div>);
  await settle();
  const before = () => api.mock.calls.filter(([path]) => path.startsWith(POLICY + '/operation-tree?')).map(([path]) => path);
  const initial = before();
  const outline = document.querySelector('.access-map');
  const anchor = id => outline.querySelector(`[data-focus="${id}"]`);
  const scroll = outline.closest('.ds-chrome__main');
  for (const id of [first, second]) {
    const path = POLICY + '/operations/' + id;
    const release = holdRead(path);
    const link = anchor(id);
    link.focus();
    scroll.scrollTop = 187;
    fireEvent.scroll(scroll);
    await click(link);
    expect(asked(path)).toBe(0);
    expect(screen.getByRole('button', { name: title }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.access-map__entry').textContent).toContain(id);
    await click(button(/Who has it/));
    expect(asked(path)).toBe(1);
    expect(document.querySelector('.access-map')).toBe(outline);
    expect(screen.queryByRole('region', { name: 'Who can use it' })).toBeNull();
    await release();
    expect(document.querySelector('.access-map__entry').textContent).toContain(id);
    await click(button('Back'));
    expect(document.querySelector('.access-map')).toBe(outline);
    expect(document.activeElement).toBe(anchor(id));
    expect(screen.getByRole('searchbox', { name: /Find an action/ }).value).toBe(query);
    expect(scroll.scrollTop).toBe(187);
    expect(before()).toEqual(initial);
    expect(asked(path)).toBe(1);
  }
}));


it.each([['people', POLICY], ['roles', POLICY], ['services', POLICY + '/system']])(
  'starts both reads for %s together and waits for the summary before showing any rows', async (list, other) => {
    let release;
    forced[MODEL] = () => new Promise(resolve => { release = () => resolve(structuredClone(currentModel())); });
    await open('/admin/access/' + list);
    expect(asked(MODEL)).toBe(1);
    expect(asked(other)).toBe(1);
    expect(document.querySelector('.access-index tbody')).toBeNull();
    await act(async () => { release(); });
    await settle(1000);
    expect(document.querySelector('.access-index tbody')).toBeTruthy();
    expect(asked(MODEL)).toBe(1);
    expect(asked(other)).toBe(1);
  },
);

it('keeps the latest API selected if an earlier answer arrives last, and rereads a failed selection on Retry', () => wideCatalog(async () => {
  const first = POLICY + '/operations/media.queue.get';
  const second = POLICY + '/operations/media.queue.post';
  const release = holdRead(first);
  forced[second] = () => { throw refusal(503); };
  await open('/admin/access/apis?q=media.queue');
  const outline = document.querySelector('.access-map');
  const choose = async id => {
    await click(outline.querySelector(`[data-focus="${id}"]`));
    await click(button(/Who has it/));
  };
  const back = () => click(screen.getByRole('link', { name: /Back/ }));
  await choose('media.queue.get');
  expect(asked(first)).toBe(1);
  await back();
  await choose('media.queue.post');
  await settle(LONG);
  expect(document.querySelector('.access-map')).toBe(outline);
  const read = asked(second);
  expect(read).toBeGreaterThan(0);
  delete forced[second];
  await click(button('Retry'));
  expect(outline.querySelector('.access-map__entry').textContent).toContain('media.queue.post');
  expect(asked(second)).toBe(read + 1);
  await release();
  await settle(LONG);
  expect(document.querySelector('.access-map')).toBe(outline);
  expect(outline.querySelector('.access-map__entry').textContent).toContain('media.queue.post');
  expect(outline.querySelector('.access-map__entry').textContent).not.toContain('media.queue.get');
  expect(asked(second)).toBe(read + 1);
  delete forced[first];
  await back();
  await choose('media.queue.get');
  expect(asked(first)).toBe(2);
  expect(outline.querySelector('.access-map__entry').textContent).toContain('media.queue.get');
}));

it('identifies a deep-linked page in the shared outline and reads its detail once when opened', () => wideCatalog(async () => {
  const path = POLICY + '/operations/browser.media.detail';
  const release = holdRead(path);
  const requests = () => api.mock.calls.map(([p]) => p).filter(p => p.startsWith(POLICY + '/operation-tree?'));
  await open('/admin/access/operation/browser.media.detail');
  expect(asked(path)).toBe(0);
  const initial = requests();
  expect(initial.filter(p => p.includes('channel=spa'))).toHaveLength(1);
  expect(document.querySelector('.access-map__entry').textContent).toContain('browser.media.detail');
  await click(button(/Who has it/));
  expect(asked(path)).toBe(1);
  await release();
  expect(asked(path)).toBe(1);
  expect(requests()).toEqual(initial);
  await click(screen.getByRole('link', { name: /Back/ }));
  expect(button('Pages').getAttribute('aria-pressed')).toBe('true');
}));

it.each([
  ['permissions', 'Money', '/permission-tree'],
  ['apis', 'Media', '/operation-tree?channel=http'],
  ['views', 'Media', '/operation-tree?channel=spa&rows=1'],
])('shares one outline between the %s map and its groups', (list, group, path) => wideCatalog(async () => {
  await open('/admin/access/' + list);
  const tree = screen.getByRole('navigation', { name: 'Groups' });
  expect(asked(POLICY + path)).toBe(1);
  await click(within(tree).getByRole('button', { name: new RegExp('^' + group) }));
  expect(at()).toContain('group=');
  expect(asked(POLICY + path)).toBe(1);
  expect(screen.getByRole('navigation', { name: 'Groups' })).toBe(tree);
  for (const role of ['owner', 'admin', 'member']) expect(asked(POLICY + '/roles/' + role)).toBe(0);
}));

it.each([
  ['permissions?q=media', '/permission-tree'],
  ['apis', '/operation-tree?channel=http'],
  ['views?at=media', '/operation-tree?channel=spa&rows=1'],
])('offers one Retry for a single shared outline failure on %s', (page, path) => wideCatalog(async () => {
  const url = POLICY + path;
  forced[url] = () => { throw refusal(503); };
  await open('/admin/access/' + page);
  expect(asked(url)).toBe(1);
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  delete forced[url];
  await click(screen.getByRole('button', { name: 'Retry' }));
  expect(asked(url)).toBe(2);
  expect(screen.queryByRole('alert')).toBeNull();
}));

it.each([
  ['apis?q=media', '/operation-tree?channel=http'],
  ['permission/finance.reports.read', '/permission-tree'],
])('keeps Retry in the map on %s when the page has a different answer', (page, path) => wideCatalog(async () => {
  forced[POLICY + path] = () => { throw refusal(503); };
  await open('/admin/access/' + page);
  expect(within(document.querySelector('.access-map')).getByRole('button', { name: 'Retry' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Who can use it' })).toBeNull();
}));

it.each(['summary', 'policy'])('waits without a false group error with the %s arriving first', async first => {
  seedGroups();
  let finish;
  const second = first === 'summary' ? POLICY : MODEL;
  forced[second] = () => new Promise(resolve => { finish = () => resolve(structuredClone(second === MODEL ? currentModel() : policyNow())); });
  await open('/admin/access/people');
  const region = () => screen.queryByRole('region', { name: 'Groups' });
  const waiting = () => region()?.querySelector('[role="status"]');
  await settle(120);
  expect(waiting()).toBeFalsy();
  expect(screen.queryByText(/the groups could not be read/i)).toBeNull();
  await settle(120);
  if (first === 'summary') {
    expect(region().getAttribute('aria-busy')).toBe('true');
    expect(waiting()).toBeTruthy();
  }
  expect(screen.queryByRole('link', { name: 'Weekend helpers' })).toBeNull();
  await act(async () => { finish(); });
  await settle();
  expect(within(region()).getByRole('link', { name: 'Weekend helpers' })).toBeTruthy();
  expect(asked(POLICY)).toBe(1);
  expect(asked(MODEL)).toBe(1);
});

it('gives the groups a retry for an actual failed read', async () => {
  seedGroups();
  forced[POLICY] = () => { throw refusal(503); };
  await open('/admin/access/people');
  await settle(LONG);
  const part = () => within(screen.getByRole('region', { name: 'Groups' }));
  expect(part().getByRole('alert').textContent).toMatch(/the groups could not be read/i);
  expect(part().queryByRole('link', { name: 'New group' })).toBeNull();
  delete forced[POLICY];
  await click(part().getByRole('button', { name: 'Retry' }));
  expect(part().getByRole('link', { name: 'Weekend helpers' })).toBeTruthy();
});

it.each(['summary', 'policy'])('corrects an older %s once before offering Retry, which rereads both', async older => {
  seedGroups();
  const old = older === 'summary' ? MODEL : POLICY;
  const snapshot = old === MODEL ? currentModel() : policyNow();
  const stale = old === MODEL ? { ...snapshot, policyRevision: snapshot.policyRevision - 1 } : { ...snapshot, revision: snapshot.revision - 1 };
  let finish;
  forced[old] = () => asked(old) === 1 ? structuredClone(stale) : new Promise(resolve => { finish = () => resolve(structuredClone(stale)); });
  await open('/admin/access/people');
  const groups = () => within(screen.getByRole('region', { name: 'Groups' }));
  await settle(300);
  expect(asked(old)).toBe(2);
  expect(groups().queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(screen.queryByText(/the groups could not be read/i)).toBeNull();
  expect(groups().queryByRole('link', { name: 'Weekend helpers' })).toBeNull();
  await act(async () => { finish(); });
  await settle(LONG);
  expect(asked(old)).toBe(2);
  expect(groups().getByRole('status').textContent).toMatch(/changed while/i);
  expect(groups().queryByRole('link', { name: 'New group' })).toBeNull();
  delete forced[old];
  const counts = [asked(MODEL), asked(POLICY)];
  await click(groups().getByRole('button', { name: 'Retry' }));
  await settle(LONG);
  expect([asked(MODEL), asked(POLICY)]).toEqual(counts.map(value => value + 1));
  expect(groups().getByRole('link', { name: 'Weekend helpers' })).toBeTruthy();
});

it.each(['page', 'side list'])('keeps focus and position in the %s after a group save and never announces failure while waiting', where => wideCatalog(async () => {
  seedGroups();
  const page = where === 'page';
  const jumps = [];
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function () {
    if (this.classList.contains('access-groups')) jumps.push(this);
  });
  try {
    await open('/admin/access/groups/new');
    await typeName('Garden crew');
    await tick('adult-three');
    await click(button('Review'));
    const release = slowly();
    await click(button('Publish'));
    const people = screen.getByRole('navigation', { name: 'People' });
    if (page) await click(within(people).getByRole('link', { name: 'Groups', exact: true }));
    else await click(people.querySelector('a[href="/admin/access/person/adult-three"]'));
    const list = screen.getByRole(page ? 'region' : 'group', { name: 'Groups' });
    const title = within(list).getByRole(page ? 'heading' : 'link', { name: /^Groups/ });
    const area = page ? document.scrollingElement ?? document.documentElement : list.closest('nav');
    const entry = within(list).getByRole('link', { name: /^Weekend helpers\b/ });
    entry.focus();
    area.scrollTop = 193;
    expect(document.activeElement).toBe(entry);
    const before = jumps.length;
    expect(before).toBe(page ? 1 : 0);
    let finish;
    const held = new Promise(resolve => { finish = resolve; });
    forced[POLICY] = async () => { await held; return structuredClone(policyNow()); };
    await release(0);
    await settle(160);
    expect(list.isConnected).toBe(true);
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(list.textContent).not.toMatch(/could not be read|changed while|Reading groups/i);
    expect(within(list).queryByRole('link', { name: /^Weekend helpers\b/ })).toBeNull();
    expect(document.activeElement).toBe(title);
    await settle(80);
    expect(within(list).getByRole('status').textContent).toContain('Reading groups');
    await act(async () => { finish(); });
    await settle(250);
    expect(within(list).getByRole('link', { name: /^Garden crew\b/ })).toBeTruthy();
    expect(document.activeElement).toBe(title);
    expect(jumps).toHaveLength(before);
    expect(area.scrollTop).toBe(193);
  } finally { scroll.mockRestore(); }
}));

function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back</button>;
}

const withBack = path => <MemoryRouter initialEntries={[path]}><Back />{inAccess(path).props.children}</MemoryRouter>;
const holdRead = path => {
  let finish;
  forced[path] = () => new Promise(resolve => { finish = () => resolve(structuredClone(path === MODEL ? currentModel() : answer(path).body)); });
  return async () => { await act(async () => { finish(); }); await settle(); };
};

it('on return waits for the new callers after saving a change elsewhere', () => wideCatalog(async () => {
  const path = POLICY + '/operations/school.reports.post';
  render(withBack('/admin/access/operation/school.reports.post'));
  await settle();
  const callers = () => screen.queryByRole('region', { name: 'Who can use it' });
  await click(button(/Who has it/));
  await click(callers().querySelector('a[href="/admin/access/person/adult-three"]'));
  await click(button('Edit'));
  await click(button('Remove role helper'));
  await click(button('Publish'));
  const release = holdRead(path);
  await click(button('Back'));
  if (!callers() && !document.querySelector('.access-map__records [aria-expanded="true"]')) await click(button(/Who has it/));
  expect(asked(path)).toBe(2);
  expect(callers()).toBeNull();
  await release();
  expect(callers().querySelector('a[href="/admin/access/person/adult-three"]')).toBeNull();
  expect(asked(path)).toBe(2);
}));

it.each(['permission-tree', 'model'])('on return waits for the new %s before showing permission counts', read => wideCatalog(async () => {
  render(withBack('/admin/access/permissions'));
  await settle();
  const tree = () => document.querySelector('.access-map__body');
  expect(tree()).toBeTruthy();
  await click(screen.getByRole('link', { name: 'People' }));
  const path = POLICY + '/' + read;
  const release = holdRead(path);
  if (read === 'model') await settle(LONG);
  await click(button('Back'));
  expect(asked(path)).toBe(2);
  expect(tree()).toBeNull();
  expect(document.querySelector('.access-map__lead')).toBeNull();
  await release();
  expect(tree()).toBeTruthy();
  expect(asked(path)).toBe(2);
}));

it.each(['service', 'grants', 'manual', 'navigation'])('on return to a phone tree restores scroll with delayed %s', async delay => {
  const original = window.matchMedia;
  window.matchMedia = () => ({ matches: false, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.sessionStorage.clear();
  try {
    const permissions = delay === 'grants';
    const path = '/admin/access/' + (permissions ? 'permissions' : 'apis');
    const target = permissions ? 'permission-tree' : 'operation-tree?channel=http&rows=1&group=media';
    const { container } = render(<div className="ds-chrome__main" style={{ overflowY: 'auto' }}>{withBack(path)}</div>);
    const area = container.firstChild;
    const leaf = () => area.querySelector(permissions ? '[data-focus="media.queue.read"]' : '[data-focus="media.queue.post"]');
    Object.defineProperties(area, {
      clientHeight: { value: 400 },
      scrollHeight: { get: () => leaf() ? 2000 : 520 },
    });
    area.scrollTo = ({ top }) => { area.scrollTop = Math.min(top, area.scrollHeight - area.clientHeight); };
    await settle();
    await click(button(/^Media/));
    expect(leaf()).toBeTruthy();
    area.scrollTop = 1350;
    fireEvent.scroll(area);
    await click(leaf());
    area.scrollTop = 0;
    await click(screen.getByRole('link', { name: 'People' }));
    const release = holdRead(POLICY + '/' + target);
    await click(button('Back'));
    await click(button('Back'));
    expect(leaf()).toBeNull();
    if (delay === 'navigation') {
      await click(screen.getByRole('link', { name: 'People' }));
      await release();
      expect(area.scrollTop).toBe(0);
      expect(leaf()).toBeNull();
      return;
    }
    if (delay === 'manual') {
      area.scrollTop = 55;
      fireEvent.scroll(area);
    }
    await release();
    expect(leaf()).toBeTruthy();
    expect(area.scrollTop).toBe(delay === 'manual' ? 55 : 1350);
  } finally {
    window.matchMedia = original;
    window.sessionStorage.clear();
  }
});

it('on return reuses the same answer only after a fresh successful read', async () => {
  const path = POLICY + '/targets';
  const answer = { round: 1 };
  forced[path] = () => answer;
  const { result, rerender } = renderHook(key => useAccessRead(key), { initialProps: path });
  await settle();
  expect(result.current.data).toBe(answer);
  rerender(null);
  forced[path] = () => { throw refusal(503); };
  rerender(path);
  await settle(LONG);
  expect(result.current.error.status).toBe(503);
  expect(result.current.data).toBeNull();
  rerender(null);
  let finish;
  forced[path] = () => new Promise(resolve => { finish = () => resolve(answer); });
  rerender(path);
  await settle();
  expect(result.current.error).toBeNull();
  expect(result.current.data).toBeNull();
  await act(async () => { finish(); });
  await settle();
  expect(result.current.data).toBe(answer);
  expect(asked(path)).toBe(3);
});

it('on return while another selection is pending reads the first selection again', async () => {
  const path = POLICY + '/operations/media.queue.get';
  const other = POLICY + '/operations/media.queue.post';
  const { result, rerender } = renderHook(key => useAccessRead(key), { initialProps: path });
  await settle();
  expect(result.current.data.id).toBe('media.queue.get');
  const finishOther = holdRead(other);
  rerender(other);
  await settle();
  const finishFirst = holdRead(path);
  rerender(path);
  await settle();
  expect(result.current.data).toBeNull();
  await finishOther();
  expect(result.current.data).toBeNull();
  await finishFirst();
  expect(result.current.data.id).toBe('media.queue.get');
  expect(asked(path)).toBe(2);
  expect(asked(other)).toBe(1);
});
