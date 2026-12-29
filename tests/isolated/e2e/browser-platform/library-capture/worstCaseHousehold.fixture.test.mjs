import { describe, expect, it } from 'vitest';
import { LONG_TITLE, artBody } from './worstCaseHousehold.fixture.mjs';

describe('the sample household', () => {
  it('holds a title of exactly 90 characters', () => {
    expect(LONG_TITLE).toHaveLength(90);
  });

  it('serves covers of three natural shapes', () => {
    expect(artBody('poster-0.svg')).toMatch(/width="400" height="600"/);
    expect(artBody('wide-1.svg')).toMatch(/width="640" height="360"/);
    expect(artBody('square-2.svg')).toMatch(/width="500" height="500"/);
  });
});
