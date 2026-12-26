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

afterEach(() => { cleanup(); vi.useRealTimers(); respond.mockReset(); });
const open = (overrides, at = '/admin/access') => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAdmin(<AccessHome />, { at }));
};
const model = changes => ({ 'api/v1/admin/access/model': { ...fixtureModel, ...changes } });

it('names the saved revision once the policy is saved, and links to its history', () => {
  const { container } = open(model({ policySaved: true, policyRevision: 4 }));
  expect(screen.getByRole('note').textContent).toBe('Warnings check requests against the saved policy, revision 4, and log what it would refuse. Nothing is refused.');
  expect(screen.queryByText(/proposed/i)).toBeNull();
  expect(screen.getByText(/Saved, revision 4/)).toBeTruthy();
  expect(hrefs(container)).toContain('/admin/access/history');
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

it('says what the mode is and that the policy is proposed, and nothing else', () => {
  open();
  expect(screen.getByRole('button', { name: 'Warn' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Proposed. No policy has been saved yet.')).toBeTruthy();
  expect(screen.getByRole('note').textContent).toMatch(/proposed policy/);
  // The lists, the search, the warnings and what they do not cover are other places of the view, not parts of this page.
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Not covered' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'What Enforce would refuse' })).toBeNull();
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
  expect(screen.getByText('Proposed. No policy has been saved yet.')).toBeTruthy();
});

it.each([[403, /Only an administrator/], [401, /Sign in/], [503, /could not be built/]])('gives an honest state when the model answers %i', (status, text) => {
  open({ 'api/v1/admin/access/model': status });
  expect(screen.getByRole('alert').textContent).toMatch(text);
  expect(screen.queryByRole('region', { name: 'Mode and policy' })).toBeNull();
  // A page that refused does not offer itself as the way out.
  expect(screen.queryByRole('link', { name: 'Access overview' }) === null).toBe(status !== 503);
});
