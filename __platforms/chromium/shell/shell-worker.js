import { pairWithInstaller, startWorker } from './background.js';
import { features } from './features.js';
import { menuItems, menusOf } from './menus.js';
import { savedStation, stationContext } from './station.js';

const context = stationContext(chrome);
const typed = features.find(f => f.typed)?.typed;
const menus = menusOf(features);

// One rebuild at a time: two at once would register an item twice.
let built = Promise.resolve();
const buildMenus = () => built = built.catch(() => {}).then(async () => {
  const { menu } = await chrome.storage.local.get('menu');
  const items = await Promise.all(menuItems(menus, menu).map(async item =>
    ({ ...item, documentUrlPatterns: await menus.get(item.id).sites?.(chrome) ?? ['https://*/*', 'http://*/*'] })));
  await chrome.contextMenus.removeAll();
  for (const item of items) chrome.contextMenus.create(item);
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && (changes.menu || [...menus.values()].some(({ follows }) => changes[follows]))) buildMenus(); });
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await buildMenus();
  if (reason === 'install' && !await savedStation(chrome)) chrome.runtime.openOptionsPage();
});
chrome.contextMenus.onClicked.addListener((info, tab) => menus.get(info.menuItemId)?.run({
  title: tab?.title, url: info.pageUrl, frameUrl: info.frameUrl, link: info.linkUrl, selection: info.selectionText, tab: tab?.id,
  picture: info.mediaType === 'image' ? info.srcUrl : undefined, frame: info.frameId, window: tab?.windowId,
}, context));

chrome.omnibox.setDefaultSuggestion({ description: typed ? 'Save to your notes, or share a link' : 'This build takes no typed text' });
chrome.omnibox.onInputEntered.addListener(async input => {
  const text = input.trim();
  // What was typed is kept: the unsent page opens with it when nothing could take it.
  if (!text || !typed || await typed(text, context) === false)
    await chrome.tabs.create({ url: chrome.runtime.getURL('unsent.html') + '#' + encodeURIComponent(input) });
});

// Started when there is a station and something to do. One address for as long as this worker lives: another one
// reloads the extension (options.js).
let working = null;
const work = async run => {
  const station = await savedStation(chrome);
  if (!station) return undefined;
  return run(working ??= startWorker(chrome, station));
};
/** A program that sets this browser up leaves its address beside these files, and takes it away when it is done. */
async function paired() {
  const { installer } = await fetch(chrome.runtime.getURL('pair.json')).then(answer => answer.json(), () => ({}));
  return installer ? pairWithInstaller(installer) : false;
}
/** What there is to do at a start, and whenever the popout opens. One at a time: two would pair twice. */
let beginning = null;
const begin = () => beginning ??= start().finally(() => { beginning = null; });
const start = async () => {
  await work(async app => {
    const fresh = await paired().catch(() => false);
    await app.signIn(fresh).catch(() => {});
    await app.show();
    await app.deliver();
  });
};
// Settings restarted the extension for another station (options.js), and comes back.
chrome.storage.local.get('openSettings').then(async ({ openSettings }) => {
  if (!openSettings) return;
  await chrome.storage.local.remove('openSettings');
  await chrome.runtime.openOptionsPage();
  await begin();
});
chrome.runtime.onStartup.addListener(() => begin());
chrome.runtime.onInstalled.addListener(() => begin());
chrome.alarms.onAlarm.addListener(alarm => work(app => app.onAlarm(alarm)));
self.addEventListener('online', () => work(app => app.deliver()));

chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== chrome.runtime.id) return undefined;
  // From this extension's own pages only: a script in a web page has a tab's address.
  if (message?.dispatch && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    work(async app => {
      if (message.dispatch === 'begin') return begin();
      if (message.dispatch === 'paired') await app.signIn(true).catch(() => {});
      return app.deliver();
    }).catch(() => {}).then(() => answer(true));
    return true;
  }
  for (const feature of features) feature.onMessage?.(message, sender, context);
  return undefined;
});
