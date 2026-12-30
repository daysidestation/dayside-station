import { expect, it } from 'vitest';
import { groupDevices } from './deviceGroups.js';

const devices = [
  { id: 'browser:2', type: 'browser', name: 'Kitchen laptop' },
  { id: 'porch', type: 'speaker', name: 'Porch speaker' },
  { id: 'browser:me', type: 'browser', name: 'Mac', isLocal: true },
  { id: 'phone', type: 'phone', name: 'Phone' },
  { id: 'hall', type: 'android-tablet', name: 'Hall tablet' },
  { id: 'den', type: 'shield-tv', name: 'Den TV' },
];

it('groups devices by what they are, in one order', () => {
  expect(groupDevices(devices).map((g) => g.title)).toEqual(['TVs, tablets and computers', 'Speakers and headphones', 'This browser', 'Other phones and browsers']);
  expect(groupDevices(devices).map((g) => g.devices.map((d) => d.id))).toEqual([['den', 'hall'], ['porch'], ['browser:me'], ['phone', 'browser:2']]);
});

it('has no heading for an empty group', () => {
  expect(groupDevices(devices.slice(1, 2)).map((g) => g.title)).toEqual(['Speakers and headphones']);
});

it('keeps every device in its place whatever it reports', () => {
  const order = (state) => groupDevices([...devices].reverse().map((d) => ({ ...d, state, displayState: state }))).flatMap((g) => g.devices.map((d) => d.id));
  expect(order('off')).toEqual(order('playing'));
});
