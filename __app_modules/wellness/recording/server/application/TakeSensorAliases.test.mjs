import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createTakeSensorAliases, sanitizeSensorEvent } from './TakeSensorAliases.mjs';

const grant = {
  takeId: 't1', generation: 'g4', sourceIds: ['strap'],
  sources: [{ sourceId: 'strap', kind: 'heart-rate', alias: 'sensor-1' }],
};

const event = {
  sourceId: 'strap', kind: 'heart-rate', measuredAt: 1000,
  deviceId: 101, address: '00:00:00:00:00:01', label: 'synthetic label',
  profile: 'HR', dongleIndex: 1, inventory: ['HR', 'CAD'],
  values: { bpm: 121, beatCount: 5, sensorContact: true },
};

describe('take sensor aliases', () => {
  it('strips hardware identity and rejects an ungranted source', () => {
    expect(sanitizeSensorEvent(grant, event)).toEqual({
      takeId: 't1', generation: 'g4', alias: 'sensor-1',
      kind: 'heart-rate', measuredAt: 1000, values: { bpm: 121 },
    });
    expect(sanitizeSensorEvent(grant, { ...event, sourceId: 'other' })).toBeNull();
  });
});

it('keeps each alias stable after a grant reload and rotates for new takes and generations', () => {
  const routes = [{ sourceId: 'strap', kind: 'heart-rate' }];
  const acquiredGrant = (takeId, generation) => ({
    takeId, generation, sourceIds: ['strap'], sources: createTakeSensorAliases(routes, randomUUID),
  });
  const first = acquiredGrant('t1', 'g4');
  const reloaded = JSON.parse(JSON.stringify(first));
  const laterTake = acquiredGrant('t2', 'g4');
  const laterGeneration = acquiredGrant('t1', 'g5');
  const project = take => sanitizeSensorEvent(take, event).alias;
  expect(project(first)).toBe(project(reloaded));
  expect(new Set([project(first), project(laterTake), project(laterGeneration)]).size).toBe(3);
});

it('projects zero cadence without extras and rejects changed sensor kinds', () => {
  const bike = { ...grant, sources: [{ ...grant.sources[0], kind: 'cadence' }] };
  const cadence = { ...event, kind: 'cadence', values: { rpm: 0, power: 120, revolutions: 500 } };
  expect(sanitizeSensorEvent(bike, cadence)).toEqual({
    takeId: 't1', generation: 'g4', alias: 'sensor-1', kind: 'cadence', measuredAt: 1000, values: { rpm: 0 },
  });
  expect(sanitizeSensorEvent(grant, cadence)).toBeNull();
  expect(sanitizeSensorEvent(grant, { ...event, kind: 'power' })).toBeNull();
  expect(sanitizeSensorEvent(bike, { ...cadence, values: { rpm: -1 } })).toBeNull();
});

it.each([-1, '1000', Infinity, NaN, 10.5])('rejects an invalid measured timestamp of %s', measuredAt => {
  expect(sanitizeSensorEvent(grant, { ...event, measuredAt })).toBeNull();
});

it.each([null, '121', Infinity, NaN, 49, 231])('rejects an invalid heart rate of %s', bpm => {
  expect(sanitizeSensorEvent(grant, { ...event, values: { bpm } })).toBeNull();
});

it('rejects ambiguous, incomplete or missing alias assignments', () => {
  const otherSource = { sourceId: 'other', kind: 'cadence', alias: 'sensor-1' };
  for (const sources of [undefined, [...grant.sources, otherSource], [...grant.sources, ...grant.sources]]) {
    expect(sanitizeSensorEvent({ ...grant, sourceIds: ['strap', 'other'], sources }, event)).toBeNull();
  }
});
