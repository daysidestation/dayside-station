import { describe, it, expect } from 'vitest';
import { canPlayOn, deviceWords, resolvePlayDestination } from './playDestination.js';
import { destinationScreens } from '../search/DestinationList.jsx';
import { moveDestinations } from '../shell/MoveToMenu.jsx';
import { otherScreens } from '../cast/DispatchProgressTray.jsx';

// A device tells the household what it takes (the screen list's `capabilities`).
const reader = { id: 'browser:desk', type: 'browser' };
const words = { transport: [], queue: [], config: [], input: [], load: ['display'], reading: ['turn', 'close'] };

describe('canPlayOn: what a device says of itself', () => {
  it('one that only shows pages is offered for a document and for nothing that plays', () => {
    expect(canPlayOn(reader, 'document', words)).toBe(true);
    expect(canPlayOn(reader, 'video', words)).toBe(false);
    expect(canPlayOn(reader, 'audio', words)).toBe(false);
    expect(canPlayOn(reader, null, words)).toBe(false);
  });
  it('one that says nothing is still offered', () => {
    expect(canPlayOn({ id: 'tv' }, 'video', null)).toBe(true);
    expect(canPlayOn({ id: 'tv' }, 'video')).toBe(true);
  });
  it('one that cannot start plays over its page is still offered when it takes transport', () => {
    expect(canPlayOn({ id: 'tab' }, 'video', { ...words, transport: ['play'], load: [], reading: [] })).toBe(true);
    expect(canPlayOn({ id: 'tab' }, 'video', { ...words, transport: ['play'] })).toBe(true);
  });
  it('one that reads and also loads something to play is offered', () => {
    expect(canPlayOn({ id: 'tab' }, 'audio', { ...words, load: ['display', 'play'] })).toBe(true);
  });
});

describe('every list of places to play asks the device', () => {
  const desk = { id: 'desk', name: 'Desk', type: 'linux-pc', content_control: {} };
  const tv = { id: 'den-tv', name: 'Den TV', type: 'shield-tv', content_control: {} };
  const devices = [desk, tv];
  const screens = new Map([['fleet:desk', { id: 'fleet:desk', capabilities: words }]]);
  const ids = (list) => list.map((device) => device.id);

  it('finds the words by the device\'s place in the household list', () => {
    expect(deviceWords(desk, screens)).toBe(words);
    expect(deviceWords(tv, screens)).toBeNull();
    expect(deviceWords(tv, undefined)).toBeNull();
  });
  it('leaves it out of Plays on, Move to and Send elsewhere', () => {
    expect(ids(destinationScreens({ devices, item: { type: 'movie' }, screens }))).toEqual(['den-tv']);
    expect(ids(moveDestinations(devices, null, { kind: 'video', screens }))).toEqual(['den-tv']);
    expect(ids(otherScreens(devices, null, 'audio', screens))).toEqual(['den-tv']);
  });
  it('never follows a habit to it', () => {
    expect(resolvePlayDestination({ learnedIds: ['desk'], devices, kind: 'video', screens }).source).toBe('ask');
    expect(resolvePlayDestination({ learnedIds: ['desk'], devices, kind: 'document', screens }).targetIds).toEqual(['desk']);
  });
});
