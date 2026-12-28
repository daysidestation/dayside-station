//
// The design-system token contract. The ONLY place base colors, status
// colors, motion durations, and breakpoints are defined as raw values.
// Everything else consumes them via Mantine theme vars or --ds-* CSS vars.
// Values adopted from HealthApp.theme.js / LifeApp.theme.js (identical ramps).

// Construction palette. Small text needs deeper shades on Paper and lighter ones on Ink.
export const DAYSIDE = Object.freeze({
  paper: '#FAF8F3', ink: '#1D1F1C', field: '#2F8A4E', deep: '#1E6B3A',
  sky: '#8FCDF4', amber: '#FFAE1A', sun: '#E4481C',
});

export const DS_TOKENS = Object.freeze({
  colors: Object.freeze({
    background: '#0f1419',
    surface:    '#1c2229',
    surfaceAlt: '#0a0e12',
    border:     '#2d3743',
    textHigh:   '#e8eef3',
    textMid:    '#94a3b8',
    textLow:    '#6b7785',
  }),
  status: Object.freeze({
    success: '#3fb950',
    warning: '#d29922',
    danger:  '#f85149',
    info:    '#58a6ff',
    live:    '#ff6b6b',
    // Filled controls carry white text, unlike status text on panels.
    'danger-fill': '#A12D29',
    'success-fill': DAYSIDE.deep,
    rose: '#F2A0B5',
  }),
  // The same roles on a light page. A pack offers light mode by naming a `light` set (packs.mjs).
  light: Object.freeze({
    colors: Object.freeze({
      background: '#ffffff', surface: '#f3f5f9', surfaceAlt: '#ffffff', border: '#cdd3df',
      textHigh: '#1a2030', textMid: '#566074', textLow: '#667086',
    }),
    status: Object.freeze({ success: '#1a7f37', warning: '#8a5a00', danger: '#c62832', info: '#2c62d6', live: '#d1242f' }),
    skeleton: Object.freeze({ base: 'rgb(26 32 48 / 8%)', sheen: 'rgb(26 32 48 / 3%)' }),
    accent: '#3563e0',
  }),
  // Placeholder block and its travelling highlight (Skeleton). Translucent white,
  // so the block reads on any of the app's dark panels.
  // The surface every kiosk screen boots on, before its theme `screen-bg` is known (BootSurface).
  screenBackground: '#000',
  skeleton: Object.freeze({
    base:  'rgb(255 255 255 / 6%)',
    sheen: 'rgb(255 255 255 / 13%)',
  }),
  spacing: Object.freeze({ sm: '0.5rem', md: '0.75rem', lg: '1rem', xl: '1.25rem', xxl: '1.5rem' }),
  type: Object.freeze({ caption: '0.7rem', label: '0.8125rem', detail: '0.85rem', heading: '1rem' }),
  controls: Object.freeze({
    'control-height': 'var(--control-row-height, var(--ds-control-compact-height))',
    'control-compact-height': '36px',
    'control-touch-target': '44px',
    'control-compact-radius': '9px',
    'focus-width': '3px',
  }),
  motion: Object.freeze({
    fast:   '120ms',
    base:   '200ms',
    reveal: '300ms',
    sweep:  '1600ms',
    // One turn of the boot spinner (BootSurface); the JS keys its phase to the same period.
    spin:   '1100ms',
    easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
  }),
  // The house faces. Headings are page titles and big headings only; everything else is the body face.
  fontBody: '"Roboto Condensed", system-ui, sans-serif',
  fontHeading: 'Gabarito, "Roboto Condensed", system-ui, sans-serif',
  // Monospace stack for code, IDs and tabular figures. A pack's fontFamilyMonospace wins.
  fontMono: '"JetBrains Mono", "Fira Code", monospace',
  // The accent a surface gets when no pack names one (kiosk screens, auth,
  // anything outside an AppThemeProvider). Packs override it.
  accent: '#4a7bf7',
  // Mantine's own ramps, in the house hues. `blue` drives the main buttons (white text on 6-9 is at
  // least 4.5:1); `gray` replaces a neutral grey that looks dirty beside the midnight panels.
  blue: Object.freeze(['#e9effe', '#c9d8fc', '#a4bdf9', '#7c9ef6', '#4a7bf7', '#3f6de8', '#3563e0', '#3563e0', '#2c55c7', '#2347a8']),
  gray: Object.freeze(['#f7f8fb', '#eef1f6', '#e3e7ef', '#d7dce6', '#cdd3df', '#98a1b3', '#667086', '#566074', '#343c4e', '#1a2030']),
  // Regenerate the Sass projection with node frontend/scripts/generate-browser-breakpoints.mjs.
  breakpoints: Object.freeze({ md: 768, lg: 1200 }),
});

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** `amount` of the way from one hex colour to another. */
export function mixHex(from, to, amount) {
  const b = channels(to);
  return `#${channels(from).map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Mantine's `dark` ramp, from a pack's own roles. Mantine paints its default buttons, tabs, disabled
 * controls and hovers from this ramp; left alone it is a neutral grey that matches no pack.
 * @param {Object} colors - the seven semantic roles
 * @returns {string[]} ten steps, text first
 */
export function darkRamp({ background, surface, border, textHigh, textMid, textLow }) {
  return [
    textHigh,
    mixHex(textHigh, textMid, 0.5),
    textMid,
    textLow,
    mixHex(border, textLow, 0.14), // borders
    mixHex(border, textLow, 0.05), // hover, selected tab
    mixHex(border, surface, 0.17), // default button
    surface,                       // body, menus
    background,                    // wells, tab track
    mixHex(background, '#000000', 0.45),
  ];
}

/**
 * A pack as it looks in one colour scheme: its own values, or its `light` set over the house light roles.
 * A pack without a `light` set has one look, and is returned as it is.
 * @param {Object|null} pack
 * @param {'light'|'dark'} scheme
 */
export function packForScheme(pack, scheme) {
  if (scheme !== 'light' || !pack?.light) return pack;
  const { light } = DS_TOKENS;
  return {
    ...pack,
    accent: pack.light.accent || light.accent,
    colors: { ...light.colors, ...pack.light.colors },
    status: { ...light.status, ...pack.light.status },
    skeleton: light.skeleton,
  };
}

/**
 * Emit the token set as --ds-* CSS custom properties, with pack overrides
 * applied. This is how non-Mantine SCSS consumes the same contract.
 * @param {Object} [pack] - a PACKS entry (may override colors, adds accent)
 * @returns {Object} style object of CSS custom properties
 */
export function dsCssVars(pack = null) {
  const colors = { ...DS_TOKENS.colors, ...(pack?.colors || {}) };
  const vars = {};
  for (const [role, hex] of Object.entries(colors)) {
    vars[`--ds-${role.replace(/([A-Z])/g, '-$1').toLowerCase()}`] = hex;
  }
  for (const [name, hex] of Object.entries({ ...DS_TOKENS.status, ...pack?.status })) {
    vars[`--ds-${name}`] = hex;
  }
  for (const [name, value] of Object.entries(DS_TOKENS.spacing)) vars[`--ds-space-${name}`] = value;
  for (const [name, value] of Object.entries(DS_TOKENS.type)) vars[`--ds-type-${name}`] = value;
  for (const [name, value] of Object.entries(DS_TOKENS.controls)) {
    vars[`--ds-${name}`] = value;
  }
  vars['--ds-motion-fast'] = DS_TOKENS.motion.fast;
  vars['--ds-motion-base'] = DS_TOKENS.motion.base;
  vars['--ds-motion-reveal'] = DS_TOKENS.motion.reveal;
  vars['--ds-motion-sweep'] = DS_TOKENS.motion.sweep;
  vars['--ds-motion-spin'] = DS_TOKENS.motion.spin;
  vars['--ds-motion-easing'] = DS_TOKENS.motion.easing;
  vars['--ds-screen-background'] = DS_TOKENS.screenBackground;
  vars['--ds-skeleton-base'] = (pack?.skeleton || DS_TOKENS.skeleton).base;
  vars['--ds-skeleton-sheen'] = (pack?.skeleton || DS_TOKENS.skeleton).sheen;
  vars['--ds-accent'] = pack?.accent || DS_TOKENS.accent;
  // Charts default to semantic colors. Packs can specify brighter marks separately from text.
  for (const role of ['success', 'warning', 'danger', 'info', 'line']) {
    vars['--ds-chart-' + role] ??= vars['--ds-' + (role === 'line' ? 'accent' : role)];
  }
  const headerInset = width => `max(var(--chrome-gutter, 16px), (${width} - 1360px) / 2)`;
  vars['--ds-header-inset'] = 'calc((100% - 1360px) / 2)';
  vars['--ds-chrome-inset'] = headerInset('100%');
  vars['--ds-header-container-inset'] = headerInset('100cqi');
  vars['--ds-wordmark'] = pack?.light ? vars['--ds-info'] : DAYSIDE.sky;
  vars['--ds-font-heading'] = pack?.headings?.fontFamily || DS_TOKENS.fontHeading;
  vars['--ds-font-mono'] = pack?.fontFamilyMonospace || DS_TOKENS.fontMono;
  vars['--ds-font-family'] = pack?.fontFamily || DS_TOKENS.fontBody;
  if (pack?.fontFamilyMonospace) vars['--ds-font-family-monospace'] = pack.fontFamilyMonospace;
  return vars;
}

/**
 * The base contract as one `:root { … }` rule — what every page gets before
 * any app loads, so a component outside an AppThemeProvider (a kiosk screen,
 * the login form) still reads real values. A provider's `.ds-root` restates
 * them with its pack applied, and wins by nesting.
 * @returns {string}
 */
export function dsRootCss() {
  const body = Object.entries(dsCssVars()).map(([name, value]) => `${name}:${value};`).join('');
  return `:root{${body}}`;
}

export default DS_TOKENS;
