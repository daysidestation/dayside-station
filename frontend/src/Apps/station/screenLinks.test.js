import { expect, it } from 'vitest';
import { screenLinks } from './screenLinks.js';

it('lists only standalone station routes and honors screen and page exclusions', () => {
  expect(screenLinks().map(a => a.href)).toEqual(['/screen', '/fitness', '/piano', '/school']);
  expect(screenLinks([{ pages: ['/app/school', '/piano'], screenApps: ['fitness'] }]).map(a => a.href))
    .toEqual(['/screen']);
});
