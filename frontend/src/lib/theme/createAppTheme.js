import { createTheme } from '@mantine/core';
import { DS_TOKENS, darkRamp } from './tokens.mjs';

const ramp = (hex) => Array(10).fill(hex);

// Side padding by size: a button is as wide as its label and a little air.
const BUTTON_PADDING = { xs: '10px', sm: '16px', md: '20px', lg: '24px', xl: '28px' };

/** Text boxes are wells with a thin border, on every panel. A class, so focus, error and app styles still win. */
const inputLook = { defaultProps: { radius: 'sm' }, classNames: { wrapper: 'ds-well' } };

/** What every app's controls share, whether or not its pack brings its own component defaults. */
export const sharedComponents = {
  Button: {
    vars: (_theme, { size = 'sm' }) => ({ root: BUTTON_PADDING[size] ? { '--button-padding-x': BUTTON_PADDING[size] } : {} }),
  },
  ...Object.fromEntries(['TextInput', 'NumberInput', 'PasswordInput', 'Select', 'Autocomplete', 'Textarea', 'TagsInput', 'MultiSelect']
    .map(name => [name, inputLook])),
  // The track is as dark as some pages, so its edge is drawn.
  SegmentedControl: { styles: { root: { border: '1px solid var(--mantine-color-border-0)' } } },
  // The heading face is for page titles and big headings; small ones stay in the body face.
  Title: {
    styles: (theme, { order = 1 }) => (order > 3 ? { root: { fontFamily: theme.fontFamily } } : {}),
  },
};

/**
 * Build a Mantine theme from the base token contract + an app pack.
 * Semantic ramps read in SCSS as var(--mantine-color-surface-0) etc.
 * Component defaults adopted from mediaTheme's touch-target discipline.
 */
export function createAppTheme(pack, portalId) {
  const colors = { ...DS_TOKENS.colors, ...(pack?.colors || {}) };
  const base = {
    primaryColor: pack?.primaryColor || 'blue',
    fontFamily: pack?.fontFamily || DS_TOKENS.fontBody,
    ...(pack?.fontFamilyMonospace ? { fontFamilyMonospace: pack.fontFamilyMonospace } : {}),
    headings: { fontFamily: DS_TOKENS.fontHeading, fontWeight: '600', ...pack?.headings },
    colors: {
      // A light pack still owns its neutrals; the shared ramps are tuned for the dark panels.
      ...(pack?.defaultColorScheme === 'light' ? {} : { dark: darkRamp(colors), gray: [...DS_TOKENS.gray], blue: [...DS_TOKENS.blue] }),
      ...pack?.colorRamps,
      background: ramp(colors.background),
      surface:    ramp(colors.surface),
      surfaceAlt: ramp(colors.surfaceAlt),
      border:     ramp(colors.border),
      textHigh:   ramp(colors.textHigh),
      textMid:    ramp(colors.textMid),
      textLow:    ramp(colors.textLow),
    },
    other: { ...DS_TOKENS.status, ...pack?.status, accent: pack?.accent || null },
    components: {
      ...sharedComponents,
      ...(portalId ? { Portal: { defaultProps: { target: '#' + portalId } } } : {}),
      Button: { ...sharedComponents.Button, defaultProps: { size: 'md' } },
      ActionIcon: { defaultProps: { size: 'lg', variant: 'subtle' } },
      Modal: { defaultProps: { centered: true, radius: 'md' } },
      Drawer: { defaultProps: { radius: 'md' } },
    },
  };
  // A pack may fully own its Mantine-native theme beyond the base contract's
  // 7 semantic roles — its own component defaults, font, breakpoints, extra
  // color ramps — for art direction that predates (or exceeds) the shared
  // contract. `themeExtras` is a top-level, NOT deep-merged, override: keys
  // it sets (colors/other/components/...) fully replace the base's, so an
  // app's own component defaults are never silently blended with the base's
  // generic ones. Admin and Media supply their own native component defaults.
  return createTheme(pack?.themeExtras ? { ...base, ...pack.themeExtras } : base);
}

export default createAppTheme;
