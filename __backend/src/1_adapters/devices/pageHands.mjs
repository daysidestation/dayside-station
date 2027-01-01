/**
 * What a test sees of a page on a device, and where it puts its finger. Runs in that page, so it uses nothing from here
 * and stays within what an old WebView knows. It only reads, and brings what it looks for into view.
 *
 * `wanted` is the words on a control: the whole name first, then its beginning, then any part of it. Two that fit
 * equally well are not guessed between. `has` lists the words of what a selector shows, next to the whole page. `css` finds by selector instead. Positions are parts of the page, 0 to 1.
 */
export function lookAtPage({ wanted = null, css = null, has = null } = {}) {
  const CONTROLS = 'button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=switch],[role=checkbox],[role=radio],[role=slider],[role=gridcell],[data-square],[onclick]';
  const tidy = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const nameOf = el => tidy(el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.innerText || el.textContent
    || el.getAttribute('placeholder') || el.getAttribute('title') || (el.querySelector('img[alt]') || { alt: '' }).alt);
  const place = el => {
    const box = el.getBoundingClientRect();
    return { x: (box.left + box.width / 2) / window.innerWidth, y: (box.top + box.height / 2) / window.innerHeight, shown: box.width > 0 && box.height > 0 };
  };
  const within = at => at.shown && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1;
  // Something laid over it would take the touch.
  const reached = (el, at) => {
    if (!document.elementFromPoint) return true;
    const top = document.elementFromPoint(at.x * window.innerWidth, at.y * window.innerHeight);
    return Boolean(top) && (el === top || el.contains(top) || top.contains(el) && !top.matches(CONTROLS));
  };
  const off = el => Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true';
  const shown = el => !el.checkVisibility ? place(el).shown : el.checkVisibility({ checkVisibilityCSS: true }) && place(el).shown;
  const controls = () => Array.from(document.querySelectorAll(CONTROLS)).filter(shown);
  if (wanted === null && css === null) {
    const all = controls().map(el => ({ el, at: place(el) })).filter(({ at }) => within(at));
    let there = null;
    try { if (has !== null) there = Array.from(document.querySelectorAll(has)).filter(shown).slice(0, 100).map(nameOf); } catch (_error) { return { error: 'bad_selector' }; }
    return { ...(has !== null && { has: there }), path: location.pathname + location.search, title: document.title, text: tidy2(document.body),
      controls: all.slice(0, 200).map(({ el, at }) => ({ name: nameOf(el), x: Number(at.x.toFixed(4)), y: Number(at.y.toFixed(4)),
        ...(off(el) && { off: true }), ...(!reached(el, at) && { covered: true }) })) };
  }
  let found;
  if (css !== null) {
    try { found = Array.from(document.querySelectorAll(css)).filter(shown); } catch (_error) { return { error: 'bad_selector' }; }
  } else {
    const want = tidy(wanted).toLowerCase(), named = controls().map(el => [el, nameOf(el).toLowerCase()]);
    found = [name => name === want, name => name.startsWith(want), name => name.includes(want)]
      .map(fits => named.filter(([, name]) => fits(name)).map(([el]) => el)).find(list => list.length) || [];
    // A control inside another with the same words is one thing to press.
    found = found.filter(el => !found.some(other => other !== el && other.contains(el)));
  }
  if (found.length !== 1) return { error: found.length ? 'several' : 'not_found', names: (found.length ? found : controls()).slice(0, 30).map(nameOf).filter(Boolean) };
  const [el] = found;
  if (off(el)) return { error: 'off', name: nameOf(el) };
  let at = place(el);
  if (!within(at)) { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); at = place(el); }
  if (!within(at)) return { error: 'out_of_view', name: nameOf(el) };
  if (!reached(el, at)) return { error: 'covered', name: nameOf(el) };
  return { name: nameOf(el), x: at.x, y: at.y };

  function tidy2(body) { return String((body && (body.innerText || body.textContent)) || '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 6000); }
}

/** Switches test mode on in the page that is open (frontend/src/lib/testMode.js), for a quarter of an hour. */
export const testModeScript = () => `(()=>{window.__daysideTestMode={until:Date.now()+${15 * 60_000 - 1000}};window.dispatchEvent(new Event('dayside:test-mode'));return true})()`;

/** The script for a device's eval route. What is looked for goes in as data, never as code. */
export const lookScript = (what = {}) => `(${lookAtPage.toString()})(${JSON.stringify(what).replace(/\u2028|\u2029/g, '')})`;
