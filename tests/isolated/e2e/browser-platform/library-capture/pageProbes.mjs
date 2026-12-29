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
  const groups = new Map();
  for (const image of covers) {
    let host = image.closest('[data-art-mix]');
    if (!host) {
      let node = image.parentElement;
      while (node && !pageRoot(node) && covers.filter((other) => node.contains(other)).length < 2) node = node.parentElement;
      host = node && !pageRoot(node) ? node : null;
    }
    if (!host) continue;
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(image);
  }
  return [...groups.entries()]
    .filter(([host, images]) => images.length >= 2 || host.hasAttribute('data-art-mix'))
    .map(([host, images]) => ({
      container: describe(host),
      mix: host.getAttribute('data-art-mix'),
      images: images.map((image) => {
        const box = image.getBoundingClientRect();
        return {
          src: new URL(image.currentSrc || image.src, location.href).pathname,
          naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          boxWidth: Math.round(box.width * 10) / 10, boxHeight: Math.round(box.height * 10) / 10,
          fit: getComputedStyle(image).objectFit,
          backdrop: image.hasAttribute('data-art-backdrop'),
        };
      }),
    }));
}

/**
 * The top bar and everything laid out in it, as parent and children pairs:
 * one entry per element that has laid-out children. Left out: what is not
 * drawn, what is positioned out of the flow, the inside of an icon, and the
 * children of a box that scrolls sideways on purpose.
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
    if (['auto', 'scroll'].includes(style.overflowX)) return;
    const children = [...parent.children].filter(drawn);
    if (children.length) pairs.push({ name: describe(parent), parent: edges(parent), children: children.map((child) => ({ name: describe(child), ...edges(child) })) });
    children.forEach(walk);
  };
  walk(bar);
  return pairs;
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
    playingIndicator: '[data-testid="house-indicator"]',
    playingRow: '[data-testid="home-row-now-on"], .fleet-now:not(.fleet-now--first)',
  };
  const seen = {};
  window.__libraryCaptureSeen = seen;
  const look = () => {
    const now = Math.round(performance.now());
    for (const [name, selector] of Object.entries(watched)) {
      const element = document.querySelector(selector);
      const shown = !!element && element.getBoundingClientRect().height > 0
        && (name !== 'playingIndicator' || /\bplaying\b/i.test(element.textContent ?? ''));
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
    if (!entry || entry.firstAt === null) return { seen: false, firstAt: null, shownMs: 0, showing: false };
    return { seen: true, firstAt: entry.firstAt, shownMs: entry.shownMs + (entry.since === null ? 0 : now - entry.since), showing: entry.since !== null };
  };
  const card = read('firstUseCard');
  const lost = read('lostTouch');
  return {
    firstUseCard: card.showing,
    playingShown: read('playingIndicator').showing || read('playingRow').showing,
    // The "lost touch with the house" warning: whether it was drawn at all, when, and for how long.
    lostTouch: { seen: lost.seen, firstAt: lost.firstAt, shownMs: lost.shownMs, showing: lost.showing },
  };
}
