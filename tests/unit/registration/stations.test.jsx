// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import inventory from '../../../shared/registration/generated/inventory.json';
import { screenLinks } from '../../../frontend/src/Apps/station/screenLinks.js';
import { stationRows } from '../../../frontend/src/composition/generated/directory.mjs';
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

it('lists only standalone station destinations with browser metadata', () => {
  expect(screenLinks().map(row => row.id)).toEqual(['screen','fitness','piano','school']);
  expect(screenLinks().map(({href, description}) => [href, description])).toEqual([
    ['/screen', 'Open a screen in this browser'],
    ['/fitness', 'Start a workout.'],
    ['/piano', 'Practice with a MIDI keyboard.'],
    ['/school', 'Start a school session.'],
  ]);
  expect(stationRows.map(row => row.href).sort()).toEqual(['/fitness','/piano','/school','/screen']);
  for (const {id, label, href, description, icon} of stationRows) {
    expect(stationTypes[id]).toMatchObject({label, home: href, description});
    expect(description).toBeTruthy();
    expect(icon).toBeTruthy();
  }
});

it('respects both page and screen exclusions in directory order', () => {
  expect(screenLinks([{pages:['/screen'], screenApps:['school']}]).map(link => link.id))
    .toEqual(['fitness', 'piano']);
});
