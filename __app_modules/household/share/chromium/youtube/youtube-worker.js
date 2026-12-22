import { openShare } from '../share/index.js';

export default {
  id: 'youtube',
  onMessage(message, sender, context) {
    if (sender.frameId === 0 && /^https:\/\/(www|music)\.youtube\.com\//.test(sender.url)
        && message?.type === 'youtube' && /^https:\/\/(youtu\.be|(?:www|music)\.youtube\.com)\//.test(message.url)) {
      return openShare({ url: message.url }, context);
    }
  },
};
