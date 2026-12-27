// @vitest-environment dayside-dom
import React from 'react';
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { entries } from '../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { validate } from '../../../shared/contracts/device-activity/registry.mjs';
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
