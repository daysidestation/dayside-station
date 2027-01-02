// The Library capture's verdicts, as pure rules over what the browser measured.
// Nothing here touches a page: `pageProbes.mjs` collects the numbers and
// `library.capture.mjs` passes them in.

/** A picture may leave this share of its box empty, or be stretched by it, before that counts. */
export const ART_TOLERANCE = 0.08;
/** A page's layout shift must stay under this. */
export const LAYOUT_SHIFT_LIMIT = 0.1;
/** Sub-pixel rounding allowed before a top-bar child counts as past its parent. */
const EDGE_TOLERANCE = 0.5;
/** On a phone the header is one row, this tall at most (its line included). */
export const PHONE_HEADER_LIMIT_PX = 57;
/** What that row holds: the brand, where it plays, the gear. */
const PHONE_HEADER_CONTROLS = 3;

/** What a collection's `data-art-mix` says: 'mixed', 'uniform', or 'undeclared' for anything else. */
export function artMix(value) {
  return value === 'mixed' || value === 'uniform' ? value : 'undeclared';
}

/** Whether two boxes have the same shape, within the tolerance. */
export function sameShape(a, b) {
  const first = a.width / a.height;
  const second = b.width / b.height;
  return Math.max(first, second) / Math.min(first, second) - 1 <= ART_TOLERANCE;
}

/**
 * How much of its box a picture leaves empty and how far it is deformed, each as a share of the worse dimension.
 * What a box cuts off is no fault: covers fill their frames.
 * @param {{naturalWidth: number, naturalHeight: number, boxWidth: number, boxHeight: number, fit?: string}} image
 */
export function distortion({ naturalWidth, naturalHeight, boxWidth, boxHeight, fit = 'fill' }) {
  const across = boxWidth / naturalWidth;
  const down = boxHeight / naturalHeight;
  const clean = (share) => (share < 1e-9 ? 0 : share);
  if (fit === 'cover') return { empty: 0, stretched: 0 };
  if (fit === 'fill') return { empty: 0, stretched: clean(Math.max(across, down) / Math.min(across, down) - 1) };
  const scale = fit === 'none' ? 1 : Math.min(across, down, ...(fit === 'scale-down' ? [1] : []));
  return { empty: clean(Math.max(1 - scale / across, 1 - scale / down)), stretched: 0 };
}

function countShapes(boxes) {
  const kept = [];
  for (const box of boxes) if (!kept.some((other) => sameShape(other, box))) kept.push(box);
  return kept.length;
}

/**
 * One collection of cover pictures: a container and the pictures drawn in it.
 * A picture that did not load fails, and has no shape to judge further.
 * Every picture fills its box, whatever its own shape, and no declaration
 * excuses one that leaves bands or is stretched. A picture the page marks as
 * shown whole (`data-art-fit="whole"`, a game's box) may leave them. Declaring `mixed` excuses
 * differing boxes and nothing else.
 * @param {{mix?: string|null, images: Array<object>}} collection
 */
export function judgeCollection({ mix: declared, images }) {
  const mix = artMix(declared);
  const indexed = images.map((image, index) => ({ ...image, index }));
  const loaded = indexed.filter((image) => image.naturalWidth > 0 && image.naturalHeight > 0 && image.boxWidth > 0 && image.boxHeight > 0);
  const naturalShapes = countShapes(loaded.map((image) => ({ width: image.naturalWidth, height: image.naturalHeight })));
  const boxShapes = countShapes(loaded.map((image) => ({ width: image.boxWidth, height: image.boxHeight })));
  // A cover that did not load is a broken cover. An item with no art has no picture to begin with.
  const failures = indexed.filter((image) => !loaded.includes(image)).map(({ index }) => ({ code: 'picture-not-loaded', image: index }));
  if (loaded.length >= 2) {
    if (boxShapes > 1 && mix !== 'mixed') failures.push({ code: 'boxes-differ-undeclared', boxShapes });
    for (const image of loaded) {
      const { empty, stretched } = distortion(image);
      if (empty > ART_TOLERANCE && !image.whole) failures.push({ code: 'box-not-filled', image: image.index, empty });
      if (stretched > ART_TOLERANCE) failures.push({ code: 'stretched', image: image.index, stretched });
    }
  }
  return { ok: failures.length === 0, mix, judged: loaded.length, unloaded: indexed.length - loaded.length, naturalShapes, boxShapes, failures };
}

/**
 * The top bar at one width: fails each child whose right edge passes its parent's.
 * @param {{parent: {left: number, right: number}|null, children: Array<{name: string, left: number, right: number}>}} bar
 */
export function judgeOverflow({ parent, children }) {
  if (!parent) return { ok: false, failures: [{ name: '(top bar not found)', by: null }] };
  const failures = children
    .filter((child) => child.right - parent.right > EDGE_TOLERANCE)
    .map((child) => ({ name: child.name, by: Math.round((child.right - parent.right) * 10) / 10 }));
  return { ok: failures.length === 0, failures };
}

/**
 * The buttons and labels on a page: fails each that reaches past the right
 * edge it must stay inside (`measureRightEdges` finds that edge).
 * @param {Array<{name: string, right: number, within: string, limit: number}>} items
 */
export function judgeRightEdges(items) {
  if (!items.length) return { ok: false, measured: 0, failures: [{ name: '(nothing measured)', within: '(page)', by: null }] };
  const failures = items.filter(({ right, limit }) => right - limit > 1)
    .map(({ name, right, within, limit }) => ({ name, within, by: Math.round((right - limit) * 10) / 10 }));
  return { ok: failures.length === 0, measured: items.length, failures };
}

/**
 * The phone's header: one row, no taller than the limit, with its three
 * controls. A control whose middle is outside the first one's height has a
 * row of its own.
 * @param {{height: number, children: Array<{name: string, top: number, bottom: number}>}|null} header
 */
export function judgePhoneHeader(header) {
  if (!header) return { ok: false, height: null, failures: [{ code: 'no-header' }] };
  const { height, children } = header;
  const failures = [];
  if (height > PHONE_HEADER_LIMIT_PX + EDGE_TOLERANCE) failures.push({ code: 'too-tall' });
  if (children.length < PHONE_HEADER_CONTROLS) failures.push({ code: 'controls-missing' });
  const [first] = children;
  for (const child of children) {
    const middle = (child.top + child.bottom) / 2;
    if (middle < first.top || middle > first.bottom) failures.push({ code: 'second-row', name: child.name });
  }
  return { ok: failures.length === 0, height, failures };
}

/**
 * Layout shift over one load. `total` is every shift added up, and is what
 * the capture judges: it does not change with how fast the machine was.
 * `score` is the browser's own figure, the worst burst (a burst ends after a
 * second with no shift, or once it is five seconds old); on a slow machine the
 * same shifts spread into more bursts and that figure drops.
 * @param {Array<{time: number, value: number, hadRecentInput?: boolean}>} entries
 */
export function layoutShiftScore(entries) {
  const shifts = entries.filter((entry) => !entry.hadRecentInput).sort((a, b) => a.time - b.time);
  let score = 0;
  let total = 0;
  let burst = 0;
  let burstStart = null;
  let last = null;
  for (const shift of shifts) {
    if (burstStart === null || shift.time - last >= 1000 || shift.time - burstStart >= 5000) {
      burst = 0;
      burstStart = shift.time;
    }
    burst += shift.value;
    last = shift.time;
    total += shift.value;
    score = Math.max(score, burst);
  }
  return { score, total, shifts: shifts.length };
}

/**
 * How much further one child reaches past one parent after a push than it did
 * before, in px. For the control that pushes a bar child out: it must show
 * growth whether or not the bar already overflowed somewhere.
 * @param {Array<{parent: string, name: string, by: number}>} before
 * @param {Array<{parent: string, name: string, by: number}>} after
 */
export function overflowGrew(before, after, name, parent) {
  const by = (failures) => failures.find((failure) => failure.name === name && failure.parent === parent)?.by ?? 0;
  return Math.max(0, Math.round((by(after) - by(before)) * 10) / 10);
}
