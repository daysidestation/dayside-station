import React from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import DeviceUnlock, { canUnlockOnDevice } from './DeviceUnlock.jsx';

const ask = { deviceId: 'phone', context: 'admin:unlock', subject: 's-1', challenge: { id: 'c-1', nonce: 'n', expiresAt: 'soon' } };
const proof = { keyId: 'k', nonceId: 'c-1', signedAt: 'now', signature: 'signed' };
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const answer = detail => window.dispatchEvent(new CustomEvent('dayside:confirmed', { detail }));
let sent, refusal, props;

beforeEach(() => {
  sent = [];
  refusal = null;
  props = { householdId: 'home', onVerified: vi.fn(), onCancel: vi.fn(), onOther: vi.fn() };
  window.dayside = { confirmOwner: vi.fn(() => true) };
  vi.stubGlobal('fetch', vi.fn(async (path, options) => {
    if (path.endsWith('/me')) return json({ householdId: 'home', sessionId: 's-2' });
    sent.push(JSON.parse(options.body));
    if (refusal) return new Response('{}', { status: refusal });
    return sent.at(-1).proof ? new Response(null, { status: 204, headers: { 'X-Dayside-Session-Id': 's-2' } }) : json(ask);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); delete window.dayside; });
const show = () => render(<MantineProvider><DeviceUnlock {...props} /></MantineProvider>);

it('asks at once, ignores an answer about something else, and unlocks with the proof', async () => {
  show();
  await waitFor(() => expect(window.dayside.confirmOwner).toHaveBeenCalledOnce());
  expect(JSON.parse(window.dayside.confirmOwner.mock.calls[0][0])).toEqual(ask);
  answer({ subject: 'other', proof });
  expect(sent).toEqual([{}]);
  answer({ subject: 's-1', proof });
  await waitFor(() => expect(props.onVerified).toHaveBeenCalledOnce());
  expect(sent).toEqual([{}, { proof }]);
});

it('stays locked after a cancel, and asks again only from the button', async () => {
  show();
  await waitFor(() => expect(window.dayside.confirmOwner).toHaveBeenCalledOnce());
  answer({ subject: 's-1', reason: 'cancelled' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Unlock' })).toBeEnabled());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
  await waitFor(() => expect(window.dayside.confirmOwner).toHaveBeenCalledTimes(2));
  expect(props.onVerified).not.toHaveBeenCalled();
});

it('offers a code when the phone has no confirmed lock', async () => {
  refusal = 409;
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Use a code instead' }));
  expect(props.onOther).toHaveBeenCalledOnce();
  expect(window.dayside.confirmOwner).not.toHaveBeenCalled();
});

it('is offered only in an app that can ask', () => {
  expect(canUnlockOnDevice()).toBe(true);
  window.dayside = {};
  expect(canUnlockOnDevice()).toBe(false);
});

const info = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
it('times the initial challenge separately from a manual retry and prompt', async () => {
  info.mockClear();
  refusal = 409;
  const view = show();
  expect(view.container.querySelector('.ds-slot--loading')).toBeTruthy();
  await screen.findByRole('alert');
  refusal = null;
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
  await waitFor(() => expect(window.dayside.confirmOwner).toHaveBeenCalledOnce());
  expect(info.mock.calls.filter(([e]) => e === 'ui.loading.complete').map(([, d]) => d.outcome)).toEqual(['failed']);
});

it('stops before the native prompt if a challenge has no subject', async () => {
  fetch.mockResolvedValueOnce(json({}));
  show();
  await screen.findByRole('alert');
  expect(window.dayside.confirmOwner).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Unlock' })).toBeEnabled();
});
