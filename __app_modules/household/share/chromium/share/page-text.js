// What is written in a page. Both functions run inside the page and are whole in themselves.

/** The words the person has selected there, or ''. */
export const pageSelection = () => String(getSelection() ?? '').trim();

/** The page as it stands, signed in and scrolled, without what only runs or styles it. '' for one too large to carry. */
export function pageHtml() {
  const page = document.documentElement.cloneNode(true);
  // A picture that loads late has its real address only here.
  const shown = document.images;
  [...page.querySelectorAll('img')].forEach((copy, at) => { if (shown[at]?.currentSrc) copy.setAttribute('src', shown[at].currentSrc); });
  for (const extra of page.querySelectorAll('script:not([type="application/ld+json"]), style, noscript, iframe, svg, canvas, input, textarea, select')) extra.remove();
  const html = page.outerHTML;
  return html.length > 8e6 ? '' : html;
}
