import { expect, it } from 'vitest';
import { screenLinks } from './screenLinks.js';

it('honors both screen and page exclusions', () => {
  expect(screenLinks([]).map(a => a.href)).toEqual(['/screen','/app/gratitude','/app/weekly-review','/app/school'])
  expect(screenLinks([{ pages: ['/app/school'], screenApps: ['gratitude'] }]).map(a => a.href))
    .toEqual(['/screen','/app/weekly-review'])
})
