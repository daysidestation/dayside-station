import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, Link } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import InviteAccept from './InviteAccept.jsx';
import { setToken } from '../../lib/auth.js';

vi.mock('../../lib/auth.js', async importOriginal => ({ ...await importOriginal(), setToken: vi.fn() }));
const info = vi.hoisted(() => vi.fn());
vi.mock('../../lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
const outcomes = () => info.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([, data]) => data.outcome);
function open() {
  const requests = [];
  // Ignore abort deliberately. A response may have already arrived.
  vi.stubGlobal('fetch', vi.fn((url, options) => new Promise(resolve => {
    requests.push({ url, options, answer: (data, status = 200) => act(async () => resolve(status === 204 ? new Response(null, { status }) : Response.json(data, { status }))) });
  })));
  render(<MantineProvider><MemoryRouter initialEntries={['/invite/first']}>
    <Link to="/invite/second">Next</Link>
    <Routes><Route path="/invite/:token" element={<InviteAccept />} /><Route path="/" element={<p>Home</p>} /></Routes>
  </MemoryRouter></MantineProvider>);
  return requests;
}
const next = () => fireEvent.click(screen.getByText('Next'));
const first = { username: 'First', requiresCode: true };
const second = { username: 'Second', requiresCode: false };
const enter = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

it('rejects an older lookup that arrives after the replacement', async () => {
  const calls = open();
  next();
  await calls[1].answer(second);
  await calls[0].answer(first);
  expect(screen.getByText('Welcome, Second')).toBeTruthy();
  expect(outcomes()).toEqual(['cancelled', 'loaded']);
});

it.each([200, 403])('retires the old form and its in-flight acceptance (%i)', async status => {
  const calls = open();
  await calls[0].answer(first);
  enter(/Recipient code/, 'sample');
  enter('Password', 'sample-password');
  enter('Confirm password', 'sample-password');
  fireEvent.submit(screen.getByLabelText('Confirm password').form);
  expect(JSON.parse(calls[1].options.body)).toMatchObject({ recipientCode: 'sample' });
  next();
  expect(screen.queryByText(/Welcome/)).toBeNull();
  expect(screen.queryByText('Create account')).toBeNull();
  expect(calls[1].options.signal.aborted).toBe(true);
  await calls[2].answer(second);
  await calls[1].answer({ token: 'fixture' }, status);
  expect(setToken).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Current password')).toHaveValue('');
  expect(screen.getByLabelText('Confirm password')).toHaveValue('');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
});

it.each([[503, {}], [200, {}], [200, { username: 'A', requiresCode: 'no' }]])('retries a failed or malformed lookup (%i)', async (status, data) => {
  const calls = open();
  await calls[0].answer(data, status);
  expect(screen.queryByText('Create account')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await calls[1].answer({ username: 'Legacy' });
  enter('Password', 'sample-password');
  enter('Confirm password', 'sample-password');
  fireEvent.submit(screen.getByLabelText('Confirm password').form);
  expect(JSON.parse(calls[2].options.body)).toEqual({ password: 'sample-password', displayName: '' });
  await calls[2].answer({ token: 'fixture' });
  expect(setToken).toHaveBeenCalledWith('fixture');
  expect(screen.getByText('Home')).toBeTruthy();
  expect(outcomes()).toEqual(['failed', 'loaded']);
});

it('does not retry an invalid invitation', async () => {
  const calls = open();
  await calls[0].answer({}, 404);
  expect(screen.getByText('Invalid invite')).toBeTruthy();
  expect(screen.queryByText('Retry')).toBeNull();
  expect(outcomes()).toEqual(['empty']);
});

it('retries acceptance with an existing password and honors a cookie-only success', async () => {
  const calls = open();
  await calls[0].answer(second);
  enter('Current password', 'sample-password');
  enter('Confirm password', 'sample-password');
  const form = screen.getByLabelText('Confirm password').form;
  fireEvent.submit(form);
  expect(calls[1].url).toMatch(/\/invite\/first\/accept$/);
  expect(calls[1].options.method).toBe('POST');
  expect(JSON.parse(calls[1].options.body)).toEqual({
    password: 'sample-password', existingPassword: 'sample-password', displayName: '',
  });
  await calls[1].answer({}, 403);
  expect(screen.getByText(/Check your credentials/)).toBeTruthy();
  fireEvent.submit(form);
  await calls[2].answer(null, 204);
  expect(setToken).not.toHaveBeenCalled();
  expect(screen.getByText('Home')).toBeTruthy();
});

it.each([401, 403])('treats a refused invite lookup (%i) as terminal', async status => {
  const calls = open();
  await calls[0].answer({}, status);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(screen.queryByText('Create account')).toBeNull();
  expect(outcomes()).toEqual(['failed']);
});
