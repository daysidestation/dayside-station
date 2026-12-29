// __app_modules/media/media-library/browser/surround/themes/christmas.test.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import * as sass from 'sass-embedded';
import { CHRISTMAS_SURROUND_THEME, CHRISTMAS_STILL_SURROUND_THEME } from '../../surround-christmas.mjs';
import { videoClear } from '../../../../../../__capabilities/playback/browser/surround/videoPath.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const css = sass.compile(path.join(__dirname, 'christmas.scss')).css;

describe('christmas theme', () => {
  it('names both looks', () => {
    expect(CHRISTMAS_SURROUND_THEME).toBe('christmas');
    expect(CHRISTMAS_STILL_SURROUND_THEME).toBe('christmas-still');
  });
  // THE SHIELD BUDGET, the picture's half (2026-12-02): anything of the frame's
  // drawn over the video takes every frame through GPU compositing on the
  // living-room Shield. TO GO RED: drop the registration in surround-christmas.mjs.
  it('keeps the picture clear on both looks', () => {
    expect(videoClear({}, CHRISTMAS_SURROUND_THEME)).toBe(true);
    expect(videoClear({}, CHRISTMAS_STILL_SURROUND_THEME)).toBe(true);
  });
  it('sets every custom property the reused modules read, on both looks', () => {
    for (const prop of ['--ink', '--ink-soft', '--brass', '--brass-lit', '--bond-ground',
      '--programme', '--programme-edge', '--surround-display', '--surround-body', '--surround-annotation']) {
      expect(css).toContain(`${prop}:`);
    }
    expect(css).toContain('.surround-frame--theme-christmas-still');
  });
  it('retains solid fallback colours without inline SVG decoration', () => {
    expect(css).not.toContain('data:image/svg+xml');
    expect(css).toMatch(/surround-frame__stage\s*\{[^}]*background-color:/s);
    expect(css).toMatch(/surround-frame__footer\s*\{[^}]*background-color:/s);
    expect(css).toMatch(/surround-frame__region--right\s*\{[^}]*background-color:/s);
  });
  it('snows only on the snowing look, and never for reduced motion', () => {
    const snowRules = css.split('}').filter((r) => r.includes('christmas-snow'));
    expect(snowRules.length).toBeGreaterThan(0);
    expect(snowRules.join('}')).not.toContain('christmas-still');
    expect(snowRules.join('}')).not.toContain('__stage');
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*animation:\s*none/);
  });

  // THE SHIELD BUDGET (2026-12-02): snow behind the picture and the band cost
  // about three screens of translucent layer per frame and halved the TV's
  // render rate. TO GO RED: put a sheet back on the column, animate anything
  // but transform, use alpha ink or a filter in a flake, or drop the steps.
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}');
  const sheetRules = rules.filter((r) => /::(before|after)/.test(r) && /region--right|__margin/.test(r) && /animation:|background-image:/.test(r));

  it('keeps snow off the column and footer surfaces', () => {
    expect(sheetRules.length).toBeGreaterThan(0);
    const snowSelectors = rules.filter((r) => r.includes('christmas-snow') || r.includes('will-change'));
    for (const r of snowSelectors) {
      if (r.includes('@keyframes')) continue;
      expect(r).not.toContain('surround-frame__main');
      expect(r).not.toContain('__footer');
    }
  });

  it('moves the sheets by transform alone, in steps, with solid flakes and no filter', () => {
    const keyframes = css.match(/@keyframes christmas-snow-[\s\S]*?\}\s*\}/g) || [];
    expect(keyframes.length).toBe(2);
    for (const k of keyframes) {
      const props = [...k.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      expect(new Set(props)).toEqual(new Set(['transform']));
    }
    for (const r of sheetRules.filter((x) => x.includes('animation:') && !x.includes('animation: none'))) {
      expect(r).toMatch(/steps\(\d+\)/);
      expect(r).not.toMatch(/filter|opacity/);
      expect(r).not.toMatch(/rgba\(|hsla\(/);
    }
  });

  it('snows light by default, a second sheet only at full, and none at off', () => {
    const before = rules.find((r) => r.includes('region--right::before') && r.includes('animation:'));
    const after = rules.find((r) => r.includes('region--right::after') && r.includes('animation:'));
    expect(before).toContain(':not(.surround-frame--snow-off)');
    expect(after).toContain('.surround-frame--snow-full');
  });
});

describe('Christmas concert materials', () => {
  it('uses one velvet texture and mirrors the artwork independently of the slide', () => {
    expect(css.match(/velvet\.jpg/g)).toHaveLength(1);
    expect(css).toMatch(/curtain-panel--r::before\s*\{[^}]*scaleX\(-1\)/);
  });
  it('balances the left poster layout and keeps the sprigs transparent to input', () => {
    for (const asset of ['weathered-pine.webp', 'weathered-rail.webp', 'velvet.jpg', 'fir-trim.webp', 'fir-side.webp', 'fir-holly.webp', 'fir-holly-right.webp']) {
      expect(css).toContain('/api/v1/static/img/surround/christmas/' + asset);
    }
    expect(css).toContain('--poster-gutter');
    expect(css).toMatch(/fir-holly\.webp[^}]*pointer-events: none/);
    expect(css).not.toMatch(/__media::(?:after|before)/);
  });
});

it('fits wood to separate panels and clips snowfall to the clear margins', () => {
  expect(css).not.toContain('/pine.jpg');
  expect(css).toMatch(/--arriving [^{}]*__margins[^{}]*\{[^}]*display: none/);
  expect(css).toMatch(/__margin--right\s*\{[^}]*var\(--picture-x\) \+ var\(--picture-w\)/);
  expect(css).toContain('var(--picture-top) + var(--picture-h)');
  expect(css).toMatch(/__region--right\s*\{[^}]*weathered-rail\.webp/);
  expect(css).toMatch(/__margin\s*\{[^}]*overflow: hidden/);
  for (const side of ['top', 'bottom', 'left', 'right']) {
    expect(css).toContain('surround-frame__margin--' + side);
  }
  expect(css).toMatch(/__margin::before\s*\{[^}]*animation: christmas-snow-far/);
});

it('keeps the wood joints on the column and adds a wreath only to an empty fact slot', () => {
  expect(css).toMatch(/__main\s*\{[^}]*weathered-pine\.webp/);
  expect(css).toMatch(/__stage::before\s*\{[^}]*height: var\(--placard-inset\)[^}]*weathered-pine\.webp/);
  expect(css).toMatch(/__fact-slot:empty\s*\{[^}]*fir-wreath\.webp/);
  expect(css).not.toContain('--joint:');
});

it('advances both snow depths at 30 steps per second and closes each drift loop', () => {
  for (const [layer, seconds, distance] of [['far', 19, 300], ['near', 13, 360]]) {
    const name = 'christmas-snow-' + layer;
    const frames = css.split('@keyframes ' + name + ' {')[1].split('\n}')[0];
    const offsets = [...frames.matchAll(/(\d+)%\s*\{/g)].map(m => Number(m[1]));
    expect(offsets).toEqual(Array.from({ length: 11 }, (_, i) => i * 10));
    expect(frames).toContain('translate3d(0, ' + distance + 'px, 0)');
    const timing = css.split('animation: ' + name + ' ')[1].split(';')[0];
    expect(timing).toContain('steps(' + seconds * 30 / 10 + ')');
  }
});

it('shades the entire outside rail independently of the picture-height snow strips', () => {
  expect(css).toMatch(/__main::before\s*\{[^}]*inset-block: 0;[^}]*width: var\(--outside\);[^}]*linear-gradient/);
  expect(css).not.toMatch(/__margin--(?:right|left)\s*\{[^}]*box-shadow:\s*inset/);
});
