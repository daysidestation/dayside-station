import { beforeEach, describe, expect, it } from 'vitest';
import { DeviceScreens } from './DeviceScreens.mjs';

let screens;
beforeEach(() => { screens = new DeviceScreens({ list: () => [{ deviceId: 'den', screens: [
  { id: 'tv', name: 'TV', page: 'den', display: 'tv' }, { id: 'desk', name: 'Desk', page: 'den-desk', display: null }] }] }); });

describe('DeviceScreens', () => {
  it('leaves a device with one page alone', () => {
    expect([screens.deviceOf('hall'), screens.addressOf('hall'), screens.pageOf('hall'), screens.mainOf('hall')]).toEqual(['hall', 'hall', 'hall', null]);
    expect(screens.heardAs('hall')).toEqual(['hall']);
    expect(screens.deviceOf(undefined)).toBeUndefined();
  });

  it.each(['den', 'den-desk', 'den~tv', 'den~desk'])('knows the device of %s', id => expect(screens.deviceOf(id)).toBe('den'));

  it('sends to the main screen, and to a named one', () => {
    screens.setMain('den~tv');
    expect(screens.pageOf('den')).toBe('den');
    screens.setMain('den~desk');
    expect(screens.pageOf('den')).toBe('den-desk');
    expect(screens.pageOf('den~tv')).toBe('den');
  });

  it('hears the device only through its main screen', () => {
    screens.setMain('den~tv');
    expect([screens.heardAs('den'), screens.heardAs('den-desk')]).toEqual([['den~tv', 'den'], ['den~desk']]);
    screens.setMain('den~desk');
    expect([screens.heardAs('den'), screens.heardAs('den-desk')]).toEqual([['den~tv'], ['den~desk', 'den']]);
  });

  it('hears nothing for the device while something moves', () => {
    screens.setMain('den~tv');
    screens.hold('den');
    expect([screens.heardAs('den'), screens.heardAs('den-desk')]).toEqual([['den~tv'], ['den~desk']]);
    screens.release('den');
    expect(screens.heardAs('den')).toEqual(['den~tv', 'den']);
  });

  it('tells an address from what is shown outside', () => {
    expect(['den~tv', 'den', 'den-desk', 'hall~tv'].map(id => screens.isInside(id))).toEqual([true, false, false, false]);
  });
});
