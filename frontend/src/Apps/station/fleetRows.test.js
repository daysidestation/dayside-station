import { expect, it } from 'vitest';
import { fleetRows } from './fleetRows.js';

it('keeps reporting separate from playback', () => {
  const devices = [
    { id: 'a', name: 'Den', connection: { state: 'unknown' }, now: { title: 'Fitness' } },
    { id: 'b', name: 'Desk', connection: { state: 'not-heard', lastSeenAt: '2026-12-01T00:00:00Z' } },
    { id: 'c', name: 'Camera' },
  ];
  expect(fleetRows(devices).find(d => d.id === 'a')).toMatchObject({ status: 'unknown', activity: 'Fitness' });
  expect(fleetRows(devices, { status: 'not-heard' }).map(d => d.id)).toEqual(['b']);
  expect(fleetRows(devices, { query: ' CAMERA ' })[0].status).toBe('unknown');
});

it('sorts within device groups and treats unrecognized reports as unknown', () => {
  const devices = [
    { id: 'a', name: 'Alpha', type: 'speaker', connection: { state: 'stale' } },
    { id: 'b', name: 'Zoo', type: 'phone', connection: { state: 'asleep' } },
    { id: 'c', name: 'Desk', type: 'linux-pc', connection: { state: 'connected' } },
  ];
  expect(fleetRows(devices).map(row => row.status)).toEqual(['connected', 'asleep', 'unknown']);
  expect(fleetRows(devices, { status: 'unknown' }).map(row => row.id)).toEqual(['a']);
});

it('keeps physical screen names searchable on one device', () => {
  const row = { id:'desk', name:'Office', type:'linux-pc', screens:[{name:'Side panel'}] }
  expect(fleetRows([row], {query:'side'}).map(r => r.screenNames)).toEqual([['Side panel']])
})

it('groups displays with existing screen types and omits unnamed physical screens', () => {
  const [row] = fleetRows([{ id: 'hall', type: 'display', screens: [{}, { name: ' ' }, { name: ' Main ' }] }]);
  expect(row).toMatchObject({ kind: 'screen', screenNames: ['Main'] });
});
