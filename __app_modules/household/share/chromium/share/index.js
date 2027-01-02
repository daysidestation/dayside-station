import { pageSelection } from '../../../../../shared/contracts/pageSelection.mjs';
import { bookmarkletSettings } from './bookmarklet.js';
import { hasScreens, knownSite, SITE_PATTERNS } from './known-sites.js';
import { KEY, mapped, taughtPages } from './site-mapping.js';
import { pagePosition, pausePage } from './page-media.js';
import { pageHtml } from './page-text.js';
import { siteSettings } from './site-settings.js';

// The fragment never reaches a server log. The web app removes it before startup.
export function sharePath({ url, text, title, play = [], missed = [], ...found }) {
  const value = text || url;
  if (!value?.trim() || value.length > 16384) return null;
  if (!text && !/^https?:\/\//i.test(url)) return null;
  // Words taken from a page say which one: they become a note with that source.
  if (text) return '/share#' + new URLSearchParams({ text, ...(/^https?:/i.test(url) && url.length <= 2048 && { source: url }) });
  const { name, cover, length, author } = found;
  const fields = { url, title: title?.trim().slice(0, 300), name, cover, length, author, missed: missed.join() };
  return '/share#' + new URLSearchParams([...Object.entries(fields).filter(([, value]) => value), ...play.map(id => ['play', id])]);
}

/** `tab` is the tab that shows `url`, where there is one: the person's own mapping for the site may read its page. */
const withMapping = async ({ tab = null, ...input }, { browser }) =>
  input.text || !input.url || !browser ? input : { ...input, ...await mapped(browser, input.url, tab) };

/** What is selected in this tab, in whichever frame of it: `{ text, html }`, or null. Chrome's own pages answer nothing. */
async function selected(tabId, browser) {
  if (!tabId || !browser?.scripting) return null;
  const answers = await browser.scripting.executeScript({ target: { tabId, allFrames: true }, func: pageSelection }).catch(() => []);
  return answers.map(({ result }) => result).find(Boolean) ?? null;
}
/** What an address cannot hold: the part of the page the words stand in. */
const along = found => (found?.html ? { html: found.html } : null);

export async function openShare(input, context, carry = null) {
  const path = sharePath(await withMapping(input, context));
  return path ? context.open(path, { panel: true, carry }) : false;
}

export default {
  id: 'share',
  // A page with no web address, such as a new tab, still gets the share view to paste into.
  // Words selected in the page are what is shared; with none, the page itself is.
  async button({ id, url, title }, context) {
    const found = await selected(id, context.browser);
    // Too many words to send are not cut short: the page is shared, with all of them in it.
    const words = found && sharePath({ text: found.text, url });
    if (words) return context.open(words, { panel: true, carry: along(found) });
    return context.open(sharePath(await withMapping({ url, title, tab: id }, context)) ?? '/share', { panel: true });
  },
  /** Whether the station's page for this address will have a Screen tab. */
  hasScreens,
  /** How far the page in this tab has played: `{ seconds, length }`, or null. A player in a frame of the page counts too. */
  async position(tabId, { browser }) {
    const answers = await browser.scripting.executeScript({ target: { tabId, allFrames: true }, func: pagePosition }).catch(() => []);
    const found = answers.map(({ result }) => result).filter(Boolean).sort((a, b) => b.playing - a.playing || b.area - a.area)[0];
    return found ? { seconds: found.seconds, length: found.length } : null;
  },
  /** The page in this tab as the person sees it, for the station to find its article in. */
  async html(tabId, { browser }) {
    const [answer] = await browser.scripting.executeScript({ target: { tabId }, func: pageHtml }).catch(() => []);
    return answer?.result || null;
  },
  /** A screen plays what the page in this tab shows, so the page stops. A page that will not be reached plays on. */
  playing: (tabId, { browser }) =>
    browser.scripting.executeScript({ target: { tabId, allFrames: true }, func: pausePage }).catch(() => {}),
  // `ds` and words after it: pressing Enter there was the decision, so they are saved as a note at once. A link still asks where it goes.
  async typed(text, context) {
    const path = sharePath({ text });
    return path ? context.open(path + '&now=1', { panel: true }) : false;
  },
  async settings(root, browser) {
    const sections = [siteSettings, bookmarkletSettings].map(fill => [fill, document.createElement('section')]);
    root.replaceWith(...sections.map(([, section]) => section));
    for (const [fill, section] of sections) await fill(section, browser);
  },
  menus: [{
    id: 'send', label: 'Share to Dayside', contexts: ['link', 'page', 'selection'],
    // Chrome's menu hands selected words over as one line; the page still has their line breaks.
    run: async ({ selection, link, url, title, tab }, context) => {
      const found = selection ? await selected(tab, context.browser) : null;
      return openShare({ text: selection && (found?.text || selection), url: link || url, title: link ? '' : title, tab: link ? null : tab }, context, along(found));
    },
  }, {
    // The share view opens on its Screen tab for these addresses.
    id: 'screen', label: 'Send to a screen', contexts: ['media'],
    sites: async browser => [...SITE_PATTERNS, ...await taughtPages(browser)], follows: KEY,
    // A player set into another site's page is what was pointed at, not the page around it.
    run: ({ frameUrl, url, title, tab }, context) =>
      openShare(frameUrl && !knownSite(url, title) && knownSite(frameUrl) ? { url: frameUrl } : { url, title, tab }, context),
  }],
};
