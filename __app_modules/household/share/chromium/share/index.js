import { bookmarkletSettings } from './bookmarklet.js';
import { hasScreens } from './known-sites.js';
import { mapped } from './site-mapping.js';
import { pagePosition, pausePage } from './page-media.js';
import { siteSettings } from './site-settings.js';

// The fragment never reaches a server log. The web app removes it before startup.
export function sharePath({ url, text, title, play = [], missed = [], ...found }) {
  const value = text || url;
  if (!value?.trim() || value.length > 16384) return null;
  if (!text && !/^https?:\/\//i.test(url)) return null;
  if (text) return '/share#' + new URLSearchParams({ text });
  const { name, cover, length, author } = found;
  const fields = { url, title: title?.trim().slice(0, 300), name, cover, length, author, missed: missed.join() };
  return '/share#' + new URLSearchParams([...Object.entries(fields).filter(([, value]) => value), ...play.map(id => ['play', id])]);
}

/** `tab` is the tab that shows `url`, where there is one: the person's own mapping for the site may read its page. */
const withMapping = async ({ tab = null, ...input }, { browser }) =>
  input.text || !input.url || !browser ? input : { ...input, ...await mapped(browser, input.url, tab) };

export async function openShare(input, context) {
  const path = sharePath(await withMapping(input, context));
  return path ? context.open(path, { panel: true }) : false;
}

export default {
  id: 'share',
  // A page with no web address, such as a new tab, still gets the share view to paste into.
  button: async ({ id, url, title }, context) =>
    context.open(sharePath(await withMapping({ url, title, tab: id }, context)) ?? '/share', { panel: true }),
  /** Whether the station's page for this address will have a Screen tab. */
  hasScreens,
  /** How far the page in this tab has played: `{ seconds, length }`, or null. A player in a frame of the page counts too. */
  async position(tabId, { browser }) {
    const answers = await browser.scripting.executeScript({ target: { tabId, allFrames: true }, func: pagePosition }).catch(() => []);
    const found = answers.map(({ result }) => result).filter(Boolean).sort((a, b) => b.playing - a.playing || b.area - a.area)[0];
    return found ? { seconds: found.seconds, length: found.length } : null;
  },
  /** A screen plays what the page in this tab shows, so the page stops. A page that will not be reached plays on. */
  playing: (tabId, { browser }) =>
    browser.scripting.executeScript({ target: { tabId, allFrames: true }, func: pausePage }).catch(() => {}),
  // `ds` and anything after it. The station suggests where it belongs; the person confirms.
  typed: (text, context) => openShare({ text }, context),
  async settings(root, browser) {
    const sections = [siteSettings, bookmarkletSettings].map(fill => [fill, document.createElement('section')]);
    root.replaceWith(...sections.map(([, section]) => section));
    for (const [fill, section] of sections) await fill(section, browser);
  },
  menus: [{
    id: 'send', label: 'Share to Dayside', contexts: ['link', 'page', 'selection'],
    run: ({ selection, link, url, title, tab }, context) =>
      openShare({ text: selection, url: link || url, title: link ? '' : title, tab: link ? null : tab }, context),
  }],
};
