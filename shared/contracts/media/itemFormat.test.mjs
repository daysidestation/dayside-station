import { describe, expect, it } from 'vitest';
import { formatOf } from './itemFormat.mjs';

describe('formatOf', () => {
  it.each([
    ['its own format', { format: 'audio', type: 'game' }, 'audio'],
    ['a game by its type', { type: 'game' }, 'game'],
    ['a game by its catalog type', { metadata: { type: 'game' } }, 'game'],
    ['video, for one that says nothing', {}, 'video'],
    ['video, for no item', null, 'video'],
  ])('%s', (_name, item, format) => expect(formatOf(item)).toBe(format));
});
