// @vitest-environment dayside-dom
import { fileURLToPath } from 'node:url';
import * as sass from 'sass';
import { describe, it, expect } from 'vitest';
import { DAYSIDE, DS_TOKENS, darkRamp, dsCssVars, dsRootCss, packForScheme } from './tokens.mjs';
import { installRootTokens } from './installRootTokens.js';
import { ADMIN_PACK } from '../../modules/Admin/adminTheme.js';
import { PACKS } from './packs.mjs';
import { createAppTheme } from './createAppTheme.js';

describe('DS token contract', () => {
  it('defines the seven semantic color roles', () => {
    for (const role of ['background','surface','surfaceAlt','border','textHigh','textMid','textLow']) {
      expect(DS_TOKENS.colors[role], role).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('defines reserved status colors and motion tokens', () => {
    for (const s of ['success','warning','danger','info','live']) {
      expect(DS_TOKENS.status[s], s).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(DS_TOKENS.motion.fast).toBe('120ms');
    expect(DS_TOKENS.motion.base).toBe('200ms');
    expect(DS_TOKENS.motion.reveal).toBe('300ms');
  });

  it('emits every token as a --ds-* CSS var', () => {
    const vars = dsCssVars();
    for (const [name, value] of Object.entries(DS_TOKENS.spacing)) expect(vars[`--ds-space-${name}`]).toBe(value);
    for (const [name, value] of Object.entries(DS_TOKENS.type)) expect(vars[`--ds-type-${name}`]).toBe(value);
    expect(vars['--ds-surface']).toBe(DS_TOKENS.colors.surface);
    expect(vars['--ds-danger']).toBe(DS_TOKENS.status.danger);
    expect(vars['--ds-motion-base']).toBe('200ms');
  });

  it('emits the boot surface background and spinner period', () => {
    const vars = dsCssVars();
    expect(vars['--ds-screen-background']).toBe('#000');
    expect(vars['--ds-motion-spin']).toBe('1100ms');
  });

  it('emits the skeleton colour roles and sweep duration', () => {
    expect(dsCssVars()).toMatchObject({
      '--ds-skeleton-base': 'rgb(255 255 255 / 6%)',
      '--ds-skeleton-sheen': 'rgb(255 255 255 / 13%)',
      '--ds-motion-sweep': '1600ms',
    });
    expect(dsCssVars(PACKS.admin)['--ds-skeleton-base']).toBe(DS_TOKENS.skeleton.base);
  });

  it('emits --ds-font-mono, letting a pack override it', () => {
    expect(dsCssVars()['--ds-font-mono']).toBe(DS_TOKENS.fontMono);
    expect(dsCssVars(PACKS.admin)['--ds-font-mono']).toBe(PACKS.admin.fontFamilyMonospace);
  });

  it('shares compact control geometry across theme packs', () => {
    for (const pack of [PACKS.health, PACKS.home]) {
      expect(dsCssVars(pack)).toMatchObject({
        '--ds-control-compact-height': '36px',
        '--ds-control-touch-target': '44px',
        '--ds-control-compact-radius': '9px',
        '--ds-focus-width': '3px',
      });
    }
  });

  it('a surface with no pack still gets the base accent', () => {
    expect(dsCssVars()['--ds-accent']).toBe(DS_TOKENS.accent);
  });

  it('dsRootCss states the whole base contract on :root', () => {
    const css = dsRootCss();
    expect(css.startsWith(':root{')).toBe(true);
    for (const [name, value] of Object.entries(dsCssVars())) expect(css).toContain(`${name}:${value};`);
  });

  it('installRootTokens puts the contract FIRST in head, once, so app sheets can still override it', () => {
    const later = document.createElement('style');
    document.head.appendChild(later);
    installRootTokens();
    installRootTokens();
    const installed = document.querySelectorAll('#ds-root-tokens');
    expect(installed).toHaveLength(1);
    expect(document.head.firstChild).toBe(installed[0]);
    expect(installed[0].textContent).toBe(dsRootCss());
    expect(document.documentElement.getAttribute('style')).toBeNull();
    installed[0].remove(); later.remove();
  });

  it('pack color overrides flow into the CSS vars', () => {
    const vars = dsCssVars(PACKS.health);
    expect(vars['--ds-accent']).toBe(PACKS.health.accent);
  });

  it('keeps app typography in the shared theme pack and emits its CSS token', () => {
    expect(dsCssVars(PACKS.finance)['--ds-font-family']).toBe(PACKS.finance.fontFamily);
    for (const pack of [null, PACKS.admin, PACKS.health, PACKS.home, PACKS.auto]) {
      expect(createAppTheme(pack).fontFamily).toBe(DS_TOKENS.fontBody);
      expect(createAppTheme(pack).headings.fontFamily).toBe(DS_TOKENS.fontHeading);
      expect(dsCssVars(pack)['--ds-font-family']).toBe(DS_TOKENS.fontBody);
    }
    expect(createAppTheme(PACKS.admin).fontFamilyMonospace).toBe(PACKS.admin.fontFamilyMonospace);
    expect(createAppTheme(PACKS.admin).headings).toMatchObject(PACKS.admin.headings);
    expect(dsCssVars(PACKS.admin)['--ds-font-family-monospace']).toBe(PACKS.admin.fontFamilyMonospace);
  });

  it('every pack has name, character, primaryColor, accent', () => {
    for (const [key, pack] of Object.entries(PACKS)) {
      expect(pack.name, key).toBeTruthy();
      expect(pack.character.length, key).toBeGreaterThan(20);
      expect(pack.primaryColor, key).toBeTruthy();
      expect(pack.accent, key).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('createAppTheme builds a Mantine theme with semantic ramps', () => {
    const theme = createAppTheme(null);
    expect(theme.primaryColor).toBe('blue');
    expect(theme.colors.blue).toEqual(DS_TOKENS.blue);
    expect(theme.colors.surface).toHaveLength(10);
    expect(theme.other.success).toBe(DS_TOKENS.status.success);
  });
});

const luminance = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

it('paints Mantine controls from the pack, never from its neutral grey', () => {
  for (const pack of [null, PACKS.admin, PACKS.home, PACKS.life, PACKS.school, PACKS.feed]) {
    const { dark } = createAppTheme(pack).colors;
    expect(dark).toEqual(darkRamp({ ...DS_TOKENS.colors, ...pack?.colors }));
    for (const hex of dark.slice(3, 9)) {
      expect(parseInt(hex.slice(5, 7), 16), `${pack?.name} ${hex} is not blue`).toBeGreaterThan(parseInt(hex.slice(1, 3), 16));
    }
  }
  expect(createAppTheme(PACKS.finance).colors.dark).not.toEqual(darkRamp({ ...DS_TOKENS.colors, ...PACKS.finance.colors }));
});

it('keeps text readable: 4.5:1 on Admin panels and on the main button', () => {
  for (const role of ['textHigh', 'textMid', 'textLow']) expect(contrast(PACKS.admin.colors[role], PACKS.admin.colors.surface), role).toBeGreaterThanOrEqual(4.5);
  for (const shade of [6, 7, 8, 9]) expect(contrast('#ffffff', DS_TOKENS.blue[shade])).toBeGreaterThanOrEqual(4.5);
});

it('light mode keeps every text and status colour readable on its panels', () => {
  const { colors, status, accent } = packForScheme(PACKS.admin, 'light');
  for (const hex of [colors.textHigh, colors.textMid, colors.textLow, accent, ...Object.values(status)]) {
    expect(contrast(hex, colors.surface), hex).toBeGreaterThanOrEqual(4.5);
  }
  expect(packForScheme(PACKS.home, 'light')).toBe(PACKS.home);
  expect(packForScheme(PACKS.admin, 'dark')).toBe(PACKS.admin);
});

it('gives Admin two light greys that can be told apart, without touching the house light colours or its dark ones', () => {
  const { colors } = packForScheme(PACKS.admin, 'light');
  for (const ground of [colors.background, colors.surface, colors.surfaceAlt]) {
    expect(contrast(colors.textLow, ground), ground).toBeGreaterThanOrEqual(5.5);
    expect(contrast(colors.textMid, ground) / contrast(colors.textLow, ground), ground).toBeGreaterThanOrEqual(1.4);
  }
  expect(DS_TOKENS.light.colors).toMatchObject({ textMid: '#566074', textLow: '#667086' });
  expect(packForScheme(ADMIN_PACK, 'light').colors).toEqual(colors);
  expect(PACKS.admin.colors).toMatchObject({ textMid: '#9BA1B0', textLow: '#7F879B' });
});

it('supplies the Admin palette to CSS and keeps both semantic and branded Mantine ramps', () => {
  const theme = createAppTheme(ADMIN_PACK);
  expect(dsCssVars(PACKS.admin)['--ds-border']).toBe('#2A2E3D');
  expect(theme.colors.border[0]).toBe('#2A2E3D');
  expect(theme.colors['ds-blue'][4]).toBe('#4a7bf7');
  expect(theme.components.Portal.defaultProps.target).toBe('#admin-portals');
});

it('Feed is a dark pack whose three text tones stay readable on its panels', () => {
  expect(PACKS.feed.defaultColorScheme).toBeUndefined();
  for (const role of ['textHigh', 'textMid', 'textLow']) expect(contrast(PACKS.feed.colors[role], PACKS.feed.colors.surface), role).toBeGreaterThanOrEqual(4.5);
});

it('exposes the Feed reading chrome colors through the shared semantic roles', () => {
  expect(dsCssVars(PACKS.feed)).toMatchObject({
    '--ds-background': '#0f1113', '--ds-surface': '#17191c', '--ds-text-high': '#f1f3f5',
  });
});

it('finance pack: light panels, charcoal header, spent/gained/over status hues', () => {
  expect(PACKS.finance.defaultColorScheme).toBe('light');
  expect(dsCssVars(PACKS.finance)).toMatchObject({
    '--ds-surface': '#eeeeee', '--ds-background': '#444444', '--ds-text-high': '#000000',
    '--ds-info': '#0077b6', '--ds-success': '#759c82', '--ds-danger': '#cc0000',
    '--ds-font-family': '"Roboto Condensed", sans-serif',
  });
  const theme = createAppTheme(PACKS.finance);
  expect(theme.primaryColor).toBe('blue');
  expect(theme.components.Button).toBeUndefined();
});

it('compiles the shared Sass mixins at the JavaScript breakpoint boundaries', () => {
  const { md, lg } = DS_TOKENS.breakpoints;
  const { css } = sass.compileString(`
    @use 'breakpoints' as bp;
    @include bp.mobile-only { .mobile { display: block } }
    @include bp.tablet-up { .tablet { display: block } }
    @include bp.desktop-up { .desktop { display: block } }
    @include bp.tablet-only { .middle { display: block } }
  `, { loadPaths: [fileURLToPath(new URL('../../styles/', import.meta.url))] });
  expect(css).toContain(`(max-width: ${md - 1}px)`);
  expect(css).toContain(`(min-width: ${md}px)`);
  expect(css).toContain(`(min-width: ${lg}px)`);
  expect(css).toContain(`(min-width: ${md}px) and (max-width: ${lg - 1}px)`);
});

it.each([['dark', DS_TOKENS.colors.background], ['light', '#F7FAFD']])('Health keeps text and marks legible on every %s surface', (scheme, background) => {
  const pack = packForScheme(PACKS.health, scheme);
  const vars = dsCssVars(pack);
  expect(vars['--ds-background']).toBe(background);
  expect(contrast(vars['--ds-text-high'], vars['--ds-text-mid'])).toBeGreaterThan(1.75);
  for (const panel of ['background', 'surface', 'surface-alt']) {
    for (const role of ['text-high', 'text-mid', 'text-low', 'accent', 'success', 'danger', 'info', 'warning', 'live', 'rose', 'border']) {
      expect(contrast(vars['--ds-' + role], vars['--ds-' + panel]), role + ' on ' + panel)
        .toBeGreaterThanOrEqual(role === 'border' ? 3 : 4.5);
    }
  }
  for (const fill of ['danger-fill', 'success-fill']) {
    expect(contrast('#ffffff', vars['--ds-' + fill]), fill).toBeGreaterThanOrEqual(4.5);
  }
  expect(createAppTheme(pack).other.success).toBe(vars['--ds-success']);
});

it.each(['dark', 'light'])('distinguishes the Health archive selection and track outline in %s mode', scheme => {
  const vars = dsCssVars(packForScheme(PACKS.health, scheme));
  const track = vars['--ds-surface-alt'];
  expect(contrast(vars['--ds-accent'], track)).toBeGreaterThanOrEqual(3);
  expect(contrast(vars['--ds-border'], track)).toBeGreaterThanOrEqual(3);
});

it('uses Dayside hues for light Health charts independently of text contrast', () => {
  const vars = dsCssVars(packForScheme(PACKS.health, 'light'));
  expect(vars).toMatchObject({
    '--ds-chart-success': DAYSIDE.field, '--ds-chart-warning': DAYSIDE.amber,
    '--ds-chart-danger': DAYSIDE.sun, '--ds-chart-info': DAYSIDE.sky,
  });
  expect(contrast(vars['--ds-chart-line'], vars['--ds-surface'])).toBeGreaterThanOrEqual(3);
});
