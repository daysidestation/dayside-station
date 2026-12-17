import { describe, it, expect } from 'vitest';
import { normalLayout } from './normalLayoutFooter.js';

describe('normalLayout', () => {
  it('a 1920x1080 garage screen with the 250 px sidebar keeps a footer (no snap)', () => {
    const l = normalLayout({ totalW: 1920, totalH: 1080, sidebarW: 250 });
    expect(l.videoW).toBe(1670);
    expect(l.videoH).toBe(939);
    expect(l.footerHeight).toBe(141);
    expect(l.snapsToFullscreen).toBe(false);
  });

  it('a screen too short for a footer snaps to fullscreen', () => {
    // 1920 - 250 = 1670 wide -> 939 tall; a 960-tall screen leaves 21 px (2 %).
    expect(normalLayout({ totalW: 1920, totalH: 960, sidebarW: 250 }).snapsToFullscreen).toBe(true);
  });

  it('a video clamped by height leaves no footer and snaps', () => {
    expect(normalLayout({ totalW: 3000, totalH: 800, sidebarW: 250 })).toMatchObject({ videoH: 800, footerHeight: 0, snapsToFullscreen: true });
  });
});
