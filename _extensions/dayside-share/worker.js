import { shareAddress, stationOrigin } from './destination.js';

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.create({
    id: 'dayside', title: 'Share to Dayside', contexts: ['link', 'page', 'selection'],
    documentUrlPatterns: ['https://*/*', 'http://*/*']
  });
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

async function openShare(input) {
  const { station } = await chrome.storage.local.get('station');
  if (!stationOrigin(station)) return chrome.runtime.openOptionsPage();
  const url = shareAddress(station, input);
  if (url) await chrome.tabs.create({ url });
}

chrome.action.onClicked.addListener(tab => openShare({ url: tab.url }));
chrome.contextMenus.onClicked.addListener(info => {
  if (info.menuItemId === 'dayside') openShare({ text: info.selectionText, url: info.linkUrl || info.pageUrl });
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && sender.frameId === 0
      && /^https:\/\/(www|music)\.youtube\.com\//.test(sender.url)
      && message?.type === 'youtube' && /^https:\/\/(youtu\.be|(?:www|music)\.youtube\.com)\//.test(message.url)) {
    openShare({ url: message.url });
  }
});
