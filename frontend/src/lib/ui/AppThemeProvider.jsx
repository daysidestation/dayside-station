import { createContext, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { createAppTheme } from '../theme/createAppTheme.js';
import { dsCssVars, packForScheme } from '../theme/tokens.mjs';
import { useChosenColorScheme } from '../theme/colorScheme.js';
import { DEFAULT_PACK, PACKS } from '../theme/packs.mjs';
import './ds.scss';

// Portals mounted outside .ds-root still need the current app's tokens.
export const AppThemeVars = createContext(undefined);

/**
 * Wraps an app in its themed MantineProvider and a .ds-root div carrying
 * the --ds-* custom properties, so both Mantine components and plain SCSS
 * consume the same token contract.
 *
 * A pack with a `light` set follows the person's dark/light choice (theme/colorScheme.js) unless
 * `forceColorScheme` pins it. Any other pack keeps its one look.
 */
export function AppThemeProvider({ pack = DEFAULT_PACK, forceColorScheme, scopeId, className = '', style, children }) {
  const rootRef = useRef(null);
  const basePack = typeof pack === 'string' ? PACKS[pack] : pack;
  const chosen = useChosenColorScheme();
  const forced = forceColorScheme || (basePack?.light ? chosen : undefined);
  const packDef = useMemo(() => packForScheme(basePack, forced), [basePack, forced]);
  // Mantine's own rules read the scheme from any ancestor, so a light app under a dark <html> would get
  // some dark controls. The document says what the app chose while the app is on screen.
  const follows = basePack?.light && !forceColorScheme;
  useLayoutEffect(() => {
    if (!follows) return undefined;
    const { dataset } = document.documentElement;
    const before = dataset.mantineColorScheme;
    dataset.mantineColorScheme = chosen;
    return () => { if (before) dataset.mantineColorScheme = before; else delete dataset.mantineColorScheme; };
  }, [follows, chosen]);
  // Mounted outside scroll containers but inside this instance's theme, even in a gallery.
  const id = useId();
  const portalId = packDef?.localPortals ? 'ds-portals-' + id.replace(/:/g, '') : null;
  const theme = useMemo(() => createAppTheme(packDef, portalId), [packDef, portalId]);
  const vars = useMemo(() => dsCssVars(packDef), [packDef]);
  return (
    <MantineProvider theme={theme} defaultColorScheme={packDef?.defaultColorScheme || 'dark'} forceColorScheme={forced}
      cssVariablesSelector={scopeId ? `#${scopeId}` : undefined}
      getRootElement={scopeId ? () => rootRef.current : undefined}
    >
      <div id={scopeId} ref={rootRef} className={`ds-root ${className}`.trim()} style={{ ...vars, minHeight: '100%', ...style }}>
        {portalId && <div id={portalId} />}
        <AppThemeVars.Provider value={vars}>{children}</AppThemeVars.Provider>
      </div>
    </MantineProvider>
  );
}

export default AppThemeProvider;
