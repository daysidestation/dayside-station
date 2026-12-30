import { describe, it, expect } from 'vitest';
import { coverageLine, reviewOutcome, refId, rowStatus, sourceOf } from "./reviewText.js";

describe('review text', () => {
  it.each([
    [{ specific: true }, 'passed'],
    [{}, 'No assessment'],
    [{ specific: false }, 'Try one more'],
    [{ worthIt: 'unsure', repeat: true }, 'did not pass'],
    [{ worthIt: 'no' }, 'did not pass'],
    [{ saw: '' }, 'did not pass'],
  ])('interprets the author’s own assessment %j', (changes, expected) => {
    const review = { followUpState: 'complete', followUp: { saw: 'A detail', worthIt: 'yes', ...changes } };
    expect(reviewOutcome(review)).toContain(expected);
    expect(reviewOutcome({ ...review, noReturn: true })).toContain('did not pass');
  });

  it('states the dates a source could be read for, or that it was not available', () => {
    expect(coverageLine({ source: 'calendar', from: '2025-08-10', to: '2025-11-02' })).toBe('calendar: 2025-08-10 to 2025-11-02');
    expect(coverageLine({ source: 'weight', from: '2025-09-01', to: '2025-09-01' })).toBe('weight: 2025-09-01');
    expect(coverageLine({ source: 'lastfm' })).toBe('lastfm: not available for this period');
    expect(coverageLine({ source: 'lastfm' })).not.toMatch(/nothing happened/i);
  });

  it('names the source of a ref', () => {
    expect(sourceOf({ context: 'lifelog', source: 'calendar', date: '2025-08-10' })).toBe('calendar');
    expect(sourceOf({ context: 'notes', date: '2025-08-10', key: 'n1' })).toBe('notes');
  });

  it('gives each ref one id', () => {
    expect(refId({ context: 'lifelog', source: 'calendar', date: '2025-08-10' }))
      .toBe(refId({ date: '2025-08-10', source: 'calendar', context: 'lifelog' }));
  });

  it('describes where a review stands', () => {
    expect(rowStatus({ status: 'draft', cursor: 2 })).toBe('Draft, step 2 of 4');
    expect(rowStatus({ status: 'sealed', followUpState: 'waiting', dueOn: '2026-07-01' })).toBe('Sealed. Follow-up opens on 2026-07-01');
    expect(rowStatus({ status: 'sealed', followUpState: 'due' })).toBe('Sealed. Follow-up is ready');
    expect(rowStatus({ status: 'sealed', followUpState: 'complete' })).toBe('Sealed. Follow-up answered');
  });
});
