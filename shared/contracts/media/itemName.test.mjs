import { describe, expect, it } from 'vitest';
import { containerName, itemName, ownTitle } from './itemName.mjs';

describe('itemName', () => {
  it('is the title, else the show or container, else nothing', () => {
    expect(itemName({ id: 'plex:1', title: ' Hook ' })).toBe('Hook');
    expect(itemName({ id: 'plex:1', title: null, parentTitle: 'Season 1', grandparentTitle: 'Harbor Lane' })).toBe('Harbor Lane');
    expect(itemName({ id: 'plex:1', title: '  ', parentTitle: 'Season 1' })).toBe('Season 1');
    expect(itemName({ id: 'plex:1', containerTitle: 'Evening list' })).toBe('Evening list');
    for (const row of [null, {}, { id: 'plex:1', title: null }]) expect(itemName(row)).toBeNull();
  });
  it('takes no id for a title', () => {
    expect(ownTitle({ contentId: 'plex:105', title: 'plex:105' })).toBeNull();
    expect(ownTitle({ id: 'plex:105', title: '105' })).toBeNull();
    expect(ownTitle({ id: 'plex:9', title: '2010' })).toBe('2010');
    expect(ownTitle({ id: 'query:hymns', title: 'hymns' })).toBe('hymns');
    expect(ownTitle({ title: '672645#672647' })).toBeNull();
  });
  it('says the album before the artist', () => {
    expect(containerName({ parentTitle: 'Blue', grandparentTitle: 'An Artist' })).toBe('Blue');
  });
});
