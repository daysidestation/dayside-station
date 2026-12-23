import { describe, expect, it } from 'vitest';
import { findCollection } from './FitnessMenu.jsx';

const menu = [
  { id: ['a', 'b', 'c'], name: 'All' },
  { id: 'a', name: 'Strength' },
  { id: 7, name: 'Cardio' },
  { id: ['a', 'b'], name: 'Favorites' },
];
const chosen = (selection) => findCollection(menu, selection)?.name;

describe('the menu entry for a selection', () => {
  it('is the entry itself, not a group that also holds it', () => {
    expect(chosen('a')).toBe('Strength');
    expect(chosen('7')).toBe('Cardio');
    expect(chosen(['b', 'a'])).toBe('Favorites');
    expect(chosen(['a', 'b', 'c'])).toBe('All');
  });

  it('is a group when nothing else holds it, or nothing', () => {
    expect(chosen('c')).toBe('All');
    expect(chosen('z')).toBeUndefined();
  });
});
