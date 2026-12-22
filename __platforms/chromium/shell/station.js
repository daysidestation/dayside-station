export function stationOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}

/** What a feature gets. It names a path on the station and never learns the address. */
export function stationContext(browser) {
  return {
    /** Answers false, after opening Settings, when no station is saved yet. */
    async open(path) {
      const station = stationOrigin((await browser.storage.local.get('station')).station);
      if (!station) {
        await browser.runtime.openOptionsPage();
        return false;
      }
      const url = new URL(path, station);
      if (url.origin !== station) throw new Error('Path leaves the station');
      await browser.tabs.create({ url: url.href });
      return true;
    },
  };
}
