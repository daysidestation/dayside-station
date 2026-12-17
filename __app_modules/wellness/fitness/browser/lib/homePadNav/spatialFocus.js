// spatialFocus.js — which target an arrow lands on, by where things are drawn.
// The fitness home view is a free layout (nav rail, session list, suggestion
// grid, Momentum cards with a badge on each face and a rail at each foot), so
// the list/row walkers used elsewhere (sidebarMenuFocus.js, the reward flow's
// tile grid) cannot express "down from this badge is that card's rail". This
// is the geometric step those walkers lack; input and focus still go through
// useGamepadKeys and real DOM focus.

const DIRS = new Set(['up', 'down', 'left', 'right']);
const KEY_DIR = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export function keyDirection(key) {
  return KEY_DIR[key] || null;
}

const centre = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });

/** Gap between two ranges on one axis; 0 when they overlap. */
const rangeGap = (a0, a1, b0, b1) => Math.max(0, b0 - a1, a0 - b1);

/**
 * The best target from `from` in `dir`.
 *
 * A candidate counts when it lies wholly past `from`'s leading edge (2px
 * slack); only when none does, a target drawn over `from` whose centre is past
 * `from`'s (a poster laid over a card's picture). Score: the gap
 * along the direction, plus twice the sideways gap (0 when the two overlap
 * sideways, i.e. it is straight ahead), plus a tenth of the sideways centre
 * offset to break ties. Lowest wins; none qualifying returns null (an edge
 * stops, it never wraps).
 *
 * @template T
 * @param {{left:number, top:number, right:number, bottom:number}} from
 * @param {Array<{ rect: {left:number, top:number, right:number, bottom:number}, item: T }>} candidates
 * @param {'up'|'down'|'left'|'right'} dir
 * @returns {T|null}
 */
export function nextInDirection(from, candidates, dir) {
  if (!from || !DIRS.has(dir)) return null;
  return pick(from, candidates, dir, true) ?? pick(from, candidates, dir, false);
}

const SLACK = 2;

/** Strict: wholly past `from`'s leading edge. Loose (overlapping targets, e.g. a poster laid over a card): centre past centre. */
function ahead(from, r, f, c, dir, strict) {
  if (!strict && !(r.left < from.right && r.right > from.left && r.top < from.bottom && r.bottom > from.top)) return false;
  if (dir === 'right') return strict ? r.left >= from.right - SLACK : c.x > f.x + 1;
  if (dir === 'left') return strict ? r.right <= from.left + SLACK : c.x < f.x - 1;
  if (dir === 'down') return strict ? r.top >= from.bottom - SLACK : c.y > f.y + 1;
  return strict ? r.bottom <= from.top + SLACK : c.y < f.y - 1;
}

function pick(from, candidates, dir, strict) {
  const f = centre(from);
  const horizontal = dir === 'left' || dir === 'right';
  let best = null;
  let bestScore = Infinity;
  for (const { rect: r, item } of candidates || []) {
    if (!r) continue;
    const c = centre(r);
    if (!ahead(from, r, f, c, dir, strict)) continue;
    const major = dir === 'right' ? Math.max(0, r.left - from.right)
      : dir === 'left' ? Math.max(0, from.left - r.right)
        : dir === 'down' ? Math.max(0, r.top - from.bottom)
          : Math.max(0, from.top - r.bottom);
    const side = horizontal
      ? rangeGap(from.top, from.bottom, r.top, r.bottom)
      : rangeGap(from.left, from.right, r.left, r.right);
    const offset = horizontal ? Math.abs(c.y - f.y) : Math.abs(c.x - f.x);
    const score = major + 2 * side + 0.1 * offset;
    if (score < bestScore) { bestScore = score; best = item; }
  }
  return best;
}

/** The candidate nearest a point (focus coming back to where a vanished target was). */
export function nearestTo(point, candidates) {
  let best = null;
  let bestD = Infinity;
  for (const { rect, item } of candidates || []) {
    const c = centre(rect);
    const d = Math.hypot(c.x - point.x, c.y - point.y);
    if (d < bestD) { bestD = d; best = item; }
  }
  return best;
}
