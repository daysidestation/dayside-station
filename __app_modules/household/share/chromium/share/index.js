// The fragment never reaches a server log. The web app removes it before startup.
export function sharePath({ url, text }) {
  const value = text || url;
  if (!value?.trim() || value.length > 16384) return null;
  if (!text && !/^https?:\/\//i.test(url)) return null;
  return '/share#' + new URLSearchParams(text ? { text } : { url });
}

export async function openShare(input, context) {
  const path = sharePath(input);
  if (path) await context.open(path);
}

export default {
  id: 'share',
  actions: [{ label: 'Share this page', run: (tab, context) => openShare({ url: tab.url }, context) }],
  menus: [{
    id: 'send', label: 'Share to Dayside', contexts: ['link', 'page', 'selection'],
    run: ({ selection, link, url }, context) => openShare({ text: selection, url: link || url }, context),
  }],
};
