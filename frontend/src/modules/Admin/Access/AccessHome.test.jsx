import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import AccessHome from './AccessHome.jsx';
import { fixtureModel, fixtureMode } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';

afterEach(() => { cleanup(); vi.useRealTimers(); respond.mockReset(); });
const open = (overrides, at = '/admin/access') => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAdmin(<AccessHome />, { at }));
};
const model = changes => ({ 'api/v1/admin/access/model': { ...fixtureModel, ...changes } });

it('shows computed counts, and “?” with the reason for one that could not be computed', () => {
  open(model({ counts: { ...fixtureModel.counts, apis: null, people: null }, reasons: { apis: 'contracts_unreadable', people: 'member_list_unreadable' } }));
  const ledger = within(screen.getByRole('group', { name: 'Browse by kind' }));
  expect(ledger.getByRole('button', { name: /APIs/ }).textContent).toBe('?APIs');
  expect(ledger.getByRole('button', { name: /Permissions/ }).textContent).toBe(`${fixtureModel.counts.permissions}Permissions`);
  expect(screen.getByText('APIs shows “?” because contracts unreadable.')).toBeTruthy();
  expect(screen.getByText('People shows “?” because the household’s people could not be read.')).toBeTruthy();
});

it('does not list a kind whose count could not be computed as if there were none', () => {
  open(model({ counts: { ...fixtureModel.counts, screens: null }, reasons: { screens: 'pairing_records_unreadable' }, index: { ...fixtureModel.index, screens: [] } }), '/admin/access?kind=screen');
  const results = within(screen.getByRole('region', { name: 'Results' }));
  expect(results.getByRole('status').textContent).toBe('Screens cannot be listed: the pairing records could not be read.');
  expect(results.queryByText('none')).toBeNull();
});

it('pages mixed results past the first fifty, with the total the server counted', () => {
  open(undefined, '/admin/access?q=read');
  const results = screen.getByRole('region', { name: 'Results' });
  expect(results.querySelectorAll('.access__rows > li').length).toBe(50);
  fireEvent.click(within(results).getByRole('button', { name: 'Next' }));
  expect(resource.mock.calls.some(([path]) => path === 'api/v1/admin/access/search?query=read&limit=50&offset=50')).toBe(true);
});

it('opens the permission tree for an older address that names a page of permissions', () => {
  open(undefined, '/admin/access?kind=permission&page=2');
  const results = within(screen.getByRole('region', { name: 'Results' }));
  expect(results.getByRole('status').textContent).toBe(`${fixtureModel.counts.permissions} permissions in 6 groups`);
  expect(results.queryByRole('button', { name: 'Next' })).toBeNull();
  expect(results.getAllByRole('button', { expanded: false })).toHaveLength(6);
  expect(resource.mock.calls.some(([path]) => path === 'api/v1/admin/access/permission-tree')).toBe(true);
  expect(resource.mock.calls.some(([path]) => String(path).includes('search?kind=permission'))).toBe(false);
  expect(screen.getByRole('searchbox').getAttribute('placeholder')).toBe('Filter permissions');
});

it('names the saved revision once the policy is saved, and links to its history', () => {
  const { container } = open(model({ policySaved: true, policyRevision: 4 }));
  expect(screen.getByRole('note').textContent).toBe('Warnings check requests against the saved policy, revision 4, and log what it would refuse. Nothing is refused.');
  expect(screen.queryByText(/proposed/i)).toBeNull();
  expect(screen.getByText(/Saved, revision 4/)).toBeTruthy();
  expect(hrefs(container)).toContain('/admin/access/history');
  expect(hrefs(container)).toContain('/admin/access/new-role');
});

it('shows a signed-in person who is not an administrator a refused page, and nothing of the model', () => {
  const { container } = open({ 'api/v1/admin/access': 403 });
  expect(screen.getByRole('alert').textContent).toMatch(/Only an administrator can read the access model.*Nothing here is shown to anyone else/);
  expect(screen.queryByRole('group', { name: 'Access mode' })).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('group', { name: 'Browse by kind' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(hrefs(container)).toEqual([]);
});

it('confirms Warn plainly and Off as a caution, never as a destructive action', async () => {
  open({ 'api/v1/admin/access/mode': { ...fixtureMode, mode: 'off' }, ...model({ mode: 'off' }) });
  fireEvent.click(screen.getByRole('button', { name: 'Warn' }));
  const toWarn = await screen.findByRole('button', { name: 'Switch to Warn' });
  expect(toWarn.getAttribute('style') ?? '').not.toMatch(/red|yellow/);
  cleanup();
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Off' }));
  const toOff = await screen.findByRole('button', { name: 'Switch to Off' });
  expect(toOff.getAttribute('style')).toMatch(/yellow/);
  expect(toOff.getAttribute('style')).not.toMatch(/red/);
  expect(screen.getByText(/nothing records what the access rules would refuse/)).toBeTruthy();
});

it('says what the mode is, that the policy is proposed, and what is not checked', () => {
  open();
  expect(screen.getByRole('button', { name: 'Warn' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Proposed. No policy has been saved yet.')).toBeTruthy();
  expect(screen.getByRole('note').textContent).toMatch(/proposed policy/);
  const unchecked = within(screen.getByRole('region', { name: 'Not covered' }));
  expect(unchecked.getByText('measured by the contract check, not while the server runs')).toBeTruthy();
  expect(unchecked.getByText('__app_modules/widgets')).toBeTruthy();
  expect(unchecked.getByText('operations[1].access must be one of protected, public, refused')).toBeTruthy();
});

it('shows Enforce as a state with what is missing, never as a button', () => {
  open();
  expect(screen.queryByRole('button', { name: /Enforce/ })).toBeNull();
  expect(screen.getByText('Needs activation')).toBeTruthy();
  for (const item of fixtureMode.enforce.missing) expect(screen.getByText(item)).toBeTruthy();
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
  expect(await screen.findByText('Requests are checked against the policy and what it would refuse is logged. Nothing is refused.')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Switch to Warn' })); });
  expect((await screen.findByRole('alert')).textContent).toMatch(text);
});

it('keeps the page readable when the mode route cannot be read', () => {
  open({ 'api/v1/admin/access/mode': 503 });
  expect(screen.getByRole('button', { name: 'Warn' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Off' }).disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toMatch(/cannot be changed from here/);
  expect(screen.getByRole('group', { name: 'Browse by kind' })).toBeTruthy();
});

it('browses APIs and UI views as a tree, the kind of API kept in the address, and people a page at a time', () => {
  open(undefined, '/admin/access?kind=operation&channel=job&page=3');
  let results = within(screen.getByRole('region', { name: 'Results' }));
  expect(results.getByRole('status').textContent).toBe('6 scheduled jobs, in 6 groups');
  expect(results.queryByRole('button', { name: 'Next' })).toBeNull();
  expect(resource.mock.calls.some(([path]) => path === 'api/v1/admin/access/operation-tree?channel=job')).toBe(true);
  cleanup();
  open(undefined, '/admin/access?kind=view');
  results = within(screen.getByRole('region', { name: 'Results' }));
  expect(results.getByRole('status').textContent).toMatch(/^\d+ views, in 6 groups$/);
  expect(screen.queryByRole('combobox', { name: 'Kind of API' })).toBeNull();
  cleanup();
  open(undefined, '/admin/access?kind=person');
  expect(screen.getByRole('region', { name: 'Results' }).querySelectorAll('.access__rows > li').length).toBe(fixtureModel.counts.people);
});

it('searches across every kind and links each result to its page', () => {
  const { container } = open(undefined, '/admin/access?q=screen');
  const results = within(screen.getByRole('region', { name: 'Results' }));
  expect(results.getByRole('link', { name: 'Display A' }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'screen-a' }));
  expect(results.getAllByText('Screen').length).toBeGreaterThan(0);
  expect(hrefs(container)).toContain(linkTo({ kind: 'screen', id: 'screen-a' }));
});

it('lists people, screens, services and roles from the summary without another request', () => {
  open(undefined, '/admin/access?kind=screen');
  const results = within(screen.getByRole('region', { name: 'Results' }));
  expect(results.getByRole('link', { name: 'panel-c' })).toBeTruthy();
  expect(results.getByText('not paired')).toBeTruthy();
});

it.each([[403, /Only an administrator/], [401, /Sign in/], [503, /could not be built/]])('gives an honest state when the model answers %i', (status, text) => {
  open({ 'api/v1/admin/access/model': status });
  expect(screen.getByRole('alert').textContent).toMatch(text);
  expect(screen.queryByRole('group', { name: 'Browse by kind' })).toBeNull();
  // A page that refused does not offer itself as the way out.
  expect(screen.queryByRole('link', { name: 'Search the access model' }) === null).toBe(status !== 503);
});
