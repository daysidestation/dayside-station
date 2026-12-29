import { expect, it } from 'vitest';
import { instructionalAppointments } from './instructionalAppointments.mjs';

const appointment = { id: 'reading', participantId: 'a', instructorId: 'b', day: '2026-12-28', time: '08:30', title: 'Reading' };
const scope = {
  householdId: 'home', days: ['2026-12-28', '2026-02-31'],
  learners: [{ id: 'a', name: 'Sam' }], teachers: [{ id: 'b', name: 'Blair' }],
};

it.each([
  { time: '24:00' }, { time: '08:65' }, { time: 900 }, { day: '2026-02-31' },
  { day: '2026-12-29' }, { id: null }, { participantId: ['a'] }, { instructorId: '' }, { title: ' ' },
])('does not publish an invalid or out-of-scope appointment %j', change => {
  expect(instructionalAppointments({ ...scope, rows: [{ ...appointment, ...change }] })).toEqual([]);
});

it('does not pick between conflicting instructor identities', () => {
  expect(instructionalAppointments({ ...scope, teachers: [...scope.teachers, { id: 'b', name: 'Other' }],
    rows: [Object.freeze(appointment)] })).toEqual([]);
});
