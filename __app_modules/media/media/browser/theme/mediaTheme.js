// The Media app's theme: the house colours and type (frontend/src/lib/theme/tokens.mjs), as in Admin and
// Health, with Media's own control sizes and breakpoints. Nothing here may add a palette or a typeface.
//
// The shared `dark` ramp puts the page at step 8 and panels at 7. Media's sheets were written with the page
// at 7 and what is raised above it at 5, so the same house colours are laid out in that order here. Mantine
// paints portaled surfaces (Popover, Modal, Drawer, Menu, Notifications) from this ramp as well.
import { rem } from '@mantine/core';
import { createAppTheme, sharedComponents } from "../../../../../frontend/src/lib/theme/createAppTheme.js";
import { PACKS } from "../../../../../frontend/src/lib/theme/packs.mjs";
import { DS_TOKENS, mixHex } from "../../../../../frontend/src/lib/theme/tokens.mjs";

const { background, surface, surfaceAlt, border, textHigh, textMid, textLow } = PACKS.media.colors;

const base = createAppTheme(PACKS.media);

const DARK = [
  textHigh,                          // [0] text
  textMid,                           // [1] support
  textLow,                           // [2] dimmed, control edges
  mixHex(border, textLow, 0.4),      // [3] pressed
  border,                            // [4] hover, lines
  surface,                           // [5] raised surfaces
  mixHex(background, surface, 0.5),  // [6] panels, inputs
  background,                        // [7] body
  surfaceAlt,                        // [8] wells
  base.colors.dark[9],               // [9]
];

export const MEDIA_PACK = {
  ...PACKS.media,
  themeExtras: {
    respectReducedMotion: true,
    colors: { ...base.colors, dark: DARK },
    defaultRadius: 'sm',
    breakpoints: { xs: '24em', sm: '48em', md: '62em', lg: '75em', xl: '88em' },
    headings: {
      ...base.headings,
      sizes: {
        h1: { fontSize: rem(22), lineHeight: '1.3' },
        h2: { fontSize: rem(18), lineHeight: '1.35' },
        h3: { fontSize: rem(15), lineHeight: '1.4' },
      },
    },
    components: {
      ...sharedComponents,
      ActionIcon: {
        // 44px default — phone-first touch target floor
        defaultProps: { variant: 'subtle', size: 'xl', color: 'gray' },
        styles: { root: { minWidth: rem(44), minHeight: rem(44) } },
      },
      // NF-A11Y: a 44 px hit-target floor for every Mantine control in the app,
      // portalled Menu items and dialog buttons included (they read this theme).
      Button: {
        ...sharedComponents.Button,
        defaultProps: { radius: 'sm' },
        styles: { root: { minHeight: rem(44) } },
      },
      CloseButton: {
        styles: { root: { minWidth: rem(44), minHeight: rem(44) } },
      },
      // The label is the hit area of a checkbox / radio / switch row.
      Checkbox: { styles: { body: { alignItems: 'center' }, label: { minHeight: rem(44), display: 'flex', alignItems: 'center' } } },
      Radio: { styles: { body: { alignItems: 'center' }, label: { minHeight: rem(44), display: 'flex', alignItems: 'center' } } },
      Switch: { styles: { body: { alignItems: 'center' }, label: { minHeight: rem(44), display: 'flex', alignItems: 'center' } } },
      Input: {
        // A text area takes its height from its rows, and an autosizing one refuses a minimum.
        styles: (_theme, props) => (props.multiline ? {} : { input: { minHeight: rem(44) } }),
      },
      Badge: {
        defaultProps: { radius: 'sm', variant: 'light' },
      },
      Slider: {
        defaultProps: { size: 'sm' },
        styles: { thumb: { borderWidth: rem(2) } },
      },
      Modal: {
        styles: { content: { border: '1px solid rgba(255,255,255,0.07)' } }, // data-color: portal hairline over the dark surface
      },
      Drawer: {
        styles: { content: { border: '1px solid rgba(255,255,255,0.07)' } }, // data-color: portal hairline over the dark surface
      },
      Popover: {
        defaultProps: { shadow: 'md' },
        styles: { dropdown: { border: '1px solid rgba(255,255,255,0.1)' } }, // data-color: portal hairline over the dark surface
      },
      Menu: {
        defaultProps: { shadow: 'md' },
        styles: { item: { minHeight: rem(44) } },
      },
      Skeleton: {
        defaultProps: { animate: true },
      },
    },
  },
};

export const mediaTheme = createAppTheme(MEDIA_PACK);

/** Session/device state → indicator color. The ONE source of state colors
 *  (fleet dots, mini player, fleet tab badge) so status can never lie in one
 *  place and tell the truth in another. */
export function stateColor(state, { offline = false } = {}) {
  if (offline) return 'transparent';
  switch (state) {
    case 'playing':
    case 'buffering':
      return DS_TOKENS.status.success;
    case 'paused':
      return DS_TOKENS.status.info;
    case 'stalled':
    case 'error':
      return DS_TOKENS.status.danger;
    default:
      return DARK[3];
  }
}

export default mediaTheme;
