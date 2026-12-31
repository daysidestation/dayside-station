import { describe, expect, it, vi } from 'vitest';
import { NodePromiseDeadline } from '#adapters/scheduling/NodePromiseDeadline.mjs';
import { SourceReads } from './SourceReads.mjs';

const after = (ms, value) => new Promise((resolve) => { setTimeout(() => resolve(value), ms); });
const never = () => new Promise(() => {});
const reads = (limits) => new SourceReads({ deadline: new NodePromiseDeadline(), logger: {}, limits });

describe('a read that is there to play', () => {
  it('has the time of the build, unless whoever asks waits as long as it takes', async () => {
    const from = reads({ buildMs: 20, readMs: 10 });
    expect(await from.begin()('photos', () => after(60, 'all'), { whole: true })).toEqual({ reason: 'timeout' });
    const read = from.begin({ wholeMs: Infinity });
    expect(await read('photos', () => after(60, 'all'), { whole: true })).toEqual({ value: 'all' });
    // A title to look at keeps its limit.
    expect(await read('photos', () => after(60, 'all'))).toEqual({ reason: 'timeout' });
  });

  it('one that never ends holds up nobody else', async () => {
    const from = reads({ buildMs: 40, readsPerSource: 1 });
    void from.begin({ wholeMs: Infinity })('photos', never, { whole: true });
    expect(await from.begin()('photos', async () => 'a shelf')).toEqual({ value: 'a shelf' });
    expect(await from.begin({ wholeMs: Infinity })('photos', async () => 'a queue', { whole: true })).toEqual({ value: 'a queue' });
  });

  it('still reads only so many at once of one source', async () => {
    let active = 0; let most = 0;
    const work = vi.fn(async () => { active += 1; most = Math.max(most, active); await after(5); active -= 1; });
    const read = reads({ readsPerSource: 2 }).begin({ wholeMs: Infinity });
    await Promise.all(Array.from({ length: 6 }, () => read('plex', work, { whole: true })));
    expect([work.mock.calls.length, most]).toEqual([6, 2]);
  });
});
