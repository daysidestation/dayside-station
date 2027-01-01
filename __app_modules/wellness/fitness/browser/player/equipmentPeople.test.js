import { expect, it } from 'vitest';
import { equipmentPeople, personName } from './equipmentPeople.js';

const usersConfig = {
  primary: [{ id: 'rider_a', name: 'A' }, { id: 'rider_b', name: 'B' }],
  family: [{ id: 'rider_c', name: 'C' }],
  friends: [{ id: 'rider_d', name: 'D' }],
};

it('puts people in the workout first and lists each person once', () => {
  const groups = equipmentPeople({ participants: [{ id: 'entity-1', profileId: 'rider_b', displayLabel: 'Bee' }], usersConfig });
  expect(groups.map((g) => [g.label, g.people.map((p) => p.name)])).toEqual([
    ['Working out now', ['Bee']], ['Household', ['A']], ['Family and friends', ['C', 'D']],
  ]);
  expect(personName(groups, 'rider_c')).toBe('C');
  expect([personName(groups, 'entity-1'), personName(groups, 'rider_b')]).toEqual(['Bee', 'Bee']);
  expect(personName(groups, 'nobody')).toBeNull();
  expect(personName(groups, 'guest_12345')).toBe('Guest');
});

it('still lists the household when nobody wears a strap', () => {
  expect(equipmentPeople({ usersConfig }).map((g) => g.label)).toEqual(['Household', 'Family and friends']);
  expect(equipmentPeople()).toEqual([]);
});
