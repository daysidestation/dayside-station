import { describe, expect, it } from 'vitest';
import { gameStartFailure } from './gameStartFailures.mjs';

describe('why a game did not start', () => {
  it.each(['NO_COPY', 'ROM_REFUSED', 'SAVE_UNREADABLE', 'CORE_FAILED'])('%s has words', (code) => {
    expect(gameStartFailure(code)).toEqual({ title: expect.stringMatching(/\w/), detail: expect.stringMatching(/\w/) });
  });
  it('knows no other code', () => {
    for (const code of ['OTHER', 'toString', '', null, undefined, ['NO_COPY'], { toString: () => 'NO_COPY' }]) expect(gameStartFailure(code)).toBeNull();
  });
});
