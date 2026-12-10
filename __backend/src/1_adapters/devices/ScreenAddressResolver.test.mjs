import { describe, expect, it } from 'vitest';
import { ScreenAddressResolver } from './ScreenAddressResolver.mjs';

const SCREENS = [
  { id: 'kitchen-eink', route: '/api/eink/panel' },
  { id: 'living-room', route: '/screen/living-room' },
  { id: 'office', route: '/screen/office' },
  { id: 'portal', route: '/screen/portal' },
];

const SCREEN = { content_control: { provider: 'websocket' } };
const onScreen = (resolver, device) => resolver.resolve({ ...SCREEN, ...device });

describe('ScreenAddressResolver', () => {
  it('gives no screen to a device that renders none', () => {
    const resolver = new ScreenAddressResolver({ screens: SCREENS });
    const none = { path: null, name: null, source: 'none' };
    expect(resolver.resolve({ id: 'phone', content_control: { provider: 'phone-inbox' } })).toEqual(none);
    expect(resolver.resolve({ id: 'office-phone', content_control: { provider: 'phone-inbox' } })).toEqual(none);
    expect(resolver.resolve({ id: 'office-speaker' })).toEqual(none);
  });

  it('preserves configured paths and owns the living-room fallback', () => {
    const resolver = new ScreenAddressResolver();
    expect(resolver.resolve({ screenPath: '/screen/office' })).toEqual({ path: '/screen/office', name: 'office', source: 'configured' });
    expect(onScreen(resolver, {})).toEqual({ path: '/screen/living-room', name: 'living-room', source: 'default' });
  });

  it('fuzzy-matches the device id against known screens before defaulting', () => {
    const resolver = new ScreenAddressResolver({ screens: SCREENS });
    expect(onScreen(resolver, { id: 'office-tv' })).toEqual({ path: '/screen/office', name: 'office', source: 'fuzzy' });
    expect(onScreen(resolver, { id: 'livingroom-tv' })).toMatchObject({ path: '/screen/living-room', source: 'fuzzy' });
  });

  it('matches on the device location when the id says nothing', () => {
    const resolver = new ScreenAddressResolver({ screens: SCREENS });
    expect(onScreen(resolver, { id: 'tv-2', location: 'Living Room' })).toMatchObject({ path: '/screen/living-room', source: 'fuzzy' });
  });

  it('ignores e-ink screens, which route to an image endpoint', () => {
    const resolver = new ScreenAddressResolver({ screens: SCREENS });
    expect(onScreen(resolver, { id: 'kitchen-eink-tablet' })).toMatchObject({ path: '/screen/living-room', source: 'default' });
  });

  it('falls back to the default when nothing matches', () => {
    const resolver = new ScreenAddressResolver({ screens: SCREENS });
    expect(onScreen(resolver, { id: 'yellow-room-tablet', location: 'Yellow Room' }))
      .toEqual({ path: '/screen/living-room', name: 'living-room', source: 'default' });
  });

  it('prefers the longest match and refuses a tie between screens', () => {
    const resolver = new ScreenAddressResolver({
      screens: [{ id: 'room' }, { id: 'yellow-room' }, { id: 'den' }, { id: 'gym' }],
    });
    expect(onScreen(resolver, { id: 'yellow-room-tablet' })).toMatchObject({ path: '/screen/yellow-room', source: 'fuzzy' });
    expect(onScreen(resolver, { id: 'den-gym-tv' })).toMatchObject({ source: 'default' });
  });
});
