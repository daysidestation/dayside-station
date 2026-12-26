import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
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
