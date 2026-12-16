import { describe, expect, it } from 'vitest';
import { appReturnTargets, screenPathPersistence } from './routePersistence.mjs';

const routes = {
  arcade: { contentId: 'source-a:launchable', menuStyle: 'arcade' },
  'app-x': { app: 'app-x' },
  'menu-a/game': { app: 'app-x', appPath: 'game:menu-a' },
  'menu-a/game/test': { app: 'app-x', appPath: 'game:menu-a?history=disabled' },
};

describe('appReturnTargets', () => {
  it('names the menu each nested app route returns to, once', () => {
    expect(appReturnTargets(routes)).toEqual(['menu-a']);
  });
  it('skips enclosing routes that open an app themselves', () => {
    expect(appReturnTargets({ 'a/b': { app: 'x' }, 'a/b/c': { app: 'x' }, a: { app: 'x' } })).toEqual([]);
    expect(appReturnTargets({ 'a/b/c': { app: 'x' }, 'a/b': { app: 'x' } })).toEqual(['a']);
  });
  it('is empty for no routes', () => {
    expect(appReturnTargets()).toEqual([]);
    expect(appReturnTargets(null)).toEqual([]);
    expect(appReturnTargets({ 'app-x': { app: 'app-x' } })).toEqual([]);
  });
});

describe('screenPathPersistence', () => {
  it('takes the config first, either way', () => {
    expect(screenPathPersistence('menu-a', { ...routes, 'menu-a': { persistPath: false } })).toEqual({ persist: false, declared: true });
    expect(screenPathPersistence('menu-b', { 'menu-b': { persistPath: true } })).toEqual({ persist: true, declared: true });
  });
  it('keeps an undeclared app return target, saying it is undeclared', () => {
    expect(screenPathPersistence('menu-a', routes)).toEqual({ persist: true, declared: false });
  });
  it('drops any other undeclared suffix', () => {
    expect(screenPathPersistence('menu-b', routes)).toEqual({ persist: false, declared: false });
    expect(screenPathPersistence('menu-a', {})).toEqual({ persist: false, declared: false });
  });
});
