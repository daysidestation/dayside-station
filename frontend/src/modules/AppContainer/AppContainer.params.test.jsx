import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../../__app_modules/household/supervision/browser/index.js', () => ({ SupervisedActivity: ({ children }) => children }));
import { appPropsFromOpen } from './AppContainer.jsx';

describe('appPropsFromOpen', () => {
  it('passes item params as a params prop', () => {
    const entry = { param: { name: 'definitionId' } };
    expect(appPropsFromOpen(entry, { app: 'app-z/game-a:menu-a', params: { autostart: true } }))
      .toEqual({ definitionId: 'game-a:menu-a', params: { autostart: true } });
  });
  it('omits params when the item has none', () => {
    expect(appPropsFromOpen({ param: null }, 'weekly-review')).toEqual({});
  });
});

describe('appPropsFromOpen params checks', () => {
  const entry = { param: { name: 'definitionId' } };
  it('drops params that are not an object', () => {
    expect(appPropsFromOpen(entry, { app: 'app-z/game-a:menu-a', params: 'autostart' }))
      .toEqual({ definitionId: 'game-a:menu-a' });
    expect(appPropsFromOpen(entry, { app: 'app-z/game-a:menu-a', params: true }))
      .toEqual({ definitionId: 'game-a:menu-a' });
    expect(appPropsFromOpen(entry, { app: 'app-z/game-a:menu-a', params: ['a'] }))
      .toEqual({ definitionId: 'game-a:menu-a' });
  });
  it('gives no params for a string open', () => {
    expect(appPropsFromOpen(entry, 'app-z/game-a:menu-a')).toEqual({ definitionId: 'game-a:menu-a' });
  });
});
