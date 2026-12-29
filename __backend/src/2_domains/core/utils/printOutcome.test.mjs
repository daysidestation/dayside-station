import { describe, it, expect } from 'vitest';
import { readPrintOutcome } from './printOutcome.mjs';

describe('AUD10: readPrintOutcome keeps dispatch and confirmation apart', () => {
  it('verified: dispatched and confirmed', () => {
    expect(readPrintOutcome({ dispatched: true, verified: true, verification: 'verified' }))
      .toEqual({ printed: true, dispatched: true, confirmed: true, faulted: false });
  });

  it('no answer after dispatch: dispatched, not confirmed', () => {
    expect(readPrintOutcome({ dispatched: true, verified: false, verification: 'unreadable' }))
      .toEqual({ printed: true, dispatched: true, confirmed: false, faulted: false });
  });

  it('a reported fault: dispatched, not printed, not confirmed', () => {
    expect(readPrintOutcome({ dispatched: true, verified: false, verification: 'faulted', faults: ['cover_open'] }))
      .toEqual({ printed: false, dispatched: true, confirmed: false, faulted: true });
  });

  it('never dispatched: nothing is claimed', () => {
    expect(readPrintOutcome({ dispatched: false, verified: false, verification: 'unreadable' }))
      .toEqual({ printed: false, dispatched: false, confirmed: false, faulted: false });
    expect(readPrintOutcome(false)).toEqual({ printed: false, dispatched: false, confirmed: false, faulted: false });
    expect(readPrintOutcome(undefined)).toEqual({ printed: false, dispatched: false, confirmed: false, faulted: false });
  });

  it('a bare true stays printed and confirmed', () => {
    expect(readPrintOutcome(true)).toEqual({ printed: true, dispatched: true, confirmed: true, faulted: false });
  });
});
