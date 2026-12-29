import { expect, it } from 'vitest';
import cases from '../../../shared/contracts/device-activity/reader-cases.json';
import { controlsOf } from '../../../shared/contracts/device-activity/contexts.mjs';
import { pictureOf, readSnapshot } from '../../../shared/contracts/device-activity/registry.mjs';
import { activityTitle } from '../../../shared/contracts/device-activity/title.mjs';
import { activityLine, activityNext } from '../../../frontend/src/lib/deviceActivity/activityLine.js';
import { offeredActions } from '../../../frontend/src/lib/deviceActivity/activityActions.js';

// The phone runs the same cases (DeviceActivitiesTest.java): both must say and offer the same.
it.each(cases.filter(c => c.says))('$name', ({ snapshot, says, actions, controls = [], expectedPrimaryId }) => {
  const { activities } = readSnapshot(snapshot);
  for (const [id, { title, line, next = null, picture }] of Object.entries(says)) {
    const entry = activities.find(row => row.id === id);
    expect({ title: activityTitle(entry), line: activityLine(entry), next: activityNext(entry), picture: pictureOf(entry) })
      .toEqual({ title, line, next, picture });
  }
  expect(offeredActions(activities, 'session')).toEqual({ document: null, ...actions });
  expect(controlsOf(activities.find(row => row.id === expectedPrimaryId)).map(c => c.label + (c.confirm ? ' (asks first)' : ''))).toEqual(controls);
});
