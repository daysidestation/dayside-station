/**
 * The fitness player's normal layout: a 16:9 video beside the sidebar, the footer
 * under it in what height is left. When that footer would be under 5 % of the
 * screen the player snaps to fullscreen by itself (FitnessPlayer's layout pass),
 * so asking it to leave fullscreen there changes nothing: the next pass puts it
 * back. One rule for both places.
 */
export const FOOTER_MIN_RATIO = 0.05;

/** The normal layout's video and footer for a viewport of totalW x totalH with a sidebar of sidebarW. */
export function normalLayout({ totalW, totalH, sidebarW }) {
  const availableW = Math.max(0, totalW - sidebarW);
  let videoW = availableW;
  let videoH = videoW * 9 / 16;
  if (videoH > totalH) {
    videoH = totalH;
    videoW = videoH * 16 / 9;
  }
  videoW = Math.max(0, Math.round(videoW));
  videoH = Math.max(0, Math.round(videoH));
  const footerHeight = Math.max(0, totalH - videoH);
  const footerRatio = totalH > 0 ? footerHeight / totalH : 0;
  return { videoW, videoH, footerHeight, footerRatio, snapsToFullscreen: footerRatio < FOOTER_MIN_RATIO };
}
