// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import inventory from '../../../shared/registration/generated/inventory.json';
import { screenLinks } from '../../../frontend/src/Apps/station/screenLinks.js';
import { expect, it } from 'vitest';
import { getApp } from '../../../frontend/src/lib/appRegistry.js';
import { stationTypes } from '../../../shared/registration/generated/catalog.mjs';

it('keeps the same identity across entry modes', () => {
  expect(Object.keys(stationTypes).sort()).toEqual(['fitness','piano','school','screen'])
  expect(stationTypes.school.launch.key).toBe('school')
  expect(stationTypes.school.widget.key).toBe('school')
  expect(stationTypes.piano.widget.key).toBe('piano')
  expect(getApp('weekly-review')).toBeDefined()
})

it('keeps configured screens and menu sources out of compiled registrations', () => {
  for (const file of inventory.files)
    expect(readFileSync(file, 'utf8')).not.toMatch(/synthetic-(east|west|books|films)/);
});

it('shows the trial and parameterless previews in order, respecting disabled launches', () => {
  expect(screenLinks().map(({href, description}) => [href, description])).toEqual([
    ['/screen', 'Open a screen in this browser'],
    ['/app/gratitude', 'Share what you’re grateful for and hoping for.'],
    ['/app/weekly-review', 'Reflect on the past week.'],
    ['/app/school', 'Start a school session.'],
  ]);
  expect(screenLinks([{pages:['/screen'], screenApps:['school']}]).map(link => link.id))
    .toEqual(['gratitude', 'weekly-review']);
});
