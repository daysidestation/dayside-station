/**
 * What the person has selected in a page: `{ text, html }`, or null. `text` is the words, line by line. `html` is the part of the page
 * they stand in, without what is hidden there and with nothing that could run; '' for one too large to carry. This runs inside the
 * page, handed over by the extension, so it is whole in itself.
 */
export function pageSelection() {
  // Only a page has these. The server carries this file too, and never runs it.
  const { document, getComputedStyle, getSelection } = globalThis;
  const selection = getSelection(), text = String(selection ?? '').trim();
  if (!text) return null;
  const range = selection.rangeCount ? selection.getRangeAt(0) : null;
  if (!range) return { text, html: '' };
  const KEPT = ['href', 'alt', 'colspan', 'rowspan', 'start', 'width', 'height'], LEFT = /^(script|style|noscript|template|iframe|svg|canvas|object|embed|input|textarea|select)$/i;
  // What these hold means nothing without them: two entries of a list are no list by themselves.
  const HOLDS = /^(ul|ol|table|thead|tbody|tfoot|tr|pre)$/i;
  const bare = element => {
    const copy = document.implementation.createHTMLDocument('').createElement(element.localName);
    for (const name of KEPT) if (element.hasAttribute(name)) copy.setAttribute(name, name === 'href' ? element.href : element.getAttribute(name));
    if (element.localName === 'img') copy.setAttribute('src', element.currentSrc || element.src);
    return copy;
  };
  const copied = node => {
    if (!range.intersectsNode(node)) return null;
    if (node.nodeType === 3) return document.createTextNode(node.data.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : undefined));
    if (node.nodeType !== 1 || LEFT.test(node.localName) || node.checkVisibility?.() === false || getComputedStyle(node).userSelect === 'none') return null;
    const copy = bare(node), children = [...node.childNodes].map(copied);
    // A numbered list goes on from where it was taken up.
    const before = node.localName === 'ol' ? [...node.children].filter(child => child.localName === 'li' && !range.intersectsNode(child) && range.comparePoint(child, 0) < 0).length : 0;
    if (before) copy.setAttribute('start', node.start + before);
    copy.append(...children.filter(Boolean));
    return copy;
  };
  let at = range.commonAncestorContainer;
  if (at.nodeType !== 1) at = at.parentElement;
  let part = at && copied(at);
  if (!part) return { text, html: '' };
  // The part itself is only a holder, unless it is one of those.
  if (HOLDS.test(at.localName)) {
    for (let up = at.parentElement; up && HOLDS.test(up.localName); up = up.parentElement) { const around = bare(up); around.append(part); part = around; }
    const holder = document.createElement('div');
    holder.append(part);
    part = holder;
  }
  const html = part.innerHTML;
  return { text, html: html.length > 2e6 ? '' : html };
}
