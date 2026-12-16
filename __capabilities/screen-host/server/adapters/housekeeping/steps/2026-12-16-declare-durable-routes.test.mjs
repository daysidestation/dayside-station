import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { declareDurableRoutes } from './2026-12-16-declare-durable-routes.mjs';

const SCREEN = `# A screen (invented)
screen: room-a
layout:
  cycleKeys: [Tab, MediaRewind]   # flow list kept as written

routes:
  arcade:
    contentId: source-a/launchable
    menuStyle: arcade
  app-x:
    app: app-x
  menu-a/game:
    app: app-x
    appPath: game:menu-a
  menu-a/game/test:
    app: app-x
    appPath: game:menu-a?history=disabled

subscriptions:
  doorbell:
    on:
      event: ring
`;

describe('declare durable routes', () => {
  it('adds persistPath to the menu a nested app route returns to, keeping every other byte', () => {
    const { text, declared } = declareDurableRoutes(SCREEN);
    expect(declared).toEqual(['menu-a']);
    expect(text).toBe(SCREEN.replace(
      '    appPath: game:menu-a?history=disabled\n',
      '    appPath: game:menu-a?history=disabled\n  menu-a:\n    persistPath: true\n',
    ));
    expect(YAML.parse(text).routes['menu-a']).toEqual({ persistPath: true });
  });

  it('is idempotent: a second run finds nothing to do', () => {
    const { text } = declareDurableRoutes(SCREEN);
    expect(declareDurableRoutes(text)).toEqual({ text: null, declared: [] });
  });

  it('adds the key to an existing route that is silent, and respects one that says false', () => {
    const silent = SCREEN.replace('routes:\n', 'routes:\n  menu-a:\n    contentId: menu:menu-a\n');
    const out = declareDurableRoutes(silent);
    expect(out.declared).toEqual(['menu-a']);
    expect(YAML.parse(out.text).routes['menu-a']).toEqual({ contentId: 'menu:menu-a', persistPath: true });
    const off = SCREEN.replace('routes:\n', 'routes:\n  menu-a:\n    persistPath: false\n');
    expect(declareDurableRoutes(off)).toEqual({ text: null, declared: [] });
  });

  it('leaves a screen with no routes, or no nested app route, alone', () => {
    expect(declareDurableRoutes('screen: room-b\n')).toEqual({ text: null, declared: [] });
    expect(declareDurableRoutes('routes:\n  app-x:\n    app: app-x\n')).toEqual({ text: null, declared: [] });
  });

  it('refuses what it cannot edit as whole lines', () => {
    expect(declareDurableRoutes('routes: {menu-a/game: {app: app-x}}\n')).toEqual({ refused: 'routes-not-a-block-map' });
    expect(declareDurableRoutes('routes: [\n')).toEqual({ refused: 'unparsable' });
  });
});
