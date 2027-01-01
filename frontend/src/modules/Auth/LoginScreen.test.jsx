import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LoginScreen from './LoginScreen.jsx';
import { PublicAuthContext } from './PublicAuthContext.jsx';

afterEach(cleanup);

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
it('settles the form read and keeps the draft during a failed refresh', async () => {
  const page = value => <MantineProvider><PublicAuthContext.Provider value={value}>
    <LoginScreen />
  </PublicAuthContext.Provider></MantineProvider>;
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
