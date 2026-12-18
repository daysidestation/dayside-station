// FingeringLayer.jsx — piano fingerings from the score's Learn file, drawn over
// the engraving.
//
// The numbers live in the Learn file (`fingerings.measures`), never in the score:
// the score's sha keys every child's progress, so it is never rewritten. The
// server sends them only while they match the score as it is now.
//
// A measure's fingers for one hand are listed in onset order, chord notes low to
// high, so they pair with the engraved notes of that hand's staff (0 = rh, the
// top staff; 1 = lh) one for one. When the counts differ the pairing would put
// numbers on the wrong notes, so that hand-measure draws nothing and says so
// once (`piano.score.fingering-mismatch`).
//
// Right-hand numbers sit on one row above the measure's right-hand notes, left-hand
// numbers on one row below its left-hand notes. A step's box is the notehead only,
// so the row is set past every engraved mark in the note's column on its own staff
// (`inkReach`): its stem (VexFlow draws it as a sibling `<id>-stem` group), the
// beams that hang there, and a tuplet's numeral and bracket over them. In a chord the top
// note's number is the top number, as printed fingerings read.
//
// One <svg> in the layout's pixel space, like LearnInkLayer: solid fill with a
// paper-coloured outline so a number stays legible where it crosses a line.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'piano-fingering-layer' });
  return _logger;
}

const HANDS = [['rh', 0], ['lh', 1]];

/**
 * How far a note's stem reaches past its head, in layout pixels: `{ up, down }`,
 * both >= 0. Read from the engraved SVG; zero when there is no element or stem.
 */
export function stemReach(note) {
  const el = note?.el;
  if (!el?.id || typeof el.getBoundingClientRect !== 'function') return { up: 0, down: 0 };
  const svg = el.ownerSVGElement || el.closest?.('svg');
  let stem = null;
  try { stem = svg?.querySelector?.(`#${CSS.escape(el.id)}-stem`) ?? null; } catch { stem = null; }
  if (!stem) return { up: 0, down: 0 };
  const head = el.getBoundingClientRect();
  const r = stem.getBoundingClientRect();
  if (!r.height) return { up: 0, down: 0 };
  return { up: Math.max(0, head.top - r.top), down: Math.max(0, r.bottom - head.bottom) };
}

/**
 * How far the engraved ink in a note's column reaches past it, for the fingering row: `{ up, down }`, both >= 0, in
 * the units the boxes are given in (one space for all of them: the drill reads them in the engraving's own SVG units,
 * so the answer does not move when the camera does).
 *
 * The column is the finger number's width over the notehead (or the head's, if wider): a tuplet numeral is centred on
 * its bracket, not on a note, and a numeral beside the head still meets a number as wide as a digit. Ink counts for a
 * note when it belongs to the note's own staff, i.e. no other staff is nearer to it, however far past the lines it
 * sits: a tuplet numeral over a steep beam stands five or six spaces above the staff, and a row set under it lands on
 * it. Ink nearer another staff (the other hand's, the next system's) is that staff's.
 *
 * @param {{left:number,right:number,top:number,bottom:number}} head - the note's box (its heads; top/bottom the row's reference)
 * @param {Array<{left:number,right:number,top:number,bottom:number}>} ink - every engraved mark's box
 * @param {Array<{top:number,bottom:number}>} staves - each staff's top and bottom line
 * @param {number} [halfWidth] - half the finger number's width
 */
export function inkReach(head, ink = [], staves = [], halfWidth = 0) {
  if (![head?.left, head?.right, head?.top, head?.bottom].every(Number.isFinite)) return { up: 0, down: 0 };
  const distance = (staff, top, bottom) => Math.max(0, staff.top - bottom, top - staff.bottom);
  const nearest = (top, bottom) => staves.reduce((best, staff) => {
    const d = distance(staff, top, bottom);
    return !best || d < best.d ? { staff, d } : best;
  }, null)?.staff ?? null;
  const own = nearest(head.top + (head.bottom - head.top) / 2, head.top + (head.bottom - head.top) / 2);
  const centre = (head.left + head.right) / 2;
  const half = Math.max(halfWidth, (head.right - head.left) / 2);
  let up = 0;
  let down = 0;
  for (const box of ink) {
    if (!box || box.right < centre - half || box.left > centre + half) continue;
    const mid = box.top + (box.bottom - box.top) / 2;
    if (own && nearest(mid, mid) !== own) continue;
    if (box.top < head.top) up = Math.max(up, head.top - box.top);
    if (box.bottom > head.bottom) down = Math.max(down, box.bottom - head.bottom);
  }
  return { up, down };
}

/** Half a finger number's width at font size `size` (a digit is a little over half an em wide), with a hair to spare. */
export const fingerHalfWidth = (size) => size * 0.3 + 1;

/** The finger numbers' font size, from the engraving's line spacing. */
export const fingeringSize = (lineSpacing = 10) => Math.max(14, Math.round(lineSpacing * 1.7));

/** The marks a surface draws into the engraved SVG itself (cursor, verdicts, badges, the wrong-note ghost): never ink. */
export const OWN_MARK = /(^|\s)piano-(score-passage__|note-ghost)/;

/**
 * Every engraved note read off the screen at one moment, in the LAYER's own units (its screen matrix taken back): where
 * the note is (`x` its heads' centre, `top`/`bottom` its group's box) and how far the ink in its column on its own staff
 * reaches past it (`inkReach`: stems, beams, tuplet numerals and brackets, slurs, words). The score view's default.
 *
 * The layout's boxes are screen pixels from engrave time, which are not the layer's units whenever anything between
 * the two is scaled (the kiosk's design canvas fitted to a bigger screen put every number half a bar to the right and
 * onto the noteheads); read this way the numbers land on their notes at any scale, and stay put between frames.
 *
 * @param {SVGSVGElement} layer - the fingering layer's own <svg>
 * @param {Array} steps - the layout's steps (notes carry `el`, the engraved note group)
 * @param {Array<{top:number, lineSpacing:number}>} [staffBoxes] - the layout's staves, in OSMD's pixels (the engraved <svg>'s size attributes)
 * @param {number} [halfWidth] - half a finger number's width, in layer units
 * @returns {{ notes: Map<Element, {x:number, top:number, bottom:number, up:number, down:number}>, key: string }}
 */
export function measureEngraved(layer, steps = [], staffBoxes = [], halfWidth = 0) {
  const notes = new Map();
  const engraving = (steps ?? []).flatMap((step) => step?.notes ?? []).map((note) => note?.el?.ownerSVGElement).find(Boolean);
  if (!layer || !engraving) return { notes, key: '' };
  const matrix = (svg) => { try { return svg.getScreenCTM?.() ?? null; } catch { return null; } };
  const layerCtm = matrix(layer);
  let inverse = null;
  try { inverse = layerCtm?.inverse?.() ?? null; } catch { inverse = null; }
  // Screen to layer: the inverse screen matrix (no rotation or skew on the kiosk); identity where there is none.
  const toLayer = (x, y) => (inverse && Number.isFinite(inverse.a)
    ? { x: inverse.a * x + inverse.c * y + inverse.e, y: inverse.b * x + inverse.d * y + inverse.f } : { x, y });
  const box = (r) => {
    const a = toLayer(r.left, r.top);
    const b = toLayer(r.right, r.bottom);
    return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
  };
  // The staff boxes are OSMD's pixels: the engraved <svg>'s own width/height attributes, which are not its viewBox
  // units once it is zoomed. Its box on screen over its height attribute takes them to the screen; without one (no
  // attribute), its screen matrix.
  const e = matrix(engraving);
  const rect = engraving.getBoundingClientRect?.();
  const tall = parseFloat(engraving.getAttribute?.('height'));
  const toScreen = rect?.height && tall > 0
    ? (y) => rect.top + (y * rect.height) / tall
    : (y) => (Number.isFinite(e?.d) && e.d ? e.d : 1) * y + (Number.isFinite(e?.f) ? e.f : 0);
  const staves = (staffBoxes ?? []).filter((s) => Number.isFinite(s?.top) && Number.isFinite(s?.lineSpacing))
    .map((s) => ({ top: toLayer(0, toScreen(s.top)).y, bottom: toLayer(0, toScreen(s.top + 4 * s.lineSpacing)).y }));
  const ink = [...engraving.querySelectorAll('path, rect, text, line')]
    .filter((el) => { for (let n = el; n && n !== engraving; n = n.parentNode) if (OWN_MARK.test(String(n.getAttribute?.('class') ?? ''))) return false; return true; })
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width || r.height)
    .map(box);
  const round = (v) => Math.round(v * 100) / 100;
  for (const note of (steps ?? []).flatMap((step) => step?.notes ?? [])) {
    const el = note?.el;
    if (!el?.getBoundingClientRect || notes.has(el)) continue;
    const whole = el.getBoundingClientRect();
    if (!whole?.height) continue;
    const own = box(whole);
    const heads = [...(el.querySelectorAll?.('.vf-notehead') ?? [])].map((head) => head.getBoundingClientRect()).filter((r) => r.width).map(box);
    const left = heads.length ? Math.min(...heads.map((h) => h.left)) : own.left;
    const right = heads.length ? Math.max(...heads.map((h) => h.right)) : own.right;
    const { up, down } = inkReach({ left, right, top: own.top, bottom: own.bottom }, ink, staves, halfWidth);
    notes.set(el, { x: round((left + right) / 2), top: round(own.top), bottom: round(own.bottom), up: round(up), down: round(down) });
  }
  return { notes, key: JSON.stringify([...notes.values()]) };
}

/**
 * Clear paper (layout px) a page keeps above every system for its finger numbers: a stack of `rows` numbers (a
 * triad's fingers) set its gap past the system's ink, as `fingeringMarks` stacks them. The first system's numbers
 * would otherwise stand above the page and be cut off.
 * @param {number} lineSpacing - the engraving's staff-line spacing in layout px
 * @param {number} [rows]
 */
export function fingeringHeadroom(lineSpacing, rows = 3) {
  const size = fingeringSize(lineSpacing);
  return Math.round(size * 0.3) + (rows - 1) * Math.round(size * 0.95) + Math.ceil(size * 0.75) + 2;
}

/**
 * The strips one hand's numbers take, `[top, bottom]` in layout px (a number's text box, with its white halo, reaches
 * about its size over its baseline and a third of it under), merged where they overlap: the paper a page must keep over (rh) or under (lh) each system.
 * @param {Array<{hand:string, y:number}>} marks
 * @param {number} size
 * @param {'rh'|'lh'} [hand]
 * @returns {Array<[number, number]>}
 */
export function rowStrips(marks, size, hand = 'rh') {
  const strips = (marks ?? []).filter((m) => m.hand === hand && Number.isFinite(m.y))
    .map((m) => [Math.floor(m.y - size * 1.05) - 2, Math.ceil(m.y + size * 0.35) + 2])
    .sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const strip of strips) {
    const last = merged[merged.length - 1];
    if (last && strip[0] <= last[1]) last[1] = Math.max(last[1], strip[1]);
    else merged.push([...strip]);
  }
  return merged;
}

/**
 * The numbers to draw, plus the hand-measures whose counts did not match.
 * @param {Array<{measure:number, notes:Array<{midi,staff,x,top,bottom}>}>} steps - in onset order
 * @param {Object<string,{rh?:Array<number|null>, lh?:Array<number|null>}>} fingerings
 * @param {number} [size] - the number's font size in layout pixels
 * @param {(note) => {up:number, down:number}} [reach] - how far each note's stem reaches
 * @returns {Array<{key,measure,hand,midi,finger,x,y}> & {mismatches?: Array}}
 */
export function fingeringMarks(steps, fingerings, size = 16, reach = () => ({ up: 0, down: 0 })) {
  const marks = [];
  const mismatches = [];
  // No steps yet means no engraving yet: nothing to pair, nothing to report.
  if (!fingerings || typeof fingerings !== 'object' || !Array.isArray(steps) || !steps.length) return Object.assign(marks, { mismatches });
  const gap = Math.round(size * 0.3);
  const line = Math.round(size * 0.95);
  for (const [key, hands] of Object.entries(fingerings)) {
    const measure = Number(key);
    if (!Number.isInteger(measure) || !hands) continue;
    const measureSteps = steps.filter((s) => s?.measure === measure);
    for (const [hand, staff] of HANDS) {
      const fingers = hands[hand];
      if (!Array.isArray(fingers) || !fingers.length) continue;
      // Each step's notes on this staff, low to high; a repeat walks the same
      // engraved notes again, so a note already seen is the same note.
      const seen = new Set();
      const chords = [];
      for (const step of measureSteps) {
        const chord = (step.notes || [])
          .filter((n) => n.staff === staff)
          .filter((n) => {
            const id = `${n.midi}|${n.x}`;
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          })
          .sort((a, b) => a.midi - b.midi);
        if (chord.length) chords.push(chord);
      }
      const count = chords.reduce((sum, c) => sum + c.length, 0);
      if (count !== fingers.length) {
        mismatches.push({ measure, hand, notes: count, fingers: fingers.length });
        continue;
      }
      // One row per hand-measure, past the furthest head or stem tip.
      const notes = chords.flat();
      const rowTop = Math.min(...notes.map((n) => n.top - reach(n).up)) - gap;
      const rowBottom = Math.max(...notes.map((n) => n.bottom + reach(n).down)) + gap + size * 0.75;
      let at = 0;
      for (const chord of chords) {
        const k = chord.length;
        chord.forEach((note, j) => {
          const finger = fingers[at + j];
          if (finger == null) return;
          // Text y is the baseline. Above: the lowest note's number nearest the
          // staff. Below: the highest note's number nearest the staff.
          const y = hand === 'rh' ? rowTop - j * line : rowBottom + (k - 1 - j) * line;
          marks.push({ key: `${measure}-${hand}-${at + j}`, measure, hand, midi: note.midi, finger, x: note.x, y: Math.round(y) });
        });
        at += k;
      }
    }
  }
  return Object.assign(marks, { mismatches });
}

/**
 * @param {Object} p
 * @param {Array} p.steps - the layout's cursor steps (osmdRender buildSteps)
 * @param {Object|null} p.fingerings - the Learn file's `fingerings.measures`, as the server sent them
 * @param {number} [p.lineSpacing] - the engraving's staff-line spacing in layout pixels
 * @param {string|null} [p.viewBox] - the engraved SVG's camera, when it has one (a Learn drill's
 *   ScorePassage fits the engraving to its stage with a viewBox): the layer takes the same one,
 *   `xMidYMid meet`, so its layout-pixel numbers land on the notes the camera shows.
 * @param {number|null} [p.dimBefore] - score measure index: numbers over earlier bars (a drill's dimmed lead-in) are dimmed with their noteheads
 * @param {Array<{top:number, lineSpacing:number}>} [p.staffBoxes] - the layout's staves (SVG units), for the default reach
 * @param {(strips: {heads: Array<[number, number]>, feet: Array<[number, number]>}) => void} [p.onInk] - told the
 *   strips each hand's numbers take (`rowStrips`: the right hand's over a system, the left hand's under it) whenever
 *   they change: a page that cuts and centres on the engraving's ink keeps them with their system
 * @param {(note) => {up:number, down:number}} [p.reach] - how far each note's engraved ink reaches, in layout pixels
 *   (default: `measureEngraved`, read from the SVG on screen, which is layout pixels when the engraving is unscaled:
 *   stems, beams, tuplet numerals and brackets in the note's column on its own staff)
 */
export default function FingeringLayer({ steps, fingerings, lineSpacing = 10, viewBox = null, reach = null, staffBoxes = null, dimBefore = null, onInk = null }) {
  const size = fingeringSize(lineSpacing);
  // With no reach given (the score view), every note is read off the engraving in this layer's own units once the
  // layer is on screen (`measureEngraved`), before it paints: the first frame is already the measured one.
  const layerRef = useRef(null);
  const [measured, setMeasured] = useState(null);
  useLayoutEffect(() => {
    if (reach) return;
    const next = measureEngraved(layerRef.current, steps, staffBoxes ?? [], fingerHalfWidth(size));
    setMeasured((previous) => (previous && previous.key === next.key && previous.steps === steps ? previous : { ...next, steps }));
  }, [reach, steps, staffBoxes, size]);
  const placedSteps = useMemo(() => {
    const read = !reach && measured?.steps === steps ? measured.notes : null;
    if (!read?.size) return steps;
    return steps.map((step) => ({ ...step, notes: (step.notes ?? []).map((note) => {
      const at = read.get(note.el);
      return at ? { ...note, x: at.x, top: at.top, bottom: at.bottom } : note;
    }) }));
  }, [reach, measured, steps]);
  const ownReach = useCallback((note) => {
    const at = measured?.notes?.get(note?.el);
    return at ? { up: at.up, down: at.down } : stemReach(note);
  }, [measured]);
  const marks = useMemo(() => fingeringMarks(placedSteps, fingerings, size, reach ?? ownReach), [placedSteps, fingerings, size, reach, ownReach]);
  const logged = useRef(new Set());
  useEffect(() => {
    for (const m of marks.mismatches) {
      const id = `${m.measure}|${m.hand}|${m.notes}|${m.fingers}`;
      if (logged.current.has(id)) continue;
      logged.current.add(id);
      logger().warn('piano.score.fingering-mismatch', m);
    }
  }, [marks]);

  // The right hand's rows stand over their system, the left hand's under it: a page must keep both with it.
  const inkKey = useRef('');
  useEffect(() => {
    if (!onInk) return;
    const strips = { heads: rowStrips(marks, size, 'rh'), feet: rowStrips(marks, size, 'lh') };
    const key = JSON.stringify(strips);
    if (key === inkKey.current) return;
    inkKey.current = key;
    onInk(strips);
  }, [marks, size, onInk]);

  if (!marks.length) return null;
  return (
    <svg ref={layerRef} className="piano-fingering" aria-hidden="true" style={{ '--fingering-size': `${size}px` }}
      {...(viewBox ? { viewBox, preserveAspectRatio: 'xMidYMid meet' } : {})}>
      {marks.map((m) => (
        <text key={m.key} className={`piano-fingering__number is-${m.hand}${Number.isInteger(dimBefore) && m.measure < dimBefore ? ' is-lead-in' : ''}`} x={m.x} y={m.y} textAnchor="middle">
          {m.finger}
        </text>
      ))}
    </svg>
  );
}
