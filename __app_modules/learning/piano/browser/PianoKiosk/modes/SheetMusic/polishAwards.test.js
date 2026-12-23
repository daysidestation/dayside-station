import { describe, expect, it } from 'vitest';
import { POLISH_DIAMOND_COLOR, polishStone } from './polishAwards.js';

describe('polishStone', () => {
  it('is nothing until the piece holds the diamond', () => {
    expect(polishStone(null)).toBeNull();
    expect(polishStone(undefined)).toBeNull();
    expect(polishStone({})).toBeNull();
    expect(polishStone({ diamond: false })).toBeNull();
  });
  it('shows the diamond once earned', () => {
    expect(polishStone({ diamond: true })).toEqual({ kind: 'diamond', color: POLISH_DIAMOND_COLOR, label: 'Polish diamond' });
  });
  it('ignores the retired gem in an answer kept from an older server', () => {
    expect(polishStone({ gem: true, diamond: false })).toBeNull();
    expect(polishStone({ gem: true, diamond: true })?.kind).toBe('diamond');
  });
});
