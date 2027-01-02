import { describe, expect, it } from 'vitest';
import { offRefusal, switchOffers, switchRefusal } from './screenActions.js';
import { HouseApiError } from './houseApi.js';

describe('offRefusal', () => {
  it("says the station's own reason when Off answered 200 with ok:false", () => {
    const error = new HouseApiError('Still being switched on. Try again in a moment.', { status: 200, transient: false });
    expect(offRefusal(error, false)).toBe('Still being switched on. Try again in a moment.');
    expect(offRefusal(error, true)).toBe('Still being switched on. Try again in a moment.');
  });

  it('names a call in progress', () => {
    expect(offRefusal(new HouseApiError('busy', { status: 409, code: 'DEVICE_BUSY' }), false)).toBe('A video call is in progress there');
  });

  it('keeps the old words when the screen did not answer', () => {
    const error = new HouseApiError('HTTP 502', { status: 502, transient: true });
    expect(offRefusal(error, true)).toBe('Playback stopped; the screen is still on');
    expect(offRefusal(error, false)).toBe("The screen didn't answer");
  });
});


describe('switchOffers', () => {
  it('offers Off for a screen that is on, On for one that is off, and both when nobody can say', () => {
    expect(switchOffers([
      { id: 'tv', name: 'TV', state: 'on' },
      { id: 'screen', name: 'Tablet', state: 'off' },
      { id: 'wall', name: 'Wall', state: 'unknown' },
    ])).toEqual([
      { screen: { id: 'tv', name: 'TV' }, on: false },
      { screen: { id: 'screen', name: 'Tablet' }, on: true },
      { screen: { id: 'wall', name: 'Wall' }, on: true },
      { screen: { id: 'wall', name: 'Wall' }, on: false },
    ]);
  });

  it('offers nothing for a device without switches, or rows without an id', () => {
    expect(switchOffers(undefined)).toEqual([]);
    expect(switchOffers([{ name: 'No id', state: 'on' }])).toEqual([]);
  });
});

describe('switchRefusal', () => {
  it("shows the station's sentence for a refused switch", () => {
    expect(switchRefusal(new HouseApiError('Switched off meanwhile', { status: 200, code: 'SWITCHED_OFF' }))).toBe('Switched off meanwhile');
    expect(switchRefusal(new HouseApiError('Say on or off: nobody can tell whether Wall is on.', { status: 409, code: 'SCREEN_STATE_UNKNOWN' })))
      .toBe('Say on or off: nobody can tell whether Wall is on.');
  });

  it('keeps the plain words for a screen that did not answer', () => {
    expect(switchRefusal(new HouseApiError('HTTP 502', { status: 502 }))).toBe("The screen didn't answer");
  });
});
