import React from 'react';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
vi.mock('@/lib/logging/Logger.js', () => {
  const noop = () => {};
  const logger = { child: () => logger, debug: noop, info: noop, warn: noop, error: noop, sampled: noop };
  return { default: () => logger };
});

import EquipmentPicker from './EquipmentPicker.jsx';

const groups = [
  { label: 'Working out now', people: [{ id: 'rider_a', name: 'Rider A' }] },
  { label: 'Household', people: [{ id: 'rider_b', name: 'Rider B' }] },
];
const show = (props = {}) => {
  const calls = { onAssign: vi.fn(), onClose: vi.fn() };
  render(<EquipmentPicker title="Who is on the Bike?" groups={groups} {...calls} {...props} />);
  return calls;
};

it('assigns the person tapped, once, and closes', () => {
  const { onAssign, onClose } = show({ currentUserId: 'rider_a' });
  expect(screen.getByRole('dialog', { name: 'Who is on the Bike?' })).toBeTruthy();
  expect(screen.getByText('Household')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Rider A' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Rider B' }));
  expect(onAssign).toHaveBeenCalledExactlyOnceWith('rider_b');
  expect(onClose).toHaveBeenCalledOnce();
});

it('takes the current person off, and offers that only when somebody is on', () => {
  const { onAssign } = show({ currentUserId: 'rider_a' });
  fireEvent.click(screen.getByRole('button', { name: 'Take Rider A off' }));
  expect(onAssign).toHaveBeenCalledExactlyOnceWith(null);
});

it('closes on Escape or a tap outside without assigning anybody', () => {
  const { onAssign, onClose } = show();
  expect(screen.queryByRole('button', { name: /^Take/ })).toBeNull();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  fireEvent.click(screen.getByRole('dialog'));
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(onAssign).not.toHaveBeenCalled();
});

it('shows the plain person picture when a photo is missing', () => {
  show();
  const photo = screen.getByRole('button', { name: 'Rider B' }).querySelector('img');
  fireEvent.error(photo);
  expect(photo.getAttribute('src')).toMatch(/\/static\/img\/users\/user$/);
});
