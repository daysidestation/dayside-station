import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { fetchShareTargets } from '../search/link/shareLinkApi.js';
import SharePage from './SharePage.jsx';

// Only the network is stubbed: the page, the meeting client and the join
// feedback are the real code, so this walks the flow a person walks.
vi.mock('../search/link/shareLinkApi.js', () => ({ describeShare: vi.fn(), fetchLinkPreview: vi.fn(), fetchShareTargets: vi.fn(), playLinkOn: vi.fn() }));

const invitation = 'Alex is inviting you to a scheduled meeting.\nJoin: https://us02web.zoom.us/j/81234567890?pwd=abc123\nPasscode: 123456';
const calls = [];

beforeEach(() => {
  calls.length = 0;
  fetchShareTargets.mockResolvedValue({ targets: [{ id: 'living', device: 'tv' }] });
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const path = new URL(String(url), 'http://localhost').pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? 'GET', path, body });
    const json = data => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (path === '/api/v1/device/config') {
      // The shape the live server serves for the living-room screen.
      return json({ devices: { tv: { type: 'shield-tv', name: 'Living Room TV', short_name: 'Living Room', preposition: 'in', icon: '📺',
        content_control: { provider: 'dayside-android', meetings: { zoom: true } } } } });
    }
    if (path === '/api/v1/device/tv/meetings/zoom') {
      return body ? json({ status: 'launched', dispatchId: body.dispatchId, observedInFront: true }) : json({ available: true, wakeable: true });
    }
    return json({});
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('a pasted meeting invitation offers the screen and one tap launches it there', async () => {
  render(<MantineProvider><MemoryRouter>
    <SharePage takeEntry={() => 'http://localhost/share#text=' + encodeURIComponent(invitation)} destinations={{}} />
  </MemoryRouter></MantineProvider>);

  const join = await screen.findByLabelText('Join on Living Room TV');
  expect(calls.some(c => c.method === 'POST')).toBe(false);          // nothing is sent before the tap
  expect(document.body.textContent).not.toContain('abc123');         // the passcode is never shown
  fireEvent.click(join);

  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Living Room TV/));
  const post = calls.find(c => c.method === 'POST');
  expect(post.path).toBe('/api/v1/device/tv/meetings/zoom');
  expect(post.body.url).toBe('https://us02web.zoom.us/j/81234567890?pwd=abc123');
  expect(post.body.dispatchId).toMatch(/^[0-9a-f-]{36}$/);
  expect(calls.filter(c => c.method === 'POST')).toHaveLength(1);    // exactly one launch
  expect(location.hash).toMatch(/^#url=https%3A%2F%2F/);            // the invitation stays in the address fragment, which never leaves the browser
  expect(screen.getByRole('status').textContent).toBe('Zoom opened on Living Room TV');
});
