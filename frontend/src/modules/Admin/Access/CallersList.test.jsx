import React from 'react';
import { expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import CallersList from './CallersList.jsx';
import { inAdmin } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';

const callers = {
  people: [{ id: 'adult-one', via: { kind: 'role', id: 'owner' } }, { id: 'teen-one', via: { kind: 'exception', id: 'grant-7' }, own: true }],
  screens: [{ id: 'screen-a', via: { area: 'media', kind: 'act' } }, { id: 'tablet-b', via: { area: 'any', kind: 'view' } }],
  services: [],
};

it('keeps people, shared screens and background services apart, each row with its reason and a link', () => {
  render(inAdmin(<CallersList callers={callers} />));
  const people = within(screen.getByRole('group', { name: 'People' }));
  expect(people.getByRole('link', { name: 'adult-one' }).getAttribute('href')).toBe(linkTo({ kind: 'person', id: 'adult-one' }));
  expect(people.getByRole('link', { name: 'owner' }).getAttribute('href')).toBe(linkTo({ kind: 'role', id: 'owner' }));
  expect(people.getByText(/through a personal grant/)).toBeTruthy();
  expect(people.getByText('their own records only')).toBeTruthy();

  const screens = within(screen.getByRole('group', { name: 'Shared screens' }));
  expect(screens.getByRole('link', { name: 'screen-a' }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'screen-a' }));
  expect(screens.getByText(/through area/).textContent).toBe('through area media (may act)');
  expect(screens.getByText('open to every paired screen')).toBeTruthy();
  // A screen never appears with a role.
  expect(screens.queryByText(/role/)).toBeNull();
});

it('says none for an empty group', () => {
  render(inAdmin(<CallersList callers={callers} />));
  expect(within(screen.getByRole('group', { name: 'Background services' })).getByText('none')).toBeTruthy();
});

it('names the call-list entry for a service', () => {
  render(inAdmin(<CallersList callers={{ people: [], screens: [], services: [{ id: 'relay-one', via: { entry: 'POST /api/v1/fitness/sessions', conditional: true } }] }} />));
  const services = within(screen.getByRole('group', { name: 'Background services' }));
  expect(services.getByRole('link', { name: 'relay-one' }).getAttribute('href')).toBe(linkTo({ kind: 'service', id: 'relay-one' }));
  expect(services.getByText('POST /api/v1/fitness/sessions')).toBeTruthy();
  expect(services.getByText('the entry also checks what is asked for')).toBeTruthy();
});
