// The popout under the toolbar button: Dispatch's own screens, about the current tab or whatever `ds` or the
// right-click menu left in `popout`. Everything it draws is in this package. Only data comes from the station.
import { startApp } from './app.js';
import { features } from './features.js';
import { openWindow, savedStation, stationAccess } from './station.js';

const inWindow = location.hash === '#window';
document.body.classList.toggle('window', inWindow);

let replaced = false;
const only = id => { if (replaced && id !== '#updated') return; for (const section of document.querySelectorAll('section.shell')) section.hidden = !section.matches(id); };

/**
 * An unpacked extension runs its old manifest until it is reloaded, while its pages already come from the new files.
 * True when it is being reloaded for that; once for each new manifest, so a difference that stays cannot loop.
 */
async function reloading() {
  const sorted = value => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value);
  const text = manifest => JSON.stringify(sorted(manifest));
  const files = text(await fetch(chrome.runtime.getURL('manifest.json')).then(answer => answer.json()));
  if (files === text(chrome.runtime.getManifest())) return false;
  if ((await chrome.storage.local.get('reloadedFor')).reloadedFor === files) return false;
  await chrome.storage.local.set({ reloadedFor: files });
  replaced = true;
  only('#updated');
  document.querySelector('#app').hidden = true;
  setTimeout(() => chrome.runtime.reload(), 1500);
  return true;
}

/** The tab the person was looking at. In a window of its own, that is one of the browser's. */
async function currentTab() {
  if (!inWindow) return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const over = await chrome.windows.getLastFocused({ windowTypes: ['normal'], populate: true }).catch(() => null);
  return over?.tabs?.find(tab => tab.active);
}

const page = address => { try { const url = new URL(address); url.hash = ''; return url.href; } catch { return null; } };

/** What the features can say or do about the page that is shared, for as long as the tab still shows it. */
function pageOf(from, carried) {
  const withPage = async (name, about) => {
    const now = from && await chrome.tabs.get(from.id).catch(() => null);
    if (!now || !page(about) || page(from.url) !== page(about) || (now.url && page(now.url) !== page(about))) return null;
    return await features.find(feature => feature[name])?.[name](from.id, { browser: chrome }) ?? null;
  };
  return {
    /** What the entry could not hold itself. */
    carried,
    position: about => withPage('position', about), html: about => withPage('html', about), playing: about => withPage('playing', about),
    /** Settings, saying which address it is about. */
    async settings(about) {
      await chrome.tabs.create({ url: chrome.runtime.getURL('options.html') + '#' + encodeURIComponent(String(about ?? '').slice(0, 2048)) });
      window.close();
    },
  };
}

/** What the page's feature would open for this tab: `{ entry, carry }`. */
async function fromTab(tab, station) {
  let path = null, carry = null;
  await features.find(f => f.button)?.button({ id: tab?.id, title: tab?.title, url: tab?.url }, { browser: chrome, open: async (asked, given) => { path = asked; carry = given?.carry ?? null; } });
  return { entry: path && new URL(path, station).href, carry };
}

const broken = error => { console.error(error); only('#broken'); };
const settings = async () => { await chrome.runtime.openOptionsPage(); window.close(); };

async function start() {
  // Nothing waits for this: on a busy computer reading that one file can take seconds.
  reloading().catch(() => {});
  const station = await savedStation(chrome);
  const { surface } = await chrome.storage.local.get('surface');
  const { popout, carry: left = null } = await chrome.storage.session.get(['popout', 'carry']);
  await chrome.storage.session.remove(['popout', 'carry']);
  if (!station) return settings();
  const from = await currentTab();
  const { entry, carry } = popout ? { entry: popout, carry: left } : await fromTab(from, station);
  if (!entry || new URL(entry).origin !== station) return settings();
  if (surface === 'window' && !inWindow) { await openWindow(chrome, entry, carry); return window.close(); }
  const allowed = () => chrome.permissions.contains(stationAccess(station));
  const show = () => {
    only('#none');
    return startApp(document.querySelector('#app'), { station, entry, page: pageOf(from, carry), mark: 'icon-128.png', onBroken: broken,
      memory: chrome.storage.session, kept: chrome.storage.local, begin: () => chrome.runtime.sendMessage({ dispatch: 'begin' }), deliver: () => chrome.runtime.sendMessage({ dispatch: 'deliver' }) });
  };
  if (await allowed()) return show();
  only('#ask');
  document.querySelector('#allow').addEventListener('click', async () => {
    // Chromium may close the popout to ask. The answer is kept, so the next press opens it.
    if (await chrome.permissions.request(stationAccess(station))) await show();
  });
}
start().catch(broken);
