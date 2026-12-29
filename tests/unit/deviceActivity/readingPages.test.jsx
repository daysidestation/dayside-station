// @vitest-environment dayside-dom
import React from 'react';
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { entries } from '../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { validate } from '../../../shared/contracts/device-activity/registry.mjs';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import { project } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import { useReadingActivity } from '../../../__capabilities/playback/browser/player/useReadingActivity.js';

const Reader = props => { useReadingActivity({ workId: 'komga:book', ...props }); return null; };
const report = () => [...entries.values()].map(e => e.value).find(v => v.schema === 'reading.session');

it('a document says how many pages it has, once that is known and fits', () => {
  const view = render(<Reader page={90} pageCount={128} />);
  expect(report().progress).toEqual([expect.objectContaining({ kind: 'pages', current: 90, total: 128 })]);
  expect(validate({ version: 1, label: 'Reading', primary: true, ...report() })).toBe(true);
  for (const pageCount of [undefined, 0, 89]) {
    view.rerender(<Reader page={90} pageCount={pageCount} />);
    expect(report().progress[0]).not.toHaveProperty('total');
  }
});

it('an open document reports a whole, valid activity a remote can work from', () => {
  render(<Reader page={90} pageCount={128} open={{ title: 'August 2010', to: 91, label: 'Kaziranga', view: { zoom: 1, fit: 'page', layout: 'double' } }} />);
  const entry = { version: 1, label: 'Reading', primary: true, ...report() };
  expect(validate(entry)).toBe(true);
  expect(entry.payload.title).toBe('August 2010');
  expect(entry.progress[0]).toMatchObject({ current: 90, to: 91, total: 128, contentId: 'komga:book', label: 'Kaziranga' });
  const target = entry.contexts.find(c => c.schema === 'controlTarget').payload;
  expect(target.activityId).toBe(entry.id);
  expect(target.actions).toEqual(expect.arrayContaining(['turn', 'zoom', 'close', 'move']));
});

it('the pages around the open one are in the detailed view alone', () => {
  const nearby = [{ page: 90, picture: '/api/v1/t/90' }, { page: 91, picture: '/api/v1/t/91' }];
  render(<Reader page={90} pageCount={128} open={{ title: 'August 2010', to: 91, nearby, view: { zoom: 1, fit: 'page', layout: 'double' } }} />);
  const service = new DeviceActivityService();
  const lease = service.open({ deviceId: 'tv', connectionId: 'a', slot: 'browser', instanceId: 'page', generation: 1 });
  const { sample, ...entry } = report();
  const snapshot = service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [{ version: 1, label: 'Reading', primary: true, ...entry }] });
  const reader = { canView: () => true, canControl: () => true, canViewItem: () => true };
  expect(project(snapshot, reader, 'summary').activities[0].payload).not.toHaveProperty('nearby');
  expect(project(snapshot, reader, 'detail').activities[0].payload.nearby).toEqual(nearby);
});
