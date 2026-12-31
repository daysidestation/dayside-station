import { pageSelection } from '../../../../../shared/contracts/pageSelection.mjs';

const bare = text => text.replace(/\s+/g, '');

/**
 * The selected words with their line breaks, `{ text, carry }`: Chrome's menu hands them over as one line. `carry` is the part of the
 * page they stand in, for its lists, tables and links. The menu's own words alone, where the page answers with others.
 */
export async function takeText({ selection = '', tab, frame }, { browser }) {
  const [answer] = tab && browser?.scripting
    ? await browser.scripting.executeScript({ target: { tabId: tab, frameIds: [frame ?? 0] }, func: pageSelection }).catch(() => []) : [];
  const { text = '', html = '' } = answer?.result ?? {};
  return text && bare(text) === bare(selection) ? { text, carry: html ? { html } : null } : { text: selection.trim(), carry: null };
}
