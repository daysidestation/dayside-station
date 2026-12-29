import React from 'react';
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { EquipmentReading } from './RiderEquipment.jsx';
import { riderAliases, bikeReading } from './riderEquipment.js';

it('uses only stable IDs and excludes a displaced strap owner during a guest assignment', () => {
  const person = { id: 'participant', profileId: 'guest', name: 'Display' };
  const guest = { metadata: { profileId: 'guest' }, occupantId: 'picked' };
  expect(riderAliases(person, guest, { id: 'owner' }).sort()).toEqual(['guest', 'participant', 'picked']);
  expect(riderAliases({ id: 'owner' }, guest)).not.toContain('owner');
  expect(riderAliases(null, null, { id: 'owner' })).toEqual(['owner']);
});

it('leaves other RPM equipment standalone', () => {
  expect(bikeReading({ type: 'jumprope' })).toBeNull();
  expect(bikeReading({ type: 'cadence' }, { type: 'ab_roller' })).toBeNull();
});

it.each([
  ['bike', { cadence: 82 }, '82 RPM'],
  ['mat', { stepsPerMinute: 112, sessionSteps: 17 }, '112 SPM'],
  ['ball', { sessionPunches: 373, peakForce: 500 }, '373 punches'],
])('shows just an icon and primary reading for fullscreen %s', (kind, snapshot, value) => {
  const { container } = render(<EquipmentReading mode="fullscreen" reading={{ kind, snapshot }} />);
  expect(container.querySelector('svg')).toBeTruthy();
  expect(container.textContent).toBe(value);
});

it('does not use a generic guest picker choice as a rider ID', () => {
  const assignment = { metadata: { profileId: 'guest_101', candidateId: 'guest' } };
  expect(riderAliases(null, assignment)).toEqual(['guest_101']);
});
