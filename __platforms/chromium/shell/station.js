export function stationOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}

const PANEL = { width: 440, height: 680 };

/** One panel at a time: a new one takes the place of the last. */
async function openPanel(browser, url) {
  const { panel } = await browser.storage.session.get('panel');
  if (panel) await browser.windows.remove(panel).catch(() => {}); // already closed by hand
  const over = await browser.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  const place = over?.width ? { left: Math.max(0, over.left + over.width - PANEL.width - 16), top: Math.max(0, over.top + 72) } : {};
  const create = at => browser.windows.create({ url, type: 'popup', ...PANEL, ...at });
  // Chromium refuses a place that is mostly off the screen, as when the browser hangs over an edge.
  const { id } = await create(place).catch(() => create());
  await browser.storage.session.set({ panel: id });
}

/** What a feature gets. It names a path on the station and never learns the address. */
export function stationContext(browser) {
  return {
    /**
     * Answers false, after opening Settings, when no station is saved yet.
     * `panel` opens a small window by the toolbar, so the person keeps their page. The
     * station refuses to be framed, so it cannot be a popup on the button itself.
     */
    async open(path, { panel = false } = {}) {
      const station = stationOrigin((await browser.storage.local.get('station')).station);
      if (!station) {
        await browser.runtime.openOptionsPage();
        return false;
      }
      const url = new URL(path, station);
      if (url.origin !== station) throw new Error('Path leaves the station');
      await (panel ? openPanel(browser, url.href) : browser.tabs.create({ url: url.href }));
      return true;
    },
  };
}
