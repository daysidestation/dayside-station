import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { fetchShareTargets } from '../search/link/shareLinkApi.js';
import SharePage from './SharePage.jsx';

// Nobody is signed in: the share targets and the direct meeting route refuse.
// Only the network is stubbed; the page and every client are the real code.
vi.mock('../search/link/shareLinkApi.js', () => ({ describeShare: vi.fn(), fetchLinkPreview: vi.fn(), fetchShareTargets: vi.fn(), playLinkOn: vi.fn() }));

const invitation = 'https://zoom.us/j/98157850540?pwd=SECRETPASS';
const askId = '11111111-2222-4333-8444-555555555555';
const calls = [];
let states;

beforeEach(() => {
  calls.length = 0;
  states = [{ state: 'pending' }, { state: 'pending' }, { state: 'opening' }, { state: 'launched', observedInFront: true }];
  fetchShareTargets.mockResolvedValue(null);
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const path = new URL(String(url), 'http://localhost').pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? 'GET', path, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/api/v1/device/config') return json({ devices: {} });
    if (path === '/api/v1/meeting-approvals/screens') {
      return json({ screens: [{ id: 'livingroom-tv', label: 'Living Room TV', parents: [{ id: 'pat', name: 'Pat' }] }] });
    }
    if (path === '/api/v1/meeting-approvals/screens/livingroom-tv/asks') return json({ ok: true, askId, expiresAt: Date.now() + 60000 }, 201);
    if (path === `/api/v1/meeting-approvals/screens/livingroom-tv/asks/${askId}`) return json(states.length > 1 ? states.shift() : states[0]);
    return json({ error: 'Authentication required' }, 401);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('an unsigned visitor asks a parent with one tap and follows the ask to Zoom opened', async () => {
  render(<MantineProvider><MemoryRouter>
    <SharePage takeEntry={() => 'http://localhost/share#text=' + encodeURIComponent(invitation)} destinations={{}} />
  </MemoryRouter></MantineProvider>);

  const button = await screen.findByLabelText('Ask Pat to open Zoom on Living Room TV');
  expect(calls.some(c => c.method === 'POST')).toBe(false);            // nothing is sent before the tap
  expect(document.body.textContent).not.toContain('SECRETPASS');
  fireEvent.click(button);

  await screen.findByText('Waiting for Pat to approve on their phone…', { selector: '[role=status]' });
  const post = calls.find(c => c.method === 'POST');
  expect(post.path).toBe('/api/v1/meeting-approvals/screens/livingroom-tv/asks');
  expect(post.body).toEqual({ approverId: 'pat', url: invitation });   // the invitation travels in the body only
  expect(calls.filter(c => c.path.includes('SECRETPASS') || c.path.includes('98157850540'))).toHaveLength(0);
  expect(calls.filter(c => c.method === 'POST')).toHaveLength(1);       // exactly one ask
  expect(calls.some(c => c.path.endsWith('/meetings/zoom'))).toBe(false); // no direct launch is attempted

  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Zoom opened on Living Room TV'), { timeout: 10000 });
  expect(location.hash).toMatch(/^#url=https%3A%2F%2F/);
}, 15000);

it.each([
  [{ state: 'denied' }, 'Pat said no'],
  [{ state: 'expired' }, 'Pat didn’t answer in time'],
  [{ state: 'failed', reason: 'busy' }, 'Living Room TV is busy'],
])('shows %j as "%s"', async (final, text) => {
  states = [final];
  render(<MantineProvider><MemoryRouter>
    <SharePage takeEntry={() => 'http://localhost/share#text=' + encodeURIComponent(invitation)} destinations={{}} />
  </MemoryRouter></MantineProvider>);
  fireEvent.click(await screen.findByLabelText('Ask Pat to open Zoom on Living Room TV'));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(text), { timeout: 10000 });
}, 15000);

it('says so when no screen has a parent who can approve', async () => {
  fetch.mockImplementation(async url => new Response(JSON.stringify(new URL(String(url), 'http://localhost').pathname === '/api/v1/meeting-approvals/screens'
    ? { screens: [] } : {}), { status: 200, headers: { 'content-type': 'application/json' } }));
  render(<MantineProvider><MemoryRouter>
    <SharePage takeEntry={() => 'http://localhost/share#text=' + encodeURIComponent(invitation)} destinations={{}} />
  </MemoryRouter></MantineProvider>);
  expect(await screen.findByText('No screens available for Zoom.')).toBeTruthy();
});
