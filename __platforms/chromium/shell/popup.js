// The popout under the toolbar button: the station's own page, about the current tab
// or whatever `ds` or the right-click menu left in `popout`.
import { features } from './features.js';
import { openWindow, stationAccess, stationOrigin } from './station.js';

const RULE = 1;

/** The station refuses to be framed. This lifts that for this extension's own pages, on that address only. */
async function allowFrame(station) {
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE], addRules: [{
    id: RULE,
    // The station as well: a reload in the popout, and its service worker's own request, come from it.
    condition: { urlFilter: '|' + station + '/', resourceTypes: ['sub_frame', 'xmlhttprequest', 'other'],
      initiatorDomains: [chrome.runtime.id, new URL(station).hostname] },
    action: { type: 'modifyHeaders', responseHeaders: [
      { header: 'content-security-policy', operation: 'set', value: "frame-ancestors 'self' chrome-extension://" + chrome.runtime.id },
      { header: 'x-frame-options', operation: 'remove' },
    ] },
  }] });
}

/** A station that forwards to another address cannot be framed: Chrome's OK covers the saved one only. */
const forwards = url => fetch(url, { redirect: 'manual', cache: 'no-store' }).then(answer => answer.type === 'opaqueredirect', () => false);

async function show(station, url) {
  document.querySelector('#ask').hidden = true;
  if (await forwards(url)) {
    document.querySelector('#address').textContent = new URL(station).hostname;
    document.querySelector('#moved').hidden = false;
    return;
  }
  await allowFrame(station);
  const frame = document.createElement('iframe');
  frame.title = 'Dayside Station';
  frame.allow = 'publickey-credentials-get';
  frame.src = url;
  // The station's page can lead to Settings, saying which address it is about.
  window.addEventListener('message', async ({ source, origin, data }) => {
    if (source !== frame.contentWindow || origin !== station || data?.dayside !== 'settings') return;
    await chrome.tabs.create({ url: chrome.runtime.getURL('options.html') + '#' + encodeURIComponent(String(data.about ?? '').slice(0, 2048)) });
    window.close();
  });
  document.body.append(frame);
}

/** What the page's feature would open for the current tab. */
async function fromTab(station) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let path = null;
  await features.find(f => f.button)?.button({ id: tab?.id, title: tab?.title, url: tab?.url }, { browser: chrome, open: async asked => { path = asked; } });
  return path && new URL(path, station).href;
}

async function start() {
  const { station: saved, surface } = await chrome.storage.local.get(['station', 'surface']);
  const { popout } = await chrome.storage.session.get('popout');
  await chrome.storage.session.remove('popout');
  const station = stationOrigin(saved);
  const url = station && (popout ?? await fromTab(station));
  if (!url || new URL(url).origin !== station) {
    await chrome.runtime.openOptionsPage();
    return window.close();
  }
  const inWindow = async () => { await openWindow(chrome, url); window.close(); };
  document.querySelector('#settings').addEventListener('click', async () => { await chrome.runtime.openOptionsPage(); window.close(); });
  document.querySelector('#anyway').addEventListener('click', inWindow);
  if (surface === 'window') return inWindow();
  if (await chrome.permissions.contains(stationAccess(station))) return show(station, url);
  document.querySelector('#ask').hidden = false;
  document.querySelector('#allow').addEventListener('click', async () => {
    // Chromium may close the popout to ask. The answer is kept, so the next press opens it.
    if (await chrome.permissions.request(stationAccess(station))) await show(station, url);
  });
  document.querySelector('#window').addEventListener('click', async () => {
    await chrome.storage.local.set({ surface: 'window' });
    await inWindow();
  });
}
start();
