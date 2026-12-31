import { describe, it, expect } from 'vitest';
import { normalLayout } from './normalLayoutFooter.js';

describe('normalLayout', () => {
  it('a 1920x1080 screen with the 250 px sidebar gives the footer what the video leaves', () => {
    expect(normalLayout({ totalW: 1920, totalH: 1080, sidebarW: 250 })).toEqual({ videoW: 1670, videoH: 939, footerHeight: 141 });
  });

  it.each([[1920, 950], [1920, 970], [1600, 768], [2560, 1300], [3000, 800]])('a wide %ix%i window keeps a footer by shrinking the video', (totalW, totalH) => {
    const { videoW, videoH, footerHeight } = normalLayout({ totalW, totalH, sidebarW: 250 });
    expect(footerHeight / totalH).toBeGreaterThanOrEqual(0.119);
    expect(videoH + footerHeight).toBe(totalH);
    expect(videoW).toBeLessThanOrEqual(totalW - 250);
    expect(Math.abs(videoW / videoH - 16 / 9)).toBeLessThan(0.01);
  });

  it('with no footer (fullscreen) the video takes the whole height', () => {
    expect(normalLayout({ totalW: 1920, totalH: 960, sidebarW: 0, footer: false })).toEqual({ videoW: 1707, videoH: 960, footerHeight: 0 });
  });
});
