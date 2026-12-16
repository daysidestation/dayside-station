import { describe, expect, it } from 'vitest';
import { PEOPLE_API, peopleRoutes } from './peopleRoutes.mjs';

describe('people routes', () => {
  it('are the exact admin API URLs', () => {
    expect(PEOPLE_API).toBe('/api/v1/admin/people');
    expect(peopleRoutes.directory()).toBe('/api/v1/admin/people');
    expect(peopleRoutes.directory({ includeArchived: true })).toBe('/api/v1/admin/people?includeArchived=true');
    expect(peopleRoutes.guests()).toBe('/api/v1/admin/people/guests');
    expect(peopleRoutes.guest('guest a/1')).toBe('/api/v1/admin/people/guests/guest%20a%2F1');
    expect(peopleRoutes.guestArchive('g1')).toBe('/api/v1/admin/people/guests/g1/archive');
  });
});
