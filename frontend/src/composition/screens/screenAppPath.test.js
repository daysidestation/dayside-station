import { describe, expect, it } from 'vitest';
import { hasInitialScreenAction, resolveScreenAppPath } from './screenAppPath.js';

const hasApp = (id) => id === 'app-z' || id === 'weekly-review';

describe('resolveScreenAppPath', () => {
  it('splits a nested screen app route into its canonical app and app path', () => {
    expect(resolveScreenAppPath(
      '/screens/living-room/app-z/game-a',
      hasApp,
      { 'app-z': { app: 'app-z' } },
    )).toEqual({
      appId: 'app-z',
      appPath: 'game-a',
      menuId: 'app-z/game-a',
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
      '/screens/living-room/alias-z/game-a',
      hasApp,
      { 'alias-z': { app: 'app-z' } },
    )).toEqual({
      appId: 'app-z',
      appPath: 'game-a',
      menuId: 'app-z/game-a',
    });
  });

  it('maps an exact scoped route to a fixed app path', () => {
    const routes = {
      'menu-a/game-a': { app: 'app-z', appPath: 'game-a:menu-a' },
      'menu-a/game-a/test': { app: 'app-z', appPath: 'game-a:menu-a?history=disabled' },
    };
    expect(resolveScreenAppPath('/screens/living-room/menu-a/game-a', hasApp, routes)).toMatchObject({
      appId: 'app-z', appPath: 'game-a:menu-a', menuId: 'app-z/game-a:menu-a',
    });
    expect(resolveScreenAppPath('/screens/living-room/menu-a/game-a/test', hasApp, routes)).toMatchObject({
      appId: 'app-z', appPath: 'game-a:menu-a?history=disabled', menuId: 'app-z/game-a:menu-a?history=disabled',
    });
  });

  it('does not claim an unregistered menu suffix', () => {
    expect(resolveScreenAppPath('/screens/living-room/menu-a', hasApp)).toBeNull();
  });

  it('does not expose a nested app route on an unconfigured screen', () => {
    expect(resolveScreenAppPath('/screens/office/app-z/game-a', hasApp)).toBeNull();
  });
});

describe('hasInitialScreenAction', () => {
  it('recognizes path deep links and query autoplay without claiming a bare screen', () => {
    expect(hasInitialScreenAction('/screens/living-room/app-z/game-a')).toBe(true);
    expect(hasInitialScreenAction('/screens/living-room', '?queue=plex%3A1')).toBe(true);
    expect(hasInitialScreenAction('/screens/living-room')).toBe(false);
  });
});

it('takes route persistence from the screen config, else keeps only an app return target', async () => {
  const {preservesScreenPath}=await import('./screenAppPath.js');
  const nested={'menu-a/game-a':{app:'app-z',appPath:'game-a:menu-a'}};
  expect(preservesScreenPath('menu-a',nested)).toBe(true);
  expect(preservesScreenPath('menu-a',{...nested,'menu-a':{persistPath:false}})).toBe(false);
  expect(preservesScreenPath('menu-a',{})).toBe(false);
  expect(preservesScreenPath('meeting',{meeting:{persistPath:true}})).toBe(true);
  expect(preservesScreenPath('meeting',{})).toBe(false);
});

describe('appRouteReturnPath (the host supplies where an app route returns to)', () => {
  const routes = { 'menu-a/app-x': { app: 'app-z', appPath: 'game:x' }, 'menu-a/app-x/test': { app: 'app-z', appPath: 'game:x?history=disabled' }, 'app-z': { app: 'app-z' } };
  it('returns a nested configured app route to the nearest enclosing route that is not an app', async () => {
    const { appRouteReturnPath } = await import('./screenAppPath.js');
    expect(appRouteReturnPath('/screens/room-a/menu-a/app-x', hasApp, routes)).toBe('/screens/room-a/menu-a');
    expect(appRouteReturnPath('/screens/room-a/menu-a/app-x/test', hasApp, routes)).toBe('/screens/room-a/menu-a');
  });
  it('returns an app opened by its own route to the screen root', async () => {
    const { appRouteReturnPath } = await import('./screenAppPath.js');
    expect(appRouteReturnPath('/screens/room-a/app-z/game:x', hasApp, routes)).toBe('/screens/room-a');
    expect(appRouteReturnPath('/screen/room-a/weekly-review', hasApp, routes)).toBe('/screen/room-a');
    expect(appRouteReturnPath('/tv', hasApp, routes)).toBeNull();
  });
});
