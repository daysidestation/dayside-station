import { features } from './features.js';
import { menuItems, menusOf } from './menus.js';
import { stationContext } from './station.js';

const context = stationContext(chrome);
const typed = features.find(f => f.typed)?.typed;
const menus = menusOf(features);

// One rebuild at a time: two at once would register an item twice.
let built = Promise.resolve();
const buildMenus = () => built = built.catch(() => {}).then(async () => {
  const { menu } = await chrome.storage.local.get('menu');
  await chrome.contextMenus.removeAll();
  for (const item of menuItems(menus, menu))
    chrome.contextMenus.create({ ...item, documentUrlPatterns: ['https://*/*', 'http://*/*'] });
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.menu) buildMenus(); });
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await buildMenus();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.contextMenus.onClicked.addListener((info, tab) => menus.get(info.menuItemId)?.run({
  title: tab?.title, url: info.pageUrl, link: info.linkUrl, selection: info.selectionText,
}, context));

// The button acts on the page at once. There is no menu to open first.
const pressed = features.find(f => f.button)?.button;
chrome.action.onClicked.addListener(tab => pressed
  ? pressed({ title: tab.title, url: tab.url }, context) : chrome.runtime.openOptionsPage());

chrome.omnibox.setDefaultSuggestion({ description: typed ? 'Send to Dayside' : 'This build takes no typed text' });
chrome.omnibox.onInputEntered.addListener(async input => {
  const text = input.trim();
  // What was typed is kept: the unsent page opens with it when nothing could take it.
  if (!text || !typed || await typed(text, context) === false)
    await chrome.tabs.create({ url: chrome.runtime.getURL('unsent.html') + '#' + encodeURIComponent(input) });
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id) return;
  for (const feature of features) feature.onMessage?.(message, sender, context);
});
