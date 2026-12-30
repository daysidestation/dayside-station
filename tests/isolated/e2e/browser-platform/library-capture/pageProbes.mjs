// What the capture reads from a live page. Each function here runs inside the
// browser (Playwright serialises it), so none may use anything from this file's
// scope. They only measure; `judgements.mjs` decides.

/** Before the page's first script: keep every layout shift, with what moved. */
export function recordLayoutShifts() {
  const describe = (node) => {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    if (!element) return '(gone)';
    const named = element.closest('[data-testid]');
    const own = `${element.tagName.toLowerCase()}${typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
    return named && named !== element ? `${own} in ${named.dataset.testid}` : (element.dataset?.testid ?? own);
  };
  window.__libraryCaptureShifts = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__libraryCaptureShifts.push({
        time: Math.round(entry.startTime), value: entry.value, hadRecentInput: entry.hadRecentInput,
        sources: (entry.sources ?? []).slice(0, 4).map((source) => describe(source.node)),
      });
    }
  }).observe({ type: 'layout-shift', buffered: true });
}

/**
 * Before the page's first script: keep the address of every picture that
 * failed to load. A page may swap a failed picture for a placeholder, and
 * then nothing in the page shows it was ever asked for.
 */
export function recordBrokenPictures() {
  window.__libraryCaptureBroken = [];
  document.addEventListener('error', (event) => {
    const target = event.target;
    if (target?.tagName === 'IMG') window.__libraryCaptureBroken.push(new URL(target.currentSrc || target.src, location.href).pathname);
  }, true);
}

/**
 * The pictures that are broken now or failed earlier, and how many covers
 * loaded. Run after `loadEveryPicture` has settled.
 */
export function countPictures() {
  const still = [...document.querySelectorAll('img')].filter((image) => image.complete && image.naturalWidth === 0 && (image.currentSrc || image.src))
    .map((image) => new URL(image.currentSrc || image.src, location.href).pathname);
  const covers = [...document.querySelectorAll('img')].filter((image) => {
    if (image.closest('header, nav, [data-art-exempt]') || image.hasAttribute('data-art-backdrop')) return false;
    const box = image.getBoundingClientRect();
    return box.width >= 32 && box.height >= 32 && image.naturalWidth > 0;
  });
  return { broken: [...new Set([...(window.__libraryCaptureBroken ?? []), ...still])], covers: covers.length };
}

/**
 * For the control that must fail: push the bar's last drawn child past the
 * bar's right edge. Returns the child's name, or null when there was no bar.
 */
export function forceTopBarOverflow() {
  const bar = document.querySelector('[data-testid="media-dock"]');
  const last = bar ? [...bar.children].filter((child) => child.getBoundingClientRect().width > 0).at(-1) : null;
  if (!last) return null;
  last.style.minWidth = `${Math.round(bar.getBoundingClientRect().width) + 400}px`;
  last.style.flexShrink = '0';
  return last.dataset?.testid ?? last.tagName.toLowerCase();
}

/** Ask for every picture now, so one below the fold is measured as well. */
export function loadEveryPicture() {
  for (const image of document.querySelectorAll('img[loading="lazy"]')) image.loading = 'eager';
}

/** Whether every picture has either loaded or failed. */
export function picturesSettled() {
  return [...document.querySelectorAll('img')].every((image) => image.complete);
}

/**
 * The page's collections: each container that holds two or more cover
 * pictures, with the container's `data-art-mix` and each picture's natural
 * size, drawn box and fit. A container that declares `data-art-mix` is a
 * collection as declared; otherwise a picture belongs to the nearest ancestor
 * that holds another one, short of the page itself.
 *
 * Only pictures in front count when grouping. A backdrop (`data-art-backdrop`)
 * joins the collection of the one picture it sits behind: the only picture in
 * front within the nearest ancestor that holds any, and not already another
 * backdrop's. Its `partner` is that picture's place in the collection, or null
 * when it has none; a backdrop with none is still reported, never dropped.
 */
export function collectArt() {
  const SMALLEST = 32;
  const pageRoot = (element) => element === document.body || element.matches('main, [data-testid$="-view"]');
  const describe = (element) => element.dataset?.testid
    ?? `${element.tagName.toLowerCase()}${typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  const covers = [...document.querySelectorAll('img')].filter((image) => {
    if (image.closest('header, nav, [data-art-exempt]')) return false;
    const box = image.getBoundingClientRect();
    const style = getComputedStyle(image);
    return box.width >= SMALLEST && box.height >= SMALLEST && style.visibility !== 'hidden' && style.display !== 'none';
  });
  const isBackdrop = (image) => image.hasAttribute('data-art-backdrop');
  const fronts = covers.filter((image) => !isBackdrop(image));
  // The nearest ancestor, short of the page, that holds at least `count` of `pool`.
  const holder = (image, pool, count) => {
    let node = image.parentElement;
    while (node && !pageRoot(node) && pool.filter((other) => node.contains(other)).length < count) node = node.parentElement;
    return node && !pageRoot(node) ? node : null;
  };
  const hostOf = (image) => image.closest('[data-art-mix]') ?? holder(image, fronts, 2);

  const groups = new Map();
  const join = (host, image) => {
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(image);
  };
  for (const image of fronts) {
    const host = hostOf(image);
    if (host) join(host, image);
  }
  const partners = new Map();
  const claimed = new Set();
  for (const image of covers.filter(isBackdrop)) {
    const tile = holder(image, fronts, 1);
    const inFront = tile ? fronts.filter((other) => tile.contains(other)) : [];
    const partner = inFront.length === 1 && !claimed.has(inFront[0]) ? inFront[0] : null;
    if (partner) claimed.add(partner);
    partners.set(image, partner);
    const host = partner
      ? hostOf(partner)
      : image.closest('[data-art-mix]') ?? (inFront.length ? hostOf(inFront[0]) : null) ?? holder(image, covers, 2) ?? image.parentElement;
    // A backdrop behind a picture that stands alone belongs to no collection, as its picture does.
    if (host) join(host, image);
  }
  const inPageOrder = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  return [...groups.entries()]
    .filter(([host, images]) => images.filter((image) => !isBackdrop(image)).length >= 2 || host.hasAttribute('data-art-mix')
      || images.some((image) => isBackdrop(image) && !partners.get(image)))
    .map(([host, unordered]) => {
      const images = [...unordered].sort(inPageOrder);
      return {
        container: describe(host),
        mix: host.getAttribute('data-art-mix'),
        images: images.map((image) => {
          const box = image.getBoundingClientRect();
          const measured = {
            src: new URL(image.currentSrc || image.src, location.href).pathname,
            naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
            boxWidth: Math.round(box.width * 10) / 10, boxHeight: Math.round(box.height * 10) / 10,
            fit: getComputedStyle(image).objectFit,
            backdrop: isBackdrop(image),
          };
          if (!measured.backdrop) return measured;
          const partner = partners.get(image);
          return { ...measured, partner: partner ? images.indexOf(partner) : null };
        }),
      };
    });
}

/**
 * The top bar and everything laid out in it, as parent and children pairs:
 * one entry per element that has laid-out children. Left out: what is not
 * drawn, what is positioned out of the flow, the inside of an icon, and the
 * children of a box that scrolls sideways or cuts its text with an ellipsis
 * on purpose.
 */
export function measureTopBar() {
  const bar = document.querySelector('[data-testid="media-dock"]');
  if (!bar) return null;
  const describe = (element) => element.dataset?.testid
    ?? `${element.tagName.toLowerCase()}${typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  const drawn = (element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && style.position !== 'absolute' && style.position !== 'fixed'
      && box.width > 0 && box.height > 0;
  };
  const edges = (element) => {
    const box = element.getBoundingClientRect();
    return { left: Math.round(box.left * 10) / 10, right: Math.round(box.right * 10) / 10 };
  };
  const pairs = [{ name: '(page)', parent: { left: 0, right: document.documentElement.clientWidth }, children: [{ name: describe(bar), ...edges(bar) }] }];
  const walk = (parent) => {
    if (parent instanceof SVGElement) return;
    const style = getComputedStyle(parent);
    if (['auto', 'scroll'].includes(style.overflowX) || style.textOverflow === 'ellipsis') return;
    const children = [...parent.children].filter(drawn);
    if (children.length) pairs.push({ name: describe(parent), parent: edges(parent), children: children.map((child) => ({ name: describe(child), ...edges(child) })) });
    children.forEach(walk);
  };
  walk(bar);
  return pairs;
}

/** The search filters drawn in the header. They belong to an open search, so at rest there are none. */
export function filtersInTopBar() {
  return [...document.querySelectorAll('[data-testid="media-dock"] [data-testid^="scope-chip"]')]
    .filter((element) => element.getBoundingClientRect().width > 0).map((element) => element.dataset.testid);
}

/**
 * Every button and piece of text drawn on the page: how far right it reaches,
 * and the nearest right edge it must stay inside: a box around it, or the
 * window. Text that is cut with an ellipsis reaches as far as the box that
 * cuts it. Left out: what is inside something that scrolls sideways, and the
 * words only a screen reader gets.
 */
export function measureRightEdges() {
  const describe = (element) => {
    const named = element.closest('[data-testid]');
    const own = `${element.tagName.toLowerCase()}${typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/)[0]}` : ''}`;
    return named === element ? element.dataset.testid : named ? `${own} in ${named.dataset.testid}` : own;
  };
  const styles = new Map();
  const styleOf = (element) => styles.get(element) ?? styles.set(element, getComputedStyle(element)).get(element);
  const cuts = (style) => style.overflowX !== 'visible' && (style.textOverflow === 'ellipsis' || !['none', ''].includes(style.webkitLineClamp));
  const rightOf = (element) => element.getBoundingClientRect().right;
  // From the thing itself outwards: the nearest edge of any box around it.
  const reach = (element, start, { text = false } = {}) => {
    let right = start;
    let within = '(window)';
    let limit = document.documentElement.clientWidth;
    let outdent = 0;
    for (let box = element; box && box !== document.body; box = box.parentElement) {
      const style = styleOf(box);
      const isItself = box === element && !text;
      if (!isItself) {
        if (['auto', 'scroll'].includes(style.overflowX) && box.scrollWidth > box.clientWidth + 1) return null;
        if (text && cuts(style)) { right = rightOf(box); within = '(window)'; limit = document.documentElement.clientWidth; }
        else if (!['inline', 'contents'].includes(style.display) && rightOf(box) + outdent < limit) { limit = rightOf(box) + outdent; within = describe(box); }
      }
      // What is placed by hand answers to the window, not to the boxes around it.
      if (['absolute', 'fixed'].includes(style.position)) break;
      // A button set into the gutter on purpose, so its icon ends at the edge.
      outdent += Math.max(0, -parseFloat(style.marginRight) || 0);
    }
    return { right: Math.round(right * 10) / 10, within, limit: Math.round(limit * 10) / 10 };
  };
  const drawn = (element, box) => box.width > 1 && box.height > 1
    && (element.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true) && !element.closest('[aria-hidden="true"], svg');
  const items = [];
  for (const button of document.querySelectorAll('button, a[href], [role="button"]')) {
    const box = button.getBoundingClientRect();
    if (!drawn(button, box)) continue;
    const found = reach(button, box.right);
    if (found) items.push({ name: describe(button), ...found });
  }
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const holder = text.parentElement;
    if (!text.data.trim() || !holder || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(holder.tagName)) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    if (!drawn(holder, holder.getBoundingClientRect())) continue;
    const found = reach(holder, range.getBoundingClientRect().right, { text: true });
    if (found) items.push({ name: `"${text.data.trim().slice(0, 40)}" in ${describe(holder)}`, ...found });
  }
  return items;
}

/** The header's height and where each control drawn in it sits, or null when there is none. */
export function measurePhoneHeader() {
  const bar = document.querySelector('[data-testid="media-dock"]');
  if (!bar) return null;
  const round = (value) => Math.round(value * 10) / 10;
  return {
    height: round(bar.getBoundingClientRect().height),
    children: [...bar.children].map((child) => [child, child.getBoundingClientRect()])
      .filter(([, box]) => box.width > 0 && box.height > 0)
      .map(([child, box]) => ({
        name: child.dataset?.testid ?? (String(child.className).trim().split(/\s+/)[0] || child.tagName.toLowerCase()),
        left: round(box.left), top: round(box.top), right: round(box.right), bottom: round(box.bottom),
      })),
  };
}

/**
 * Before the page's first script: note when each thing the conditions name
 * was first drawn and for how long, so one that comes and goes between two
 * screenshots is still recorded.
 */
export function watchConditions() {
  const watched = {
    firstUseCard: '.media-first-use',
    lostTouch: '[data-testid="fleet-connection-warning"]',
    // Its dot, not its words: they come in a long and a short form.
    playingIndicator: '[data-testid="house-indicator"] .media-house-dot--playing',
    // A phone's header has no indicator: its bottom bar says it on Devices.
    playingTab: '[data-testid="app-tab-devices"]',
    // A screen can lead Devices because it is in use for something else: only one that plays offers Pause.
    playingRow: '[data-testid="home-row-now-on"], .fleet-now:not(.fleet-now--first) [data-testid^="fleet-pause-"]',
  };
  const seen = {};
  window.__libraryCaptureSeen = seen;
  const look = () => {
    const now = Math.round(performance.now());
    for (const [name, selector] of Object.entries(watched)) {
      const element = document.querySelector(selector);
      const shown = !!element && element.getBoundingClientRect().height > 0
        && (name !== 'playingTab' || /\bplaying\b/i.test(element.textContent ?? ''));
      const entry = seen[name] ?? (seen[name] = { firstAt: null, shownMs: 0, since: null });
      if (shown && entry.since === null) { entry.since = now; entry.firstAt ??= now; }
      if (!shown && entry.since !== null) { entry.shownMs += now - entry.since; entry.since = null; }
    }
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}

/** What the page showed of the conditions the run asked for, up to now. */
export function observeConditions() {
  const now = Math.round(performance.now());
  const seen = window.__libraryCaptureSeen ?? {};
  const read = (name) => {
    const entry = seen[name];
    if (!entry || entry.firstAt === null) return { seen: false, firstAt: null, shownMs: 0, showing: false, showingSince: null };
    return { seen: true, firstAt: entry.firstAt, shownMs: entry.shownMs + (entry.since === null ? 0 : now - entry.since), showing: entry.since !== null, showingSince: entry.since };
  };
  const card = read('firstUseCard');
  const lost = read('lostTouch');
  return {
    firstUseCard: card.showing,
    playing: read('playingIndicator').showing || read('playingTab').showing || read('playingRow').showing,
    // The "lost touch with the house" warning: whether it was drawn at all, when, and for how long.
    lostTouch: { seen: lost.seen, firstAt: lost.firstAt, shownMs: lost.shownMs, showing: lost.showing, showingSince: lost.showingSince },
  };
}
