import { MantineProvider } from '@mantine/core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LoginScreen from './LoginScreen.jsx';
import { PublicAuthContext } from './PublicAuthContext.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const show = (data, props) => render(<MantineProvider><PublicAuthContext.Provider value={{ data: { needsSetup: false, ...data } }}>
  <LoginScreen page {...props} />
</PublicAuthContext.Provider></MantineProvider>);

it('leads with the lockup and puts the household name under it', () => {
  show({ householdName: 'Sample House' });
  const header = within(screen.getByRole('img', { name: 'Dayside Station' }).closest('header'));
  expect(header.getByText('Sample House')).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy();
});

it.each([null, '', '  ', 'Dayside Station'])('prints no second line for the name %j', householdName => {
  show({ householdName });
  expect(screen.getByRole('img', { name: 'Dayside Station' }).closest('header').textContent).toBe('');
});

it('keeps the fields as a password manager knows them', () => {
  show();
  const username = screen.getByLabelText('Username');
  const password = screen.getByLabelText('Password');
  expect(username.form).toBe(password.form);
  expect(password).toHaveAttribute('type', 'password');
  expect(password).not.toHaveAttribute('placeholder'); // neither field has one
  expect(username).not.toHaveAttribute('autocomplete');
  expect(password).toHaveAttribute('autocomplete', 'off'); // Mantine's own default, as before the restyle
});

it('is a panel, not a page, inside an app', () => {
  const { container } = show({}, { page: false });
  expect(container.querySelector('.auth-horizon')).toBeNull();
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
});

const info = vi.hoisted(() => vi.fn());
vi.mock('../../lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
const page = (value, props) => <MantineProvider><PublicAuthContext.Provider value={value}>
    <LoginScreen {...props} />
  </PublicAuthContext.Provider></MantineProvider>;

it('settles the form read and keeps the draft during a failed refresh', async () => {
  const view = render(page({ pending: true }));
  view.rerender(page({ data: { needsSetup: false } }));
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'draft' } });
  view.rerender(page({ pending: true }));
  view.rerender(page({ error: new Error() }));
  await Promise.resolve();
  expect(screen.getByLabelText('Username')).toHaveValue('draft');
  expect(info.mock.calls.filter(([e]) => e === 'ui.loading.complete')
    .map(([, d]) => [d.waitType, d.outcome])).toEqual([['api', 'loaded'], ['refresh', 'failed']]);
});

const { setToken, notifySessionChange } = vi.hoisted(() => ({ setToken: vi.fn(), notifySessionChange: vi.fn() }));
vi.mock('../../lib/auth.js', async original => ({ ...await original(), setToken, notifySessionChange }));

it.each(['person', 'household'])('clears credentials and retires a late submission on a %s change', async kind => {
  const request = Promise.withResolvers();
  vi.stubGlobal('fetch', () => request.promise);
  const props = { onLogin: vi.fn(), onSubmittingChange: vi.fn() };
  const context = (house, person) => ({ data: { needsSetup: false }, owner: JSON.stringify([house, person]) });
  const first = context('a', 'one');
  const view = render(page(first, props));
  const form = screen.getByLabelText('Username').form;
  for (const field of ['Username', 'Password']) {
    fireEvent.change(screen.getByLabelText(field), { target: { value: 'fixture' } });
  }
  view.rerender(page({ pending: true }, props));
  view.rerender(page({ error: new Error() }, props));
  view.rerender(page(context('a', 'one'), props));
  expect(screen.getByLabelText('Username').form).toBe(form);
  fireEvent.submit(form);
  view.rerender(page(kind === 'person' ? context('a', 'two') : context('b', 'one'), props));
  expect(form.isConnected).toBe(false);
  expect(screen.getByLabelText('Username')).toHaveValue('');
  expect(screen.getByLabelText('Password')).toHaveValue('');
  expect(props.onSubmittingChange).toHaveBeenLastCalledWith(false);
  await act(async () => request.resolve(Response.json({ token: 'fixture' })));
  expect(props.onLogin).not.toHaveBeenCalled();
  expect(setToken).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
});

it.each(['api', 'refresh'])('retires an interrupted %s visit with the panel still mounted', async type => {
  const accepted = { data: { needsSetup: false }, owner: 'first' };
  const view = render(page(type === 'refresh' ? accepted : { pending: true, visit: 'one' }));
  const panel = screen.getByLabelText('Sign-in setup');
  view.rerender(page({ pending: true, visit: 'one' }));
  view.rerender(page({ pending: true, visit: 'two' }));
  await Promise.resolve();
  view.rerender(page({ ...accepted, visit: 'two' }));
  expect(panel.isConnected).toBe(true);
  expect(info.mock.calls.filter(([e]) => e === 'ui.loading.complete')
    .map(([, d]) => [d.waitType, d.outcome])).toEqual([[type, 'cancelled'], [type, 'loaded']]);
});

it('ignores scoped identity verification decoded after the form owner changes', async () => {
  const decoded = Promise.withResolvers();
  const reading = Promise.withResolvers();
  const onLogin = vi.fn();
  vi.stubGlobal('fetch', async path => path.endsWith('/me')
    ? { ok: true, json: () => { reading.resolve(); return decoded.promise; } }
    : new Response(null, { status: 204, headers: { 'X-Dayside-Session-Id': 'session' } }));
  const scoped = owner => page({ owner, data: { sessionMode: 'scoped', householdId: owner } }, { onLogin });
  const view = render(scoped('first'));
  fireEvent.submit(screen.getByLabelText('Username').form);
  await reading.promise;
  view.rerender(scoped('second'));
  await act(async () => decoded.resolve({ householdId: 'first', sessionId: 'session' }));
  expect(notifySessionChange).not.toHaveBeenCalled();
  expect(onLogin).not.toHaveBeenCalled();
});
