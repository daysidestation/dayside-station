import { describe, it, expect } from 'vitest';
import { presentedCredits, creditsShapeErrors } from './itemCredits.mjs';
import { validatePlayableItem } from './shapes.mjs';

describe('itemCredits', () => {
  it('takes the presented answer first, then the item it was loaded as', () => {
    expect(presentedCredits({ artist: 'Hymn 10' }, { artist: 'x', album: 'Hymns' })).toEqual({ artist: 'Hymn 10', album: 'Hymns' });
    expect(presentedCredits(null, { album: ' Hymns ' })).toEqual({ album: 'Hymns' });
    expect(presentedCredits({ artist: '' }, null)).toEqual({});
  });

  it('a PlayableItem may carry them, each a non-empty string', () => {
    expect(validatePlayableItem({ contentId: 'singalong:hymn/10', format: 'singalong', artist: 'Hymn 10', album: 'Hymns' }).valid).toBe(true);
    expect(creditsShapeErrors({ artist: 3 })).toEqual(['PlayableItem.artist: must be a non-empty string']);
    expect(validatePlayableItem({ contentId: 'a', format: 'audio', album: '' }).valid).toBe(false);
  });
});
