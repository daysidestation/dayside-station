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

const NOT_TOUCHED = Object.freeze({
  not_found: 'Nothing on the page has that name',
  several: 'More than one thing on the page fits that name',
  bad_selector: 'That is not a CSS selector',
  off: 'It is on the page, but switched off',
  covered: 'Something lies over it',
  out_of_view: 'It cannot be brought into view',
});

/** Why what `lookAtPage` answered cannot be pressed, in words, with the names that could have been meant. */
export function whyNotTouched(found) {
  const names = found?.names?.length ? `. ${found.error === 'several' ? 'These do' : 'On the page'}: ${found.names.join(' | ')}` : '';
  return `${NOT_TOUCHED[found?.error] ?? 'The page could not be read'}${names}`;
}

/** What the page's state machines hold, or what one answers to a move (frontend/src/lib/operatorMachines.js). */
async function workMachines({ machine = null, move = null, value = null } = {}) {
  const all = window.__daysideMachines || {}, has = (within, name) => Object.prototype.hasOwnProperty.call(within, name);
  const told = name => ({ state: all[name].read(), moves: Object.keys(all[name].actions || {}) });
  if (machine === null) return { machines: Object.fromEntries(Object.keys(all).map(name => [name, told(name)])) };
  if (!has(all, machine)) return { error: `The page has no "${machine}". It has: ${Object.keys(all).join(', ') || 'nothing to move'}` };
  if (move === null) return told(machine);
  if (!has(all[machine].actions || {}, move)) return { error: `"${machine}" has no move "${move}". It has: ${told(machine).moves.join(', ') || 'none'}` };
  const answer = await all[machine].actions[move](value);
  await new Promise(done => setTimeout(done, 300));
  return { answer: answer === undefined ? null : answer, ...told(machine) };
}

/** How smooth the page is for some seconds, and how much it holds. */
function measurePage({ seconds }) {
  return new Promise((done) => {
    const start = performance.now(), frames = [];
    let last = start;
    const frame = (now) => {
      frames.push(now - last);
      last = now;
      if (now - start < seconds * 1000) return window.requestAnimationFrame(frame);
      const sorted = frames.slice(1).sort((a, b) => a - b), { memory } = performance;
      return done({ seconds, fps: Math.round(sorted.length / ((now - start) / 1000)), slowFrames: sorted.filter(ms => ms > 50).length,
        typicalFrameMs: Math.round(sorted[Math.floor(sorted.length / 2)] || 0), longestFrameMs: Math.round(sorted[sorted.length - 1] || 0),
        elements: document.getElementsByTagName('*').length, ...(memory && { heapMb: Number((memory.usedJSHeapSize / 1048576).toFixed(1)) }) });
    };
    window.requestAnimationFrame(frame);
  });
}

/**
 * What is broken on the page that is open, for a check nobody watches: a mistake in its code, no words at all, text that
 * is cut off or lies over other text, and a page wider than the screen. It finds broken pages, not ugly ones: text a
 * style shortens with three dots, or that scrolls, is meant to be that way.
 */
export function findFaults({ has = null } = {}) {
  const faults = [], say = (kind, text) => { if (faults.length < 20) faults.push({ kind, text: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80) }); };
  for (const error of window.__daysideErrors || []) say('error', error);
  if (!document.body.innerText.trim()) say('empty', '');
  if (has !== null && !document.querySelector(has)) say('missing', has);
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth + 2) say('wide', `${root.scrollWidth - root.clientWidth} px`);
  const walker = document.createTreeWalker(document.body, window.NodeFilter.SHOW_TEXT), texts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.textContent.trim() || !el || el.closest('script,style,noscript,[aria-hidden=true]') || (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    // Shortened to whole lines is meant; squeezed until half a line shows is not.
    for (let up = el, n = 0; up && n < 4; up = up.parentElement, n++) {
      const style = window.getComputedStyle(up), line = parseFloat(style.lineHeight);
      if (style.webkitLineClamp === 'none' || !(line > 0)) continue;
      const part = ((up.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / line) % 1;
      if (up.scrollHeight > up.clientHeight + 2 && part > 0.15 && part < 0.85) say('cut', node.textContent);
      break;
    }
    let seen = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }, cut = false, meant = false;
    for (let up = el; up && up !== document.body; up = up.parentElement) {
      const style = window.getComputedStyle(up), frame = up.getBoundingClientRect();
      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none' || /auto|scroll/.test(style.overflowX + style.overflowY) || (style.maskImage && style.maskImage !== 'none')) meant = true;
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      if (!meant && (box.right > frame.right + 2 || box.left < frame.left - 2 || box.bottom > frame.bottom + 3 || box.top < frame.top - 3)) cut = true;
      seen = { left: Math.max(seen.left, frame.left), top: Math.max(seen.top, frame.top), right: Math.min(seen.right, frame.right), bottom: Math.min(seen.bottom, frame.bottom) };
    }
    const shown = { left: Math.max(box.left, seen.left), top: Math.max(box.top, seen.top), right: Math.min(box.right, seen.right), bottom: Math.min(box.bottom, seen.bottom) };
    if (shown.right - shown.left < 2 || shown.bottom - shown.top < 2) { if (!meant && cut) say('cut', node.textContent); continue; }
    if (cut || (!meant && (box.right > window.innerWidth + 2 || box.left < -2))) say('cut', node.textContent);
    // Under a window or a cover it is not read, so it overlaps nothing.
    const top = document.elementFromPoint((shown.left + shown.right) / 2, (shown.top + shown.bottom) / 2);
    // Words that run over several lines only fill those lines, not the box around them all.
    const lines = Array.from(range.getClientRects()).map(line => ({ left: Math.max(line.left, seen.left), top: Math.max(line.top, seen.top), right: Math.min(line.right, seen.right), bottom: Math.min(line.bottom, seen.bottom) }))
      .filter(line => line.right - line.left > 2 && line.bottom - line.top > 2);
    texts.push({ el, text: node.textContent, lines, reached: !top || top === el || el.contains(top) || top.contains(el) });
  }
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], b = texts[j];
      if (a.el === b.el || (!a.reached && !b.reached)) continue;
      const over = a.lines.some(one => b.lines.some(two => Math.min(one.right, two.right) - Math.max(one.left, two.left) > 3
        && Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top) > Math.min(one.bottom - one.top, two.bottom - two.top) * 0.45));
      if (over) say('overlap', `${a.text.trim().slice(0, 36)} / ${b.text.trim().slice(0, 36)}`);
    }
  }
  // A rehearsal marks its pages. Without the mark this is the page of whoever is at the screen.
  return { path: location.pathname, looking: Array.isArray(window.__daysideStopped), faults };
}

const call = (work, what) => `(${work.toString()})(${JSON.stringify(what)})`;
export const machinesScript = what => call(workMachines, what);
export const measureScript = what => call(measurePage, what);
export const faultsScript = what => call(findFaults, what);
