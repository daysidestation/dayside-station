import { afterEach, describe, expect, it } from 'vitest';
import { IconBrowser, IconDeviceMobile } from '@tabler/icons-react';
import { thisPage } from './thisPage.js';

afterEach(() => { delete window.dayside; });

describe('thisPage', () => {
  it('is "This browser" on a web page', () => {
    expect(thisPage()).toEqual({ name: 'This browser', here: 'in this browser', Icon: IconBrowser });
  });

  it('is "This phone" inside the phone app', () => {
    window.dayside = { deviceId: 'phone' };
    expect(thisPage()).toEqual({ name: 'This phone', here: 'on this phone', Icon: IconDeviceMobile });
  });

  it('is "This browser" on another device that runs the app: only the phone is a phone', () => {
    window.dayside = { deviceId: 'tablet' };
    expect(thisPage().name).toBe('This browser');
  });
});
