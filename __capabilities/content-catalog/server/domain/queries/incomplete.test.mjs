import { describe, expect, it } from 'vitest';
import { incompleteOf, withMore } from './incomplete.mjs';

const failed = (...reasons) => reasons.map((reason) => ({ type: 'open', id: 'shows:1', source: 'shows', reason }));

describe('what an answer lacks', () => {
  it('is counted by kind, and names nothing', () => {
    expect(incompleteOf({ failed: failed('unreachable', 'timeout', 'partial', 'timeout') })).toEqual({ late: 2, failed: 2 });
  });

  it('is nothing when what holds nothing said so, or nobody reads it', () => {
    expect(incompleteOf({ failed: failed('empty', 'unsupported') })).toBeNull();
    expect(incompleteOf({ failed: [] })).toBeNull();
  });

  it('is something when a fact it goes by could not be read, though nothing else failed', () => {
    expect(incompleteOf({ failed: [], pending: true })).toEqual({ failed: 1 });
    expect(incompleteOf({ failed: failed('timeout'), pending: true })).toEqual({ late: 1 });
  });

  it('adds what was found later', () => {
    expect(withMore({ failed: 1 }, { late: 2, failed: 1 })).toEqual({ late: 2, failed: 2 });
    expect(withMore(null, { late: 0, failed: 0 })).toBeNull();
    expect(withMore(null, { late: 1, failed: 0 })).toEqual({ late: 1 });
  });
});
