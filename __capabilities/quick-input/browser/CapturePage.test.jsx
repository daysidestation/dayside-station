import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { clearToken, setToken } from '@/lib/auth.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import CapturePage from './CapturePage.jsx';
import { readCapture } from './captureInput.js';
import journal from '../../../__app_modules/personal/journalist/browser/capture.js';
import food from '../../../__app_modules/wellness/nutribot/browser/capture.js';

vi.mock('@/modules/Auth/LoginScreen.jsx', () => ({ default: ({ onLogin }) => <button onClick={onLogin}>Sign in</button> }));

const destinations = { journal, food };
const answer = (status, body) => new Response(JSON.stringify(body), { status });
const mount = hash => render(<MantineProvider><MemoryRouter>
  <CapturePage takeEntry={() => 'https://station.test/capture' + hash} destinations={destinations} />
</MemoryRouter></MantineProvider>);
const enter = field => fireEvent.keyDown(field, { key: 'Enter' });

beforeEach(() => {
  setToken('synthetic-token');
  global.fetch = vi.fn(async () => answer(200, { ok: true }));
});

it('fills in the text and saves nothing until asked', async () => {
  mount('#to=journal&text=Great+dinner');
  const field = await screen.findByLabelText('Journal entry');
  expect(field.value).toBe('Great dinner');
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
  expect(fetch).not.toHaveBeenCalled();
  enter(field);
  expect((await screen.findByRole('status')).textContent).toBe('Added to your journal.');
  const [url, { method, headers, body }] = fetch.mock.calls[0];
  expect(new URL(url).pathname).toBe('/api/v1/journalist/text');
  expect({ method, body, type: headers['Content-Type'], auth: headers.Authorization }).toEqual({
    method: 'POST', body: 'Great dinner', type: 'text/plain; charset=utf-8', auth: 'Bearer synthetic-token' });
  expect(headers['X-Dayside-Input-Id']).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
});

it('repeats a failed save as the same entry, and an edited one as new', async () => {
  fetch.mockImplementation(async () => { throw new TypeError('offline'); });
  mount('#to=journal&text=One');
  const field = await screen.findByLabelText('Journal entry');
  const ids = () => fetch.mock.calls.map(([, init]) => init.headers['X-Dayside-Input-Id']);
  enter(field);
  await screen.findByRole('alert');
  enter(field);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await screen.findByRole('alert');
  fireEvent.change(field, { target: { value: 'Two' } });
  enter(field);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(ids()[0]).toBe(ids()[1]);
  expect(ids()[2]).not.toBe(ids()[0]);
});

it('logs food, and says so when none was found', async () => {
  const answers = [{ noFood: true }, { committed: true }];
  fetch.mockImplementation(async (url, init) => answer(200, init.method === 'POST' ? answers.shift() : { sessions: [] }));
  mount('#to=food&text=hello');
  const field = await screen.findByLabelText('Food log');
  enter(field);
  expect((await screen.findByRole('alert')).textContent).toContain('No food');
  fireEvent.change(field, { target: { value: 'two eggs' } });
  enter(field);
  await screen.findByRole('status');
  expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toMatchObject({ type: 'text', content: 'two eggs', operationId: expect.any(String) });
});

it('never sends food when the sign-in has ended, since the server would pick a default person', async () => {
  fetch.mockImplementation(async () => answer(401, {}));
  mount('#to=food&text=two+eggs');
  enter(await screen.findByLabelText('Food log'));
  await screen.findByText('Sign in');
  expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['GET']);
});

it('leaves a cookie-only session to the server, and explains a journal refusal', async () => {
  clearToken();
  fetch.mockImplementation(async () => answer(403, { error: 'device_not_allowed' }));
  render(<PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped' } }}><MantineProvider><MemoryRouter>
    <CapturePage takeEntry={() => 'https://station.test/capture#to=journal&text=Hi'} destinations={destinations} />
  </MemoryRouter></MantineProvider></PublicAuthContext.Provider>);
  enter(await screen.findByLabelText('Journal entry'));
  expect((await screen.findByRole('alert')).textContent).toContain('does not accept journal entries');
});

it('asks for sign-in first, and again when the session has ended, keeping the text', async () => {
  clearToken();
  mount('#to=journal&text=Keep+me');
  fireEvent.click(await screen.findByText('Sign in'));
  fetch.mockImplementationOnce(async () => answer(401, { error: 'authentication_required' }));
  enter(await screen.findByLabelText('Journal entry'));
  fireEvent.click(await screen.findByText('Sign in'));
  expect((await screen.findByLabelText('Journal entry')).value).toBe('Keep me');
});

it('offers the destinations when the link names none it knows', async () => {
  expect(readCapture('https://s.test/capture#to=constructor&text=x', destinations).to).toBe(null);
  mount('#text=x');
  fireEvent.click(await screen.findByText('Food log'));
  expect((await screen.findByLabelText('Food log')).value).toBe('x');
});
