import { describe, it, expect } from 'vitest';
import { withPlace, guessShortName } from './continuePlace.mjs';

const places = {
  'fleet:office-tv': { id: 'fleet:office-tv', name: 'Office Screen', shortName: 'Office', preposition: 'in' },
  'browser:old': { id: 'fleet:office-tv', name: 'Office Screen', shortName: 'Office', preposition: 'in' },
  'fleet:yellow-room-tablet': { id: 'fleet:yellow-room-tablet', name: 'Piano Tablet', shortName: 'Piano', preposition: 'on' },
  'fleet:den-tv': { id: 'fleet:den-tv', name: 'Den TV' },
  'fleet:phone': { id: 'fleet:phone', name: 'Phone' },
};
const row = { contentId: 'plex:100', playContentId: 'plex:101', title: 'A book' };

describe('withPlace', () => {
  it('names the device the item last played on, with its short name and preposition', () => {
    expect(withPlace(row, { lastDevice: 'fleet:office-tv', places, askingIds: ['fleet:phone'] }).device)
      .toEqual({ id: 'fleet:office-tv', name: 'Office Screen', shortName: 'Office', preposition: 'in' });
  });
  it('a merged duplicate id is its screen', () => {
    expect(withPlace(row, { lastDevice: 'browser:old', places }).device.id).toBe('fleet:office-tv');
  });
  it('guesses the short name and says "on" when none is configured', () => {
    expect(withPlace(row, { lastDevice: 'fleet:den-tv', places }).device).toEqual({ id: 'fleet:den-tv', name: 'Den TV', shortName: 'Den', preposition: 'on' });
  });
  it('leaves the row alone when it last played on the asking device, an unknown one, or none', () => {
    expect(withPlace(row, { lastDevice: 'fleet:phone', places, askingIds: ['fleet:phone'] })).toBe(row);
    expect(withPlace(row, { lastDevice: 'browser:nobody', places })).toBe(row);
    expect(withPlace(row, { lastDevice: null, places })).toBe(row);
  });
  it('deviceState: playing or paused when that device has the item now, idle when not, absent when unknown', () => {
    const at = (state, contentId = 'plex:101', deviceId = 'fleet:office-tv') => withPlace(row, {
      lastDevice: 'fleet:office-tv', places, live: { known: true, list: [{ deviceId, contentId, state }] },
    }).deviceState;
    expect(at('playing')).toBe('playing');
    expect(at('buffering')).toBe('playing');
    expect(at('paused')).toBe('paused');
    expect(at('paused', 'plex:100')).toBe('paused');
    expect(at('playing', 'plex:999')).toBe('idle');
    expect(at('playing', 'plex:101', 'fleet:den-tv')).toBe('idle');
    expect(withPlace(row, { lastDevice: 'fleet:office-tv', places, live: { known: false, list: [] } })).not.toHaveProperty('deviceState');
  });
  it('guessShortName drops Screen, TV and Display', () => {
    expect(guessShortName('Living Room TV')).toBe('Living Room');
    expect(guessShortName('Screen')).toBe('Screen');
  });
});
