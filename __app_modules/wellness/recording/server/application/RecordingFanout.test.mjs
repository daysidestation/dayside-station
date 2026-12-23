import { describe, expect, it, vi } from 'vitest';
import { createRecordingFanout, fanoutRecordingEvent } from './RecordingFanout.mjs';

const identity = { instanceId: 'demo', generation: 'current', takeId: 'take', participantId: 'popeye' };
const grant = {
  ...identity, state: 'recording', expiresAt: 20_000,
  acquisition: { status: 'acquired' }, sourceIds: ['strap', 'bike'],
  sources: [
    { sourceId: 'strap', kind: 'heart-rate', alias: 'sensor-strap' },
    { sourceId: 'bike', kind: 'cadence', alias: 'sensor-bike' },
  ],
};
const heartRate = {
  generation: 'current', takeId: 'take', alias: 'sensor-strap',
  kind: 'heart-rate', measuredAt: 10_000, values: { bpm: 153 },
};
const cadence = {
  ...heartRate, alias: 'sensor-bike', kind: 'cadence', values: { rpm: 92 },
};
const discarded = { delivered: 0, discarded: 1, homeDelivered: 0 };

describe('recording fanout', () => {
  it.each([
    [heartRate, 254, 255, { bpm: 153 }],
    [cadence, 65_534, 65_535, { rpm: 92 }],
  ])('keeps %s progression across counter wrap and expiry', async (event, beforeWrap, skipped, metrics) => {
    let time = 10_000;
    const fanout = createRecordingFanout({
      now: () => time, isDisplayAttached: () => true, scheduleSampleExpiry: () => () => {},
    });
    const record = counter => fanout.accept({ ...event, measuredAt: time }, grant, { binding: 0, counter });
    expect((await record(beforeWrap)).delivered).toBe(1);
    expect((await record(0)).delivered).toBe(1);
    time += 250;
    expect(await record(skipped)).toEqual(discarded);
    expect(await record(0)).toEqual(discarded);
    expect(fanout.readRecordingMetrics(identity)).toEqual(metrics);
    time += 4_000;
    expect(fanout.readRecordingMetrics(identity)).toEqual({});
    expect(await record(0)).toEqual(discarded);
    expect((await record(1)).delivered).toBe(1);
  });

  it('cancels a replaced sample expiry and removes the current sample on expiry', async () => {
    const expirations = [];
    let time = 10_000;
    const fanout = createRecordingFanout({
      now: () => time, isDisplayAttached: () => true,
      scheduleSampleExpiry(expire, afterMs) {
        const cancel = vi.fn();
        expirations.push({ expire, afterMs, cancel });
        return cancel;
      },
    });
    expect((await fanout.accept(heartRate, grant)).delivered).toBe(1);
    time += 100;
    expect((await fanout.accept({ ...heartRate, measuredAt: time }, grant)).delivered).toBe(1);
    expect(expirations[0].cancel).toHaveBeenCalledOnce();
    expect(expirations[1].afterMs).toBe(4_000);
    expirations[1].expire();
    expect(fanout.readRecordingMetrics(identity)).toEqual({});
  });

  it('delivers a real-reading fixture only to Popeye demo and never home', async () => {
    const home = [];
    const demo = [];
    const bus = {
      now: () => 10_000,
      publishHome: event => home.push(event),
      publishToTake(target, event) { demo.push({ ...target, ...event }); return true; },
    };
    expect(await fanoutRecordingEvent(heartRate, grant, bus)).toEqual({ delivered: 1, discarded: 0, homeDelivered: 0 });
    expect(home).toEqual([]);
    expect(demo).toEqual([{ ...identity, ...heartRate }]);
  });

  it.each([
    ['wrong generation', { ...heartRate, generation: 'previous' }, grant],
    ['wrong take', { ...heartRate, takeId: 'other' }, grant],
    ['unknown alias', { ...heartRate, alias: 'sensor-other' }, grant],
    ['wrong kind', { ...cadence, alias: 'sensor-strap' }, grant],
    ['extra raw fields', { ...heartRate, values: { bpm: 153, serial: 'fixture' } }, grant],
    ['expired lease', heartRate, { ...grant, expiresAt: 10_000 }],
    ['before recording', heartRate, { ...grant, state: 'armed' }],
    ['missing participant', heartRate, { ...grant, participantId: undefined }],
    ['stale', { ...heartRate, measuredAt: 5_000 }, grant],
    ['future', { ...heartRate, measuredAt: 10_001 }, grant],
  ])('discards %s before publication', async (_description, event, current) => {
    const publications = [];
    const bus = { now: () => 10_000, publishToTake: (...args) => publications.push(args) };
    expect(await fanoutRecordingEvent(event, current, bus)).toEqual(discarded);
    expect(publications).toEqual([]);
  });

  it('keeps the newer reading when another receiver delivers an older sample for the same alias', async () => {
    const fanout = createRecordingFanout({
      now: () => 10_100, isDisplayAttached: () => true, scheduleSampleExpiry: () => () => {},
    });
    expect((await fanout.accept({ ...heartRate, measuredAt: 10_100, values: { bpm: 167 } }, grant)).delivered).toBe(1);
    expect(await fanout.accept(heartRate, grant, { binding: 0, counter: 1 })).toEqual(discarded);
    expect(fanout.readRecordingMetrics(identity)).toEqual({ bpm: 167 });
  });

  it('holds only current measurements for the attached Popeye identity', async () => {
    let time = 10_000;
    let attached = false;
    const fanout = createRecordingFanout({
      now: () => time,
      scheduleSampleExpiry: () => () => {},
      isDisplayAttached: target => attached && Object.keys(identity).every(key => target[key] === identity[key]),
    });
    expect(await fanout.accept(heartRate, grant)).toEqual(discarded);
    attached = true;
    expect((await fanout.accept(heartRate, grant)).delivered).toBe(1);
    expect((await fanout.accept(cadence, grant)).delivered).toBe(1);
    expect(await fanout.accept(heartRate, grant)).toEqual(discarded);
    expect(await fanout.accept({ ...heartRate, measuredAt: 9_999 }, grant)).toEqual(discarded);
    time += 5;
    expect(await fanout.accept({ ...heartRate, measuredAt: time }, grant)).toEqual(discarded);
    expect(fanout.readRecordingMetrics({ ...identity, generation: 'wrong' })).toEqual({});
    expect(fanout.readRecordingMetrics(identity)).toEqual({ bpm: 153, rpm: 92 });
    time += 4_000;
    expect(fanout.readRecordingMetrics(identity)).toEqual({});
    attached = false;
    expect(await fanout.accept({ ...cadence, measuredAt: time }, grant)).toEqual(discarded);
    expect(fanout.readRecordingMetrics(identity)).toEqual({});
  });
});
