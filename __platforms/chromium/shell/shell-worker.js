import { features } from './features.js';
import { commandsOf, describe, parse, runCommand } from './commands.js';
import { menuItems, menusOf } from './menus.js';
import { stationContext } from './station.js';

const context = stationContext(chrome);
const commands = commandsOf(features);
const menus = menusOf(features);
const escape = text => text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const read = async input => parse(input, commands, (await chrome.storage.local.get('defaultCommand')).defaultCommand);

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

chrome.omnibox.onInputChanged.addListener(async (input, suggest) => {
  chrome.omnibox.setDefaultSuggestion({ description: escape(describe(await read(input))) });
  suggest(input.trim() ? [] : commands.map(c => ({ content: c.code + ' ', description: escape(c.code + '  ' + describe({ command: c })) })));
});
chrome.omnibox.onInputEntered.addListener(async input => {
  // What was typed is kept: the capture page opens with it when nothing could take it.
  if (!await runCommand(await read(input), context))
    await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') + '#' + encodeURIComponent(input) });
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id) return;
  for (const feature of features) feature.onMessage?.(message, sender, context);
});
