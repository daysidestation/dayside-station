// A device worked through another id (`sourceId`) keeps its one name, wherever that id is what was picked.
import { describe, expect, it } from 'vitest';
import { AIM_UNKNOWN, destinationLabels, resolvePlayDestination } from './playDestination.js';
import { describeDestination } from '../search/DestinationControl.jsx';

const den = { id: 'den-tv', sourceId: 'browser:new', name: 'Den TV', type: 'browser' };

describe('a device worked through another id', () => {
  it.each([['aimed at', { aimIds: ['browser:new'] }], ['learned', { learnedIds: ['browser:new'] }]])('%s is named and found', (_how, by) => {
    const destination = resolvePlayDestination({ ...by, devices: [den], kind: 'video' });
    expect(destination).toMatchObject({ targetIds: ['browser:new'], devices: [den] });
    expect(destinationLabels(destination, { verb: 'Play' }).sentence).toBe('Play on Den TV');
  });
  it.each([['film', 'video'], ['song', 'audio'], ['document', 'document']])('a %s asks where while the chosen device is not among those read', (_what, kind) => {
    const destination = resolvePlayDestination({ aimIds: ['den-tv', 'office-tv'], learnedIds: ['den-tv'], devices: [den], kind });
    expect(destination).toBe(AIM_UNKNOWN);
    expect(destinationLabels(destination, { verb: 'Play' })).toEqual({ short: 'Play on…', sentence: 'Play on…' });
  });
  it('is named the same in the header, and is not taken for gone', () => {
    expect(describeDestination({ targetIds: ['browser:new'], devices: [den], settled: true })).toMatchObject({ label: 'Den TV', stale: false });
  });
});
