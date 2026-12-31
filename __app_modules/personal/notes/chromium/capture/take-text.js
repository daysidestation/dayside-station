/** The words selected in the page, line by line. It runs inside the page. */
const pageSelection = () => String(getSelection() ?? '').trim();
const bare = text => text.replace(/\s+/g, '');

/** The selected words with their line breaks: Chrome's menu hands them over as one line. Its own words, where the page answers with others. */
export async function takeText({ selection = '', tab, frame }, { browser }) {
  const [answer] = tab && browser?.scripting
    ? await browser.scripting.executeScript({ target: { tabId: tab, frameIds: [frame ?? 0] }, func: pageSelection }).catch(() => []) : [];
  const lines = answer?.result ?? '';
  return lines && bare(lines) === bare(selection) ? lines : selection.trim();
}
