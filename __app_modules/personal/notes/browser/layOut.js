import { isChat, readText, writeText } from '../shared/textLayout.mjs';

const MARKED = 'h1, h2, h3, h4, h5, h6, p, ul, ol, table, pre, blockquote';
const wordsOf = text => (text.match(/[\p{L}\p{N}]+/gu) ?? []).join('').toLowerCase();

/** The part of a page the words were taken from, in Markdown. Null where it marks nothing, or does not say the same words. */
async function fromPage(text, html, source) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  if (!page.querySelector(MARKED) || wordsOf(page.body.textContent) !== wordsOf(text)) return null;
  const { toMarkdown } = await import('./toMarkdown.js');
  return toMarkdown(html, source) || null;
}

/**
 * Lays a text out in Markdown, here and at once: `{ body, how, sure }`. `how`: by its `page` when `html` is the part of it that was
 * selected, as a `chat`, or by the `rules` of shared/textLayout.mjs. Not `sure`: some lines could be a heading or a list entry, which
 * only the station can tell (askLayout); until then they are text. `written`: the text is Markdown already.
 */
export async function layOut(text, { html = '', source, written = false } = {}) {
  if (isChat(text)) return { body: readText(text, { written }).markdown, how: 'chat', sure: true };
  const body = html ? await fromPage(text, html, source).catch(() => null) : null;
  if (body) return { body, how: 'page', sure: true };
  const read = readText(text, { written });
  return { body: read.markdown ?? writeText(read), how: 'rules', sure: read.markdown !== undefined || !(read.asked.length + read.breaks.length) };
}
