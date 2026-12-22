import { openShare } from '../share/index.js';

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && sender.frameId === 0
      && /^https:\/\/(www|music)\.youtube\.com\//.test(sender.url)
      && message?.type === 'youtube' && /^https:\/\/(youtu\.be|(?:www|music)\.youtube\.com)\//.test(message.url)) {
    openShare({ url: message.url });
  }
});
