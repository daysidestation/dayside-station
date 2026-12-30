import { it, expect } from 'vitest';
import { readPlaybackParams } from './urlParams.js';

it('reads the play a link asks for, and nothing else', () => {
  expect(readPlaybackParams('?play=plex:1&volume=0.5&view=history&from=phone')).toEqual({ play: 'plex:1', volume: '0.5' });
  expect(readPlaybackParams('')).toEqual({});
});
