import { describe, expect, it } from 'vitest';
import { hasInitialScreenAction, resolveScreenAppPath } from './screenAppPath.js';

const hasApp = (id) => id === 'party-games' || id === 'weekly-review';

describe('resolveScreenAppPath', () => {
  it('splits a nested screen app route into its canonical app and app path', () => {
    expect(resolveScreenAppPath(
      '/screens/living-room/party-games/charades',
      hasApp,
      { 'party-games': { app: 'party-games' } },
    )).toEqual({
      appId: 'party-games',
      appPath: 'charades',
      menuId: 'party-games/charades',
    });
  });

  it('supports the singular screen prefix and apps without a nested path', () => {
    expect(resolveScreenAppPath('/screen/kitchen/weekly-review', hasApp)).toEqual({
      appId: 'weekly-review',
      appPath: null,
      menuId: 'weekly-review',
    });
  });

  it('allows a screen config route to expose or alias an app', () => {
    expect(resolveScreenAppPath(
      '/screens/living-room/party/charades',
      hasApp,
      { party: { app: 'party-games' } },
    )).toEqual({
      appId: 'party-games',
      appPath: 'charades',
      menuId: 'party-games/charades',
    });
  });

  it('maps an exact scoped route to a fixed app path', () => {
    const routes = {
      'menu-a/charades': { app: 'party-games', appPath: 'charades:menu-a' },
      'menu-a/charades/test': { app: 'party-games', appPath: 'charades:menu-a?history=disabled' },
    };
    expect(resolveScreenAppPath('/screens/living-room/menu-a/charades', hasApp, routes)).toMatchObject({
      appId: 'party-games', appPath: 'charades:menu-a', menuId: 'party-games/charades:menu-a',
    });
    expect(resolveScreenAppPath('/screens/living-room/menu-a/charades/test', hasApp, routes)).toMatchObject({
      appId: 'party-games', appPath: 'charades:menu-a?history=disabled', menuId: 'party-games/charades:menu-a?history=disabled',
    });
  });

  it('does not claim an unregistered menu suffix', () => {
    expect(resolveScreenAppPath('/screens/living-room/menu-a', hasApp)).toBeNull();
  });

  it('does not expose a nested app route on an unconfigured screen', () => {
    expect(resolveScreenAppPath('/screens/office/party-games/charades', hasApp)).toBeNull();
  });
});

describe('hasInitialScreenAction', () => {
  it('recognizes path deep links and query autoplay without claiming a bare screen', () => {
    expect(hasInitialScreenAction('/screens/living-room/party-games/charades')).toBe(true);
    expect(hasInitialScreenAction('/screens/living-room', '?queue=plex%3A1')).toBe(true);
    expect(hasInitialScreenAction('/screens/living-room')).toBe(false);
  });
});

it('takes route persistence from the screen config, else keeps only an app return target', async () => {
  const {preservesScreenPath}=await import('./screenAppPath.js');
  const nested={'menu-a/charades':{app:'party-games',appPath:'charades:menu-a'}};
  expect(preservesScreenPath('menu-a',nested)).toBe(true);
  expect(preservesScreenPath('menu-a',{...nested,'menu-a':{persistPath:false}})).toBe(false);
  expect(preservesScreenPath('menu-a',{})).toBe(false);
  expect(preservesScreenPath('meeting',{meeting:{persistPath:true}})).toBe(true);
  expect(preservesScreenPath('meeting',{})).toBe(false);
});

describe('appRouteReturnPath (the host supplies where an app route returns to)', () => {
  const routes = { 'menu-a/app-x': { app: 'party-games', appPath: 'game:x' }, 'menu-a/app-x/test': { app: 'party-games', appPath: 'game:x?history=disabled' }, 'party-games': { app: 'party-games' } };
  it('returns a nested configured app route to the nearest enclosing route that is not an app', async () => {
    const { appRouteReturnPath } = await import('./screenAppPath.js');
    expect(appRouteReturnPath('/screens/room-a/menu-a/app-x', hasApp, routes)).toBe('/screens/room-a/menu-a');
    expect(appRouteReturnPath('/screens/room-a/menu-a/app-x/test', hasApp, routes)).toBe('/screens/room-a/menu-a');
  });
  it('returns an app opened by its own route to the screen root', async () => {
    const { appRouteReturnPath } = await import('./screenAppPath.js');
    expect(appRouteReturnPath('/screens/room-a/party-games/game:x', hasApp, routes)).toBe('/screens/room-a');
    expect(appRouteReturnPath('/screen/room-a/weekly-review', hasApp, routes)).toBe('/screen/room-a');
    expect(appRouteReturnPath('/tv', hasApp, routes)).toBeNull();
  });
});
