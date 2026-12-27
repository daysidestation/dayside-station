import { expect, it, vi } from 'vitest';
import { loadDeviceActivityRollout } from '../../../__backend/src/5_composition/modules/deviceActivityRollout.mjs';

const record = { version: 1, publishers: ['tv'], readers: ['viewer'] };
function load(value, read = vi.fn(() => ({ found: true, value })), logger = {}) {
  return loadDeviceActivityRollout({
    configService: { getDefaultHouseholdId: () => 'test' },
    dataService: { household: { readStrictEntry: read } },
    logger
  });
}
function decisions(policy) {
  return [policy.canRead('test', 'viewer'), policy.canPublish('test', 'tv')];
}
it('pins independent identities to one household', () => {
  const p = load(record);
  expect(decisions(p)).toEqual([true, true]);
  expect(p.canPublish('test','viewer')).toBe(false);
  expect(p.canRead('test','tv')).toBe(false);
  expect(p.canRead('other','viewer')).toBe(false);
  expect(p.canPublish('test','fleet:tv')).toBe(false);
});
it.each([null, {}, {...record,version:2},
  {...record,publishers:'tv'}, {...record,enabled:true}])('fails closed for invalid input', value => {
  expect(decisions(load(value))).toEqual([false, false]);
});
it('leaves out a wrong ID and keeps the others', () => {
  const logger = { warn: vi.fn() };
  const policy = load({ version: 1, publishers: ['tv', 'browser:den', null], readers: ['*', 'viewer'] }, undefined, logger);
  expect(decisions(policy)).toEqual([true, true]);
  expect(policy.canPublish('test', 'browser:den')).toBe(false);
  expect(policy.canRead('test', '*')).toBe(false);
  expect(logger.warn.mock.calls.map(([event, data]) => [event, data.role, data.id])).toEqual([
    ['device-activity.rollout.entry-ignored', 'publishers', 'browser:den'],
    ['device-activity.rollout.entry-ignored', 'publishers', 'null'],
    ['device-activity.rollout.entry-ignored', 'readers', '*']]);
});
it('keeps both roles disabled when the default household or record is missing', () => {
  const read = vi.fn(() => ({found:true,value:record}));
  const policy = loadDeviceActivityRollout({
    configService:{getDefaultHouseholdId:()=>undefined},
    dataService:{household:{readStrictEntry:read}},
  });
  expect(read).not.toHaveBeenCalled();
  expect(decisions(policy)).toEqual([false,false]);
  expect(decisions(load(null,()=>({found:false,value:record})))).toEqual([false,false]);
});
it('unavailable storage disables both roles', () => {
  const logger = {warn: vi.fn()};
  const policy = load(null, () => { throw Error('private failure'); }, logger);
  expect(decisions(policy)).toEqual([false, false]);
  expect(logger.warn.mock.calls).toEqual([['device-activity.rollout.invalid']]);
});
it('a restart replaces membership', () => {
  const value = structuredClone(record);
  const first = load(value);
  value.publishers.length = value.readers.length = 0;
  expect(decisions(first)).toEqual([true, true]);
  expect(decisions(load(value))).toEqual([false, false]);
});
