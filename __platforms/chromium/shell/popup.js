// The popout under the toolbar button: the station's own page, about the current tab
// or whatever `ds` or the right-click menu left in `popout`.
import { features } from './features.js';
import { openWindow, stationAccess, stationOrigin } from './station.js';

const RULE = 1;
const RETRY_MS = 2000;
const SLOW_MS = 4000;
const SILENT_MS = 3000;

/** One thing at a time in the popout, and never nothing: an empty one is a speck under the button. */
const only = id => { for (const section of document.querySelectorAll('section')) section.hidden = !id || !section.matches(id); };
const say = text => { only('#waiting'); document.querySelector('#waiting [role=status]').textContent = text; };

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
  say('Dispatch was updated. Press its button again.');
  setTimeout(() => chrome.runtime.reload(), 1500);
  return true;
}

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

/**
 * Whether the station answers, and where it forwards `url` when that is another address.
 * Another address cannot be framed: Chrome's OK covers the saved one only.
 */
async function ask(station, url) {
  let heard;
  const forwarded = new Promise(done => {
    heard = ({ responseHeaders }) => done(responseHeaders.find(({ name }) => name.toLowerCase() === 'location')?.value ?? null);
  });
  chrome.webRequest.onHeadersReceived.addListener(heard, { urls: stationAccess(station).origins, types: ['xmlhttprequest'] }, ['responseHeaders']);
  try {
    const { status, type } = await fetch(url, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    // While a station restarts, whatever stands in front of it answers with a 5xx page of its own.
    if (type !== 'opaqueredirect') return { up: status < 500, next: null };
    // The answer can be here before Chrome has said where it leads.
    const to = await Promise.race([forwarded, new Promise(done => { setTimeout(done, 2000, null); })]);
    const next = to && new URL(to, url);
    return { up: true, next: next && next.origin !== station && stationOrigin(next.origin) ? next.href : null };
  } catch { return { up: false, next: null }; } finally { chrome.webRequest.onHeadersReceived.removeListener(heard); }
}

/** The station's page as it will stand, drawn from the address alone: it is here before that page is. */
function sketch(url) {
  const shared = new URLSearchParams(new URL(url).hash.slice(1));
  const link = shared.get('url');
  const host = link && URL.canParse(link) ? new URL(link).hostname : '';
  const words = shared.get('text');
  const plays = host && features.some(feature => feature.hasScreens?.(url));
  document.querySelector('#waiting').dataset.of = plays ? 'link' : link ? 'page' : words ? 'words' : 'nothing';
  for (const id of ['#about', '#page']) document.querySelector(id).textContent = shared.get('title') || host;
  for (const id of ['#from', '#page-from']) document.querySelector(id).textContent = host.replace(/^www\./, '');
  document.querySelector('#waiting .well').textContent = words ?? '';
}

// The tab the popout was opened from, and the page it showed then.
let from = null;
const page = address => { try { const url = new URL(address); url.hash = ''; return url.href; } catch { return null; } };

/** The tab that shows `about`, when that is the one the popout was opened from and it has not moved on since. */
async function tabOf(about) {
  const now = from && await chrome.tabs.get(from.id).catch(() => null);
  return page(about) && page(from?.url) === page(about) && (!now?.url || page(now.url) === page(about)) ? from.id : null;
}

/** What a feature can say or do about the page that is being shared: `position`, `html` or `playing`. */
async function withPage(name, about) {
  const tab = await tabOf(String(about ?? ''));
  return tab === null ? null : await features.find(feature => feature[name])?.[name](tab, { browser: chrome }) ?? null;
}

/** The station's page in its frame, over the drawing of it and unseen until it has something to show. */
function frameOf(station, url, answers) {
  const frame = document.createElement('iframe');
  frame.title = 'Dayside Station';
  frame.allow = 'publickey-credentials-get';
  frame.src = url;
  frame.className = 'unseen';
  const reveal = () => {
    if (!frame.isConnected) return;
    frame.className = '';
    only(null);
  };
  // The page says when it can be seen. One that never does is shown a while after it has loaded.
  frame.addEventListener('load', async () => { if ((await answers).up) setTimeout(reveal, SILENT_MS); });
  const hear = async ({ source, origin, data }) => {
    if (source !== frame.contentWindow || origin !== station) return;
    if (data?.dayside) reveal();
    if (data?.dayside === 'playing') return withPage('playing', data.about);
    if (data?.dayside === 'where') return source.postMessage({ dayside: 'at', about: data.about, position: await withPage('position', data.about) }, station);
    if (data?.dayside === 'read') return source.postMessage({ dayside: 'page', about: data.about, html: await withPage('html', data.about) }, station);
    // The station's page can lead to Settings, saying which address it is about.
    if (data?.dayside !== 'settings') return;
    await chrome.tabs.create({ url: chrome.runtime.getURL('options.html') + '#' + encodeURIComponent(String(data.about ?? '').slice(0, 2048)) });
    window.close();
  };
  window.addEventListener('message', hear);
  document.body.append(frame);
  return () => { frame.remove(); window.removeEventListener('message', hear); };
}

async function show(station, url) {
  only('#waiting');
  await allowFrame(station);
  // The page loads while the station is asked, so that asking costs no time when all is well.
  let answers = ask(station, url);
  let drop = frameOf(station, url, answers);
  let { up, next } = await answers;
  while (!up) {
    drop();
    say('Your station is not answering. It may be restarting. This opens as soon as it is back.');
    await new Promise(done => { setTimeout(done, RETRY_MS); });
    answers = ask(station, url);
    ({ up, next } = await answers);
    if (up) drop = frameOf(station, url, answers);
  }
  if (next) drop();
  // A station that has moved keeps the page. Anything else, such as a sign-in service, needs a window of its own.
  if (next && new URL(next).pathname !== new URL(url).pathname) {
    only('#elsewhere');
    document.querySelector('#anyway').onclick = async () => { await openWindow(chrome, url); window.close(); };
    return;
  }
  if (next) {
    const { origin, hostname, pathname, search } = new URL(next);
    // The part after # is never sent, so a forwarding address does not give it back.
    const there = origin + pathname + search + new URL(url).hash;
    document.querySelector('#address').textContent = hostname;
    only('#moved');
    document.querySelector('#use').onclick = async () => {
      // Asked first: Chrome only asks while the press is fresh. It may close the popout, so the address is kept meanwhile.
      const asked = chrome.permissions.request(stationAccess(origin)).catch(() => false);
      await chrome.storage.local.set({ station: origin });
      const allowed = await asked;
      if (hostname !== new URL(station).hostname) await chrome.permissions.remove(stationAccess(station)).catch(() => {});
      if (allowed) return show(origin, there);
      await openWindow(chrome, there);
      window.close();
    };
    return;
  }
}

/** What the page's feature would open for the current tab. */
async function fromTab(station) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let path = null;
  await features.find(f => f.button)?.button({ id: tab?.id, title: tab?.title, url: tab?.url }, { browser: chrome, open: async asked => { path = asked; } });
  return path && new URL(path, station).href;
}

async function start() {
  setTimeout(() => { const line = document.querySelector('#waiting [role=status]'); line.textContent ||= 'Opening your station…'; }, SLOW_MS);
  // Nothing waits for this: on a busy computer reading that one file can take seconds.
  reloading().then(yes => { if (yes) document.querySelector('iframe')?.remove(); }).catch(() => {});
  const { station: saved, surface } = await chrome.storage.local.get(['station', 'surface']);
  const { popout } = await chrome.storage.session.get('popout');
  await chrome.storage.session.remove('popout');
  const station = stationOrigin(saved);
  [from] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = station && (popout ?? await fromTab(station));
  if (!url || new URL(url).origin !== station) {
    await chrome.runtime.openOptionsPage();
    return window.close();
  }
  sketch(url);
  const inWindow = async () => { await openWindow(chrome, url); window.close(); };
  if (surface === 'window') return inWindow();
  if (await chrome.permissions.contains(stationAccess(station))) return show(station, url);
  only('#ask');
  document.querySelector('#allow').addEventListener('click', async () => {
    // Chromium may close the popout to ask. The answer is kept, so the next press opens it.
    if (await chrome.permissions.request(stationAccess(station))) await show(station, url);
  });
  document.querySelector('#window').addEventListener('click', async () => {
    await chrome.storage.local.set({ surface: 'window' });
    await inWindow();
  });
}
start().catch(error => {
  console.error(error);
  say('This could not open. Reload Dayside Dispatch in chrome://extensions, then try again.');
});
