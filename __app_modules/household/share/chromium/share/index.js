import { bookmarkletSettings } from './bookmarklet.js';

// The fragment never reaches a server log. The web app removes it before startup.
export function sharePath({ url, text, title }) {
  const value = text || url;
  if (!value?.trim() || value.length > 16384) return null;
  if (!text && !/^https?:\/\//i.test(url)) return null;
  return '/share#' + new URLSearchParams(text ? { text } : { url, ...(title?.trim() && { title: title.trim().slice(0, 300) }) });
}

export async function openShare(input, context) {
  const path = sharePath(input);
  return path ? context.open(path, { panel: true }) : false;
}

export default {
  id: 'share',
  // A page with no web address, such as a new tab, still gets the share view to paste into.
  button: (tab, context) => context.open(sharePath(tab) ?? '/share', { panel: true }),
  // `ds` and anything after it. The station suggests where it belongs; the person confirms.
  typed: (text, context) => openShare({ text }, context),
  settings: bookmarkletSettings,
  menus: [{
    id: 'send', label: 'Share to Dayside', contexts: ['link', 'page', 'selection'],
    run: ({ selection, link, url, title }, context) =>
      openShare({ text: selection, url: link || url, title: link ? '' : title }, context),
  }],
};
