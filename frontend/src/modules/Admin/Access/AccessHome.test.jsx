import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import AccessHome, { attention, kindCounts, lastChange } from './AccessHome.jsx';
import { fixtureModel, fixtureMode } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin } from './accessTestKit.jsx';

afterEach(() => { cleanup(); vi.useRealTimers(); respond.mockReset(); });
const open = (overrides, at = '/admin/access') => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAdmin(<AccessHome />, { at }));
};
const model = changes => ({ 'api/v1/admin/access/model': { ...fixtureModel, ...changes } });

const attn = () => within(screen.getByRole('region', { name: 'Needs attention' }));

it('says the mode, what needs attention, the last few changes and how many there are of each kind, and nothing else', () => {
  const { container } = open({
    ...model({ policySaved: true, policyRevision: 4 }),
    'api/v1/admin/access/refusals': { classTotals: [
      { classification: 'real_refusal', count: 1234 },
      { classification: 'identity_missing', count: 2 },
    ] },
  });
  expect([...container.querySelectorAll('h2')].map(heading => heading.textContent)).toEqual(['Needs attention', 'Recent changes', 'In this household']);
  expect(screen.getByRole('button', { name: 'Warn' }).getAttribute('aria-pressed')).toBe('true');
  const table = within(attn().getByRole('table', { name: 'Needs attention' }));
  const columns = table.getAllByRole('columnheader');
  expect(columns.map(header => header.textContent)).toEqual(['Issue', 'Count']);
  expect(columns.every(header => header.scope === 'col')).toBe(true);
  const rows = table.getAllByRole('row').slice(1).map(row => {
    const header = within(row).getByRole('rowheader');
    expect(header.scope).toBe('row');
    const link = within(header).getByRole('link');
    expect(within(row).getAllByRole('link')).toHaveLength(1);
    expect(row.querySelectorAll('svg.access-over__leads[aria-hidden="true"]')).toHaveLength(1);
    return [link.textContent, within(row).getByRole('cell').textContent, link.getAttribute('href')];
  });
  expect(rows).toEqual([
    ['Requests Enforce would refuse', '1,234', '/admin/access/warnings'],
    ['Requests that did not say who or what sent them', '2', '/admin/access/warnings'],
    ['APIs that check for themselves', String(fixtureModel.unchecked.routes), '/admin/access/warnings#not-covered'],
    ['APIs with no reviewed rule', '3', '/admin/access/warnings#not-covered'],
    ['Apps with contract errors', '1', '/admin/access/warnings#not-covered'],
    ['Unpaired screens', '1', '/admin/access/screens'],
  ]);
  expect(table.getAllByText('last 24 hours').map(note => note.closest('th').querySelector('a').textContent))
    .toEqual(rows.slice(0, 2).map(([name]) => name));
  // The last few changes, newest first, each in the server's words and each the way to that change in the History.
  const recent = within(screen.getByRole('region', { name: 'Recent changes' }));
  const changes = recent.getAllByRole('listitem');
  expect(changes.length).toBeLessThanOrEqual(5);
  expect(changes[0].querySelector('.access-over__label').textContent).toMatch(/^Revision \d+$/);
  expect(changes[1].querySelector('.access-over__words').textContent).toBe('Gave the role Helper (helper) to adult-three and teen-one.');
  expect(changes[1].querySelector('a').getAttribute('href')).toMatch(/^\/admin\/access\/history\?rev=/);
  expect(recent.getByRole('link', { name: 'History' }).getAttribute('href')).toBe('/admin/access/history');
  // How many there are of each kind, each count the way into its list.
  const kinds = within(screen.getByRole('navigation', { name: 'In this household' })).getAllByRole('link');
  expect(kinds.map(link => link.getAttribute('href'))).toEqual(['people', 'screens', 'services', 'actions'].map(name => `/admin/access/${name}`));
  expect(kinds[0].textContent).toBe(`People${fixtureModel.counts.people}`);
  expect(kinds[3].textContent).toBe(`Actions${fixtureModel.counts.permissions}`);
  // Nothing is set apart as a note, and the mode is said once.
  expect(screen.queryByRole('note')).toBeNull();
  expect(container.querySelector('dl')).toBeNull();
  expect(container.textContent.match(/sign-in and pairing checks/gi)).toHaveLength(1);
  expect(container.textContent).not.toMatch(/Live connections|Saved, revision|auth\.iam|__docs/);
});

it('lists at most five things, each only while it is true, the most pressing first', () => {
  const report = { refusals: 9, classTotals: [{ classification: 'real_refusal', kinds: 2, count: 7 }, { classification: 'identity_missing', kinds: 1, count: 1 }] };
  const all = { ...fixtureModel, policySaved: false };
  expect(attention(all, report).map(row => row.key)).toEqual(['policy', 'refused', 'unidentified', 'selfChecked', 'noRule', 'contracts']);
  expect(attention(all, report).find(row => row.key === 'unidentified').count).toBe(1);
  // Without the server's classes the whole count is what would be refused.
  expect(attention({ ...all, policySaved: true }, { refusals: 9 })[0].count).toBe(9);
  // In Off no warnings are produced, so none are counted.
  expect(attention({ ...all, mode: 'off', policySaved: true }, report).map(row => row.key)).toEqual(['selfChecked', 'noRule', 'contracts', 'screens']);
  // A warning log that cannot be read is said, never passed over as nothing to do.
  expect(attention({ ...all, policySaved: true }, null, { unread: true })[0]).toMatchObject({ key: 'unread', to: '/admin/access/warnings' });
  const quiet = { mode: 'warn', policySaved: true, unchecked: { routes: 0, withoutRule: null }, invalidContracts: [], index: { screens: [{ id: 'a', paired: true }] } };
  expect(attention(quiet, { refusals: 0 })).toEqual([]);
  open({ 'api/v1/admin/access/model': { ...fixtureModel, ...quiet }, 'api/v1/admin/access/refusals': { refusals: 0, total: 0, kinds: [], callers: [], routes: [] } });
  expect(attn().getByText('Nothing needs attention.')).toBeTruthy();
  expect(attn().queryByRole('table')).toBeNull();
  expect(attention({ ...quiet, unchecked: { routes: null, withoutRule: 3 } }, { refusals: 0 }))
    .toEqual([expect.objectContaining({ key: 'noRule', count: 3 })]);
  expect(lastChange({ history: [] })).toBeNull();
  expect(lastChange({ history: [{ kind: 'published', newRevision: 2, at: 5, affectedCount: 1 }, { kind: 'membership', change: 'role', person: 'b', actor: 'a', to: 'admin', at: 9 }] }))
    .toEqual({ what: 'Place', at: 9, text: 'b made an administrator by a.' });
});

it('keeps both coverage counts when they occupy the fifth priority', () => {
  const report = { classTotals: [{ classification: 'real_refusal', count: 7 }, { classification: 'identity_missing', count: 2 }] };
  const rows = attention({ ...fixtureModel, policySaved: false }, report, { unread: true });
  expect(rows.map(row => row.key)).toEqual(['policy', 'unread', 'refused', 'unidentified', 'selfChecked', 'noRule']);
});

it.each([503, { available: false, refusals: 0 }])('shows an unreadable log without a count (%j)', log => {
  open({ ...model({ policySaved: true }), 'api/v1/admin/access/refusals': log });
  const link = attn().getByRole('link', { name: 'The warning log could not be read' });
  expect(link.getAttribute('href')).toBe('/admin/access/warnings');
  expect(within(link.closest('tr')).getByRole('cell').textContent).toBe('—');
});

it('waits for the first log before saying nothing needs attention', () => {
  const read = fixtureResource(model({ policySaved: true, unchecked: {}, invalidContracts: [], index: { screens: [] } }));
  resource.mockImplementation(path => path?.startsWith('api/v1/admin/access/refusals')
    ? { data: null, loading: true, error: null } : read(path));
  render(inAdmin(<AccessHome />));
  expect(attn().queryByText('Nothing needs attention.')).toBeNull();
  expect(attn().queryByRole('table')).toBeNull();
});

it('shows a signed-in person who is not an administrator a refused page, and nothing of the model', () => {
  const { container } = open({ 'api/v1/admin/access': 403 });
  expect(screen.getByRole('alert').textContent).toMatch(/Only an administrator can read the access model.*Nothing here is shown to anyone else/);
  expect(screen.queryByRole('group', { name: 'Access mode' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(hrefs(container)).toEqual([]);
});

it('confirms Warn plainly and Off as a caution, never as a destructive action', async () => {
  open({ 'api/v1/admin/access/mode': { ...fixtureMode, mode: 'off' }, ...model({ mode: 'off' }) });
  fireEvent.click(screen.getByRole('button', { name: 'Warn' }));
  expect(screen.getByRole('group', { name: 'Access mode' }).textContent).toMatch(/policy warnings are off.*existing checks still apply/i);
  const toWarn = await screen.findByRole('button', { name: 'Switch to Warn' });
  expect(toWarn.getAttribute('style') ?? '').not.toMatch(/red|yellow/);
  expect(screen.getByText(/logs what .*would refuse.*sign-in and pairing checks can still refuse/i)).toBeTruthy();
  cleanup();
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Off' }));
  const toOff = await screen.findByRole('button', { name: 'Switch to Off' });
  expect(toOff.getAttribute('style')).toMatch(/yellow/);
  expect(toOff.getAttribute('style')).not.toMatch(/red/);
  expect(screen.getByText(/nothing records what the access rules would refuse/)).toBeTruthy();
});

it('says that no policy is saved yet as the first thing that needs attention', () => {
  open();
  expect(screen.getByRole('button', { name: 'Warn' }).getAttribute('aria-pressed')).toBe('true');
  expect(attn().getByRole('link', { name: 'No policy is saved yet' })).toBeTruthy();
  expect(attn().getByRole('link', { name: 'No policy is saved yet' }).getAttribute('href')).toBe('/admin/access/history');
  expect(attn().getAllByRole('cell')[0].textContent).toBe('—');
  // The lists, the search, the warnings and what they do not cover are other places of the view, not parts of this page.
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Not covered' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'What Enforce would refuse' })).toBeNull();
});

it('keeps the steps before Enforce off the page: the mode is Off or Warn, then what needs attention', () => {
  const { container } = open();
  expect(container.textContent).not.toMatch(/steps? left|runbook|No release is pinned/);
  expect(screen.queryByRole('button', { name: /Enforce/ })).toBeNull();
  const main = container.querySelector('.access-over__main');
  expect([...main.children].slice(0, 2).map(part => part.getAttribute('aria-label'))).toEqual(['Mode', 'Needs attention']);
  expect(container.querySelectorAll('.access-mode__row')).toHaveLength(1);
});

it('switches Warn to Off only after a confirmation, and says when it takes effect', async () => {
  respond.mockResolvedValue(new Response(JSON.stringify({ mode: 'off' }), { status: 200 }));
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Off' }));
  expect(respond).not.toHaveBeenCalled();
  expect(await screen.findByText('Warnings will stop being logged.')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Switch to Off' })); });
  expect(respond).toHaveBeenCalledWith('api/v1/admin/access/mode', { method: 'POST', data: { mode: 'off' } });
  expect((await screen.findByRole('status')).textContent).toMatch(/Switched to Off.*within 15 seconds/);
});

it.each([
  [403, 'administrator_required', /Sign in as an administrator/],
  [409, 'changed_concurrently', /changed somewhere else/],
  [503, 'mode_unavailable', /Nothing was changed/],
])('says why a switch was refused (%i %s)', async (status, code, text) => {
  respond.mockResolvedValue(new Response(JSON.stringify({ code }), { status }));
  open({ 'api/v1/admin/access/mode': { ...fixtureMode, mode: 'off' }, ...model({ mode: 'off' }) });
  fireEvent.click(screen.getByRole('button', { name: 'Warn' }));
  const confirm = await screen.findByRole('button', { name: 'Switch to Warn' });
  await act(async () => { fireEvent.click(confirm); });
  expect((await screen.findByRole('alert')).textContent).toMatch(text);
});

it('keeps the page readable when the mode route cannot be read', () => {
  open({ 'api/v1/admin/access/mode': 503 });
  expect(screen.getByRole('button', { name: 'Warn' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Off' }).disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toMatch(/cannot be changed from here/);
  expect(screen.getByRole('region', { name: 'Needs attention' })).toBeTruthy();
});

it.each([[403, /Only an administrator/], [401, /Sign in/], [503, /Access details could not be loaded/]])('gives an honest state when the model answers %i', (status, text) => {
  open({ 'api/v1/admin/access/model': status });
  expect(screen.getByRole('alert').textContent).toMatch(text);
  expect(screen.queryByRole('region', { name: 'Mode' })).toBeNull();
  // A page that refused does not offer itself as the way out.
  expect(screen.queryByRole('link', { name: 'Access overview' }) === null).toBe(status !== 503);
});

it.each([undefined, null, 0])('keeps the Actions link and only shows a reported permission count (%s)', permissions => {
  open(model({ counts: { ...fixtureModel.counts, permissions } }));
  const kinds = within(screen.getByRole('navigation', { name: 'In this household' }));
  const link = kinds.getByRole('link', { name: /^Actions/ });
  expect(link.getAttribute('href')).toBe('/admin/access/actions');
  expect(link.textContent).toBe(`Actions${permissions ?? ''}`);
});

it('leaves the Actions destination reachable even when no counts are available', () => {
  expect(kindCounts({ counts: { people: 3, roles: null }, index: { screens: [{}, {}] } }).map(row => [row.kind, row.value])).toEqual([['person', 3], ['screen', 2], ['actions', undefined]]);
  open(model({ counts: {}, index: {} }));
  const kinds = within(screen.getByRole('navigation', { name: 'In this household' }));
  expect(kinds.getAllByRole('link').map(link => link.textContent)).toEqual(['Actions']);
});

// A label with its value, wherever the page sets the two side by side: a row of a list or a table, a term with its figure.
const pairsOn = root => [
  ...[...root.querySelectorAll('li, tbody tr')].map(row => row.textContent.replace(/\s+/g, ' ').trim()),
  ...[...root.querySelectorAll('dt')].map(term => `${term.textContent.trim()} ${term.nextElementSibling?.textContent.trim()}`),
].filter(pair => /\d/.test(pair));

it('says no label and value twice on the Overview, and says the mode there', () => {
  const { container } = open();
  const pairs = pairsOn(container);
  expect(pairs.length).toBeGreaterThan(3);
  expect(pairs.filter((pair, index) => pairs.indexOf(pair) !== index)).toEqual([]);
  expect(container.querySelectorAll('.access-mode__means').length).toBe(1);
});
