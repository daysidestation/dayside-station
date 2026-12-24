import React from 'react';
import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AccountFactorInput from './AccountFactorInput.jsx';

const web = vi.hoisted(() => ({ startAuthentication: vi.fn(), startRegistration: vi.fn(), cancelCeremony: vi.fn(), supported: vi.fn(() => true) }));
vi.mock('@simplewebauthn/browser', () => ({ browserSupportsWebAuthn: web.supported, startAuthentication: web.startAuthentication, startRegistration: web.startRegistration,
  WebAuthnAbortService: { cancelCeremony: web.cancelCeremony } }));

const json = (value, init = {}) => new Response(JSON.stringify(value), { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } });
const input = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = name => screen.getByRole('button', { name });
const renderFactor = props => render(<MantineProvider><AccountFactorInput householdId="household" {...props} /></MantineProvider>);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  web.supported.mockReturnValue(true);
});

it('uses the password to open a ceremony and submits only the six-digit code for step-up', async () => {
  const body = [];
  const verified = vi.fn();
  const fetcher = vi.fn(async (path, options) => {
    if (path.endsWith('/options')) {
      body.push(JSON.parse(options.body));
      return json({ ceremonyId: 'ceremony', options: {} });
    }
    if (path.endsWith('/finish')) {
      body.push(JSON.parse(options.body));
      return new Response(null, { status: 204, headers: { 'X-Dayside-Session-Id': 'replacement' } });
    }
    return json({ householdId: 'household', sessionId: 'replacement' });
  });
  vi.stubGlobal('fetch', fetcher);
  renderFactor({ purpose: 'step-up', onVerified: verified });
  fireEvent.click(button('Authenticator code'));
  input('Password', 'fixture-password');
  fireEvent.click(button('Continue'));
  const code = await screen.findByLabelText('Six-digit code');
  expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  fireEvent.change(code, { target: { value: '12345' } });
  expect(button('Verify code')).toBeDisabled();
  input('Six-digit code', '123456');
  fireEvent.click(button('Verify code'));
  await waitFor(() => expect(verified).toHaveBeenCalledOnce());
  expect(body).toEqual([
    { purpose: 'step-up', method: 'totp', password: 'fixture-password' },
    { purpose: 'step-up', ceremonyId: 'ceremony', response: '123456' },
  ]);
  expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/auth/factors/session/options', '/api/v1/auth/factors/session/finish', '/api/v1/auth/me',
  ]);
});

it('cancels a passkey prompt without finishing the ceremony or reading protected app data', async () => {
  const completed = Promise.withResolvers();
  web.startAuthentication.mockReturnValueOnce(completed.promise);
  const fetcher = vi.fn(async () => json({ ceremonyId: 'pending', options: { challenge: 'challenge-data' } }));
  vi.stubGlobal('fetch', fetcher);
  const onCancel = vi.fn();
  const onVerified = vi.fn();
  renderFactor({ purpose: 'sign-in', onCancel, onVerified });
  input('Username', 'owner');
  fireEvent.click(button('Continue with passkey'));
  await waitFor(() => expect(web.startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: 'challenge-data' } }));
  fireEvent.click(button('Cancel'));
  await act(async () => completed.resolve({ id: 'late-assertion' }));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(web.cancelCeremony).toHaveBeenCalledOnce();
  expect(onVerified).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledOnce();
});

it('shows setup material only after enrollment authorization and removes it when the form is cancelled', async () => {
  const fetcher = vi.fn(async () => json({ ceremonyId: 'setup', options: { secret: 'fixture-setup-key' } }));
  vi.stubGlobal('fetch', fetcher);
  const onCancel = vi.fn();
  renderFactor({ purpose: 'enroll', onCancel });
  fireEvent.click(button('Authenticator code'));
  input('Enrollment claim', 'authorized-claim');
  expect(screen.queryByLabelText('Authenticator setup key')).not.toBeInTheDocument();
  fireEvent.click(button('Continue'));
  expect(await screen.findByLabelText('Authenticator setup key')).toHaveValue('fixture-setup-key');
  expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/factors/enroll/options', expect.objectContaining({
    body: JSON.stringify({ method: 'totp', claim: 'authorized-claim' }),
  }));
  fireEvent.click(button('Cancel'));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText('Authenticator setup key')).not.toBeInTheDocument();
});

it('offers only the code where passkeys do not work, and says so when a passkey is the only way', () => {
  web.supported.mockReturnValue(false);
  const { unmount } = renderFactor({ purpose: 'step-up' });
  expect(screen.getByLabelText('Password')).toBeInTheDocument();
  expect(screen.queryByText(/passkey/i)).not.toBeInTheDocument();
  unmount();
  renderFactor({ purpose: 'step-up', methods: ['passkey'] });
  expect(screen.getByText(/passkeys do not work here/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument();
});
