export function stationOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}

/** The person's station, or null. A build made for one household brings its address in station.json, which counts until another one is saved. */
export async function savedStation(browser) {
  const { station } = await browser.storage.local.get('station');
  if (station) return stationOrigin(station);
  const built = await (async () => stationOrigin((await (await fetch(browser.runtime.getURL('station.json'))).json()).station))().catch(() => null);
  if (built) await browser.storage.local.set({ station: built });
  return built;
}

/** The match pattern for the station's own pages. A pattern names no port. */
export const stationAccess = station => ({ origins: [`https://${new URL(station).hostname}/*`] });

const WINDOW = { width: 440, height: 680 };

/** For a person who does not want the popout: the same screens in one small window at a time. popup.js takes `entry` and `carry` up from here. */
export async function openWindow(browser, entry, carry = null) {
  await browser.storage.session.set({ popout: entry, carry });
  const { panel } = await browser.storage.session.get('panel');
  if (panel) await browser.windows.remove(panel).catch(() => {}); // already closed by hand
  const over = await browser.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  const place = over?.width ? { left: Math.max(0, over.left + over.width - WINDOW.width - 16), top: Math.max(0, over.top + 72) } : {};
  const create = at => browser.windows.create({ url: browser.runtime.getURL('popup.html') + '#window', type: 'popup', ...WINDOW, ...at });
  // Chromium refuses a place that is mostly off the screen, as when the browser hangs over an edge.
  const { id } = await create(place).catch(() => create());
  await browser.storage.session.set({ panel: id });
}

/** The popout under the toolbar button. popup.js picks the path up from here. */
async function openPopout(browser, url, carry) {
  if ((await browser.storage.local.get('surface')).surface === 'window') return openWindow(browser, url, carry);
  await browser.storage.session.set({ popout: url, carry });
  try { await browser.action.openPopup(); } catch {
    // No focused browser window to hang it from.
    await openWindow(browser, url, carry);
  }
}

/** What a feature gets. It names a path on the station and never learns the address. */
export function stationContext(browser) {
  return {
    /** For the access a feature's own index.json asks for. */
    browser,
    /**
     * Answers false, after opening Settings, when no station is saved yet.
     * `panel` opens it in the popout under the toolbar button, so the person keeps their page.
     * `carry` goes along with it, for what an address cannot hold: at most 9 MB, and only as long as the browser runs.
     */
    async open(path, { panel = false, carry = null } = {}) {
      const station = await savedStation(browser);
      if (!station) {
        // Settings says why it opened.
        await browser.storage.session?.set({ wanted: true });
        await browser.runtime.openOptionsPage();
        return false;
      }
      const url = new URL(path, station);
      if (url.origin !== station) throw new Error('Path leaves the station');
      await (panel ? openPopout(browser, url.href, carry) : browser.tabs.create({ url: url.href }));
      return true;
    },
  };
}
