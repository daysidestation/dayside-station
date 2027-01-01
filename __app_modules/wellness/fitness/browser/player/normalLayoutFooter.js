/** The least of the screen's height the footer gets: a wide, short window shrinks the video instead. */
export const FOOTER_MIN_RATIO = 0.12;

/**
 * The fitness player's layout for a viewport of totalW x totalH: a 16:9 video beside
 * a sidebar of sidebarW, and the footer under it in what height is left. `footer: false`
 * is fullscreen, where the video may take the whole height.
 */
export function normalLayout({ totalW, totalH, sidebarW, footer = true }) {
  const roomH = footer ? totalH - Math.round(totalH * FOOTER_MIN_RATIO) : totalH;
  const videoW = Math.max(0, Math.min(totalW - sidebarW, roomH * 16 / 9));
  const videoH = Math.max(0, Math.round(videoW * 9 / 16));
  return { videoW: Math.round(videoW), videoH, footerHeight: footer ? Math.max(0, totalH - videoH) : 0 };
}
