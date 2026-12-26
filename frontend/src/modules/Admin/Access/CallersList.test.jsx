import React from 'react';
import { expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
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
  expect(people.getByText(/through a personal setting/)).toBeTruthy();
  expect(people.getByText('their own records only')).toBeTruthy();

  const screens = within(screen.getByRole('group', { name: 'Screens' }));
  expect(screens.getByRole('link', { name: 'screen-a' }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'screen-a' }));
  expect(screens.getByText(/through area/).textContent).toBe('through area media (use)');
  expect(screens.getByText('through being paired')).toBeTruthy();
  // A screen never appears with a role.
  expect(screens.queryByText(/role/)).toBeNull();
});

it('says the kinds with nobody in them once, in one line, with no heading', () => {
  render(inAdmin(<CallersList callers={callers} />));
  expect(screen.queryByRole('group', { name: 'Services' })).toBeNull();
  expect(screen.getByText('No services can use it.')).toBeTruthy();
  cleanup();
  render(inAdmin(<CallersList callers={{ people: [], screens: [], services: [] }} />));
  expect(screen.getByText('Nobody can use it: no people, screens or services can use it.')).toBeTruthy();
  expect(screen.queryByRole('group')).toBeNull();
});

it('names the call-list entry for a service', () => {
  render(inAdmin(<CallersList callers={{ people: [], screens: [], services: [{ id: 'relay-one', via: { entry: 'POST /api/v1/fitness/sessions', conditional: true } }] }} />));
  const services = within(screen.getByRole('group', { name: 'Services' }));
  expect(services.getByRole('link', { name: 'relay-one' }).getAttribute('href')).toBe(linkTo({ kind: 'service', id: 'relay-one' }));
  expect(services.getByText('POST /api/v1/fitness/sessions')).toBeTruthy();
  expect(services.getByText('the line also checks what is asked for')).toBeTruthy();
});
