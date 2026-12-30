// A device worked through another id (`sourceId`) keeps its one name, wherever that id is what was picked.
import { describe, expect, it } from 'vitest';
import { destinationLabels, resolvePlayDestination } from './playDestination.js';
import { describeDestination } from '../search/DestinationControl.jsx';

const den = { id: 'den-tv', sourceId: 'browser:new', name: 'Den TV', type: 'browser' };

describe('a device worked through another id', () => {
  it.each([['aimed at', { aimIds: ['browser:new'] }], ['learned', { learnedIds: ['browser:new'] }]])('%s is named and found', (_how, by) => {
    const destination = resolvePlayDestination({ ...by, devices: [den], kind: 'video' });
    expect(destination).toMatchObject({ targetIds: ['browser:new'], devices: [den] });
    expect(destinationLabels(destination).sentence).toBe('Play on Den TV');
  });
  it('is named the same in the header, and is not taken for gone', () => {
    expect(describeDestination({ targetIds: ['browser:new'], devices: [den], settled: true })).toMatchObject({ label: 'Den TV', stale: false });
  });
});
