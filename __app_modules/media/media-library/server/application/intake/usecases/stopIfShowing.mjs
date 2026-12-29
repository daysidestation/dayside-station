/**
 * Stop a screen's player when it may be showing `contentId`:
 *   - it reports `contentId` → stopped;
 *   - it reports other content (the household put something else on since)
 *     → left alone;
 *   - its state is unknown (no snapshot) → stopped only when `routed` (this
 *     process loaded the phone there), so the phone's audio does not keep
 *     playing in that room; a screen never routed to is left alone.
 * Never throws.
 *
 * @param {{ routed?: boolean }} [options]
 * @returns {Promise<boolean>} true when a stop was sent and landed
 */
export async function stopIfShowing(screens, screen, contentId, logger, sourceId, { routed = false } = {}) {
  let showing = null;
  try { showing = screens.showing(screen) ?? null; } catch { showing = null; }
  if (showing ? showing !== contentId : !routed) {
    logger.info?.('intake.screen.left_alone', { sourceId, screen, showing });
    return false;
  }
  try {
    const result = await screens.stop(screen);
    if (result && result.ok === false) {
      logger.warn?.('intake.screen.stop_failed', { sourceId, screen, error: result.error ?? null });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn?.('intake.screen.stop_failed', { sourceId, screen, error: err?.message });
    return false;
  }
}

export default stopIfShowing;

/**
 * The screen a source's audio is on: the one it was routed to, or — when
 * nothing was routed this run (present at boot, or loaded by hand) — its
 * default screen, but only when that screen reports showing it.
 *
 * @returns {{ screen: string|null, known: boolean }} known: true when routed
 */
export function locateScreen({ routes, screens, getConfig, sourceId, routeFor }) {
  const routed = routes.screenOf(sourceId);
  if (routed) return { screen: routed, known: true };
  let config = null;
  try { config = getConfig?.() ?? null; } catch { config = null; }
  const { screen } = routeFor(config, sourceId);
  if (!screen) return { screen: null, known: false };
  let showing = null;
  try { showing = screens.showing(screen) ?? null; } catch { showing = null; }
  return showing === `intake:${sourceId}` ? { screen, known: false } : { screen: null, known: false };
}
