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

async function show(station, url) {
  await allowFrame(station);
  document.querySelector('section').hidden = true;
  const frame = document.createElement('iframe');
  frame.title = 'Dayside Station';
  frame.allow = 'publickey-credentials-get';
  frame.src = url;
  document.body.append(frame);
}

/** What the page's feature would open for the current tab. */
async function fromTab(station) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let path = null;
  await features.find(f => f.button)?.button({ title: tab?.title, url: tab?.url }, { open: async asked => { path = asked; } });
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
  if (surface === 'window') return inWindow();
  if (await chrome.permissions.contains(stationAccess(station))) return show(station, url);
  document.querySelector('section').hidden = false;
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
