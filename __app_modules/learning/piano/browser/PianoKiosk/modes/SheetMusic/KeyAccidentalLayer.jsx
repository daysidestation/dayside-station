// KeyAccidentalLayer.jsx — a clearly visible, pulsing sharp or flat beside each notehead the key signature alters.
//
// A reminder, not engraving: after a learner has played the natural for the sharp (or flat) the key implies a few
// times (shared/music/keyAccidentals.mjs), the score shows the accidental they keep leaving out, for a configured
// cool-off (`sheetmusic.keyAccidentals.minutes`; LearnLab drops it at the minute mark by the clock). It is semi-opaque
// and breathes in OPACITY only (one @keyframes on the <svg>, so every glyph pulses in phase); never a filter, never a
// transform animation. Mounted by the drill, never on a Silver check (LearnLab decides).
//
// Size and room come from the engraving, as for a printed accidental (owner's ruling, 2026-12-18: exactly the printed
// size, always; never shrunk, never left out). While the reminder is on, the drill writes each altered note with its
// accidental (scorePassageXml `keyReminderSpelling`), so the engraver makes room before the note and draws the glyph
// at its own size. That engraved glyph is the SLOT: it is hidden (`piano-key-accidental-slot`, opacity 0) and the
// reminder is drawn on this layer with the slot's own outline, in the slot's place. A note with no slot (nothing the
// engraver drew) takes the key signature's own glyph, moved beside its head: still the printed size.
//
// One <svg> in the engraving's own units, with the engraving's camera (its viewBox), like FingeringLayer.
import './KeyAccidentalLayer.scss';
import { isKeyAltered } from '../../../../../../../shared/music/keyAccidentals.mjs';

/** The class that hides an engraved accidental the reminder stands in for. */
export const SLOT_CLASS = 'piano-key-accidental-slot';
/** The white space an engraved accidental keeps from its notehead, in staff spaces (for a note with no slot). */
const HEAD_GAP = 0.25;

const rectOf = (node) => {
  const box = node?.getBoundingClientRect?.();
  return box && (box.width || box.height) ? box : null;
};

/** The SVG transform from a node's own units to the root SVG's, as an attribute; null when they are the same. */
function toRoot(svg, node) {
  try {
    const root = svg?.getScreenCTM?.();
    const own = node?.getScreenCTM?.();
    if (!root || !own) return null;
    const m = root.inverse().multiply(own);
    const identity = [m.a - 1, m.b, m.c, m.d - 1, m.e, m.f].every((v) => Math.abs(v) < 1e-6);
    return identity ? null : `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;
  } catch { return null; }
}

/** A screen box in the root SVG's units (the identity when the SVG has no screen matrix, as in a DOM double). */
function userBox(svg, box) {
  try {
    const inverse = svg.getScreenCTM().inverse();
    const at = (x, y) => { const p = svg.createSVGPoint(); p.x = x; p.y = y; return p.matrixTransform(inverse); };
    const a = at(box.left, box.top);
    const b = at(box.right, box.bottom);
    if ([a.x, a.y, b.x, b.y].every(Number.isFinite)) return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
  } catch { /* no screen matrix: the boxes are the SVG's units */ }
  return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
}

/**
 * The reminder's glyphs for one engraving: one per note the key alters, each the engraved slot's own outline (or, with
 * no slot, the key signature's glyph moved beside the head). Every note's engraved group (`note.el`, one per chord) is
 * read once: its accidentals are the `.vf-modifiers` paths left of its heads, and each altered note takes the one level
 * with its own head (a chord's heads low to high pair with its notes low to high).
 *
 * @param {Object} p
 * @param {SVGSVGElement} p.svg the engraved SVG
 * @param {Array<{midi:number, el?:Element, staff?:number}>} p.notes the layout's notes
 * @param {number} p.keyFifths
 * @param {number} [p.spacing] the staff's line spacing in the SVG's units (for a note with no slot)
 * @param {(note) => boolean} [p.isReminded] whether a note was spelled for the reminder (default: every note the key
 *   alters). A note with an accidental of its own (written, or needed in its bar) is not, and keeps it as engraved.
 * @returns {Array<{key:string, d:string, transform:string|null, slot:Element|null}>}
 */
export function reminderGlyphs({ svg, notes = [], keyFifths = 0, spacing = 10, isReminded = (note) => isKeyAltered(note.midi, keyFifths) }) {
  if (!svg || !keyFifths) return [];
  const glyphs = [];
  const byEl = new Map();
  for (const note of notes) {
    if (!note?.el || !isKeyAltered(note.midi, keyFifths) || !isReminded(note)) continue;
    byEl.set(note.el, [...(byEl.get(note.el) ?? []), note]);
  }
  const keyGlyph = svg.querySelector?.('.vf-keysignature path') ?? null;
  let index = 0;
  for (const [el, altered] of byEl) {
    const heads = [...(el.querySelectorAll?.('.vf-notehead') ?? [])].map((head) => ({ head, box: rectOf(head) })).filter((h) => h.box);
    const headLeft = heads.length ? Math.min(...heads.map((h) => h.box.left)) : rectOf(el)?.left ?? Infinity;
    const slots = [...(el.querySelectorAll?.('.vf-modifiers path') ?? [])]
      .map((path) => ({ path, box: rectOf(path) }))
      .filter((s) => s.box && s.box.right <= headLeft + 1);
    // All of the group's notes, low to high, against its heads, low (largest y) to high.
    const chord = [...new Set(notes.filter((n) => n?.el === el).map((n) => n.midi))].sort((a, b) => a - b);
    const rows = [...heads].sort((a, b) => b.box.top - a.box.top);
    const used = new Set();
    for (const note of [...altered].sort((a, b) => a.midi - b.midi)) {
      const row = rows[chord.indexOf(note.midi)] ?? rows[0] ?? null;
      const centre = row ? (row.box.top + row.box.bottom) / 2 : null;
      const slot = centre == null ? null : slots.filter((s) => !used.has(s.path)).reduce((best, s) => {
        const distance = Math.abs((s.box.top + s.box.bottom) / 2 - centre);
        return distance < (row.box.bottom - row.box.top) && (!best || distance < best.distance) ? { ...s, distance } : best;
      }, null);
      const key = `${index++}:${note.midi}`;
      if (slot) {
        used.add(slot.path);
        glyphs.push({ key, d: slot.path.getAttribute('d'), transform: toRoot(svg, slot.path), slot: slot.path });
        continue;
      }
      // No slot: the key signature's glyph, the printed size, its right edge a small gap left of the head and its
      // middle level with the head (the box's middle is close enough for a sharp; a flat's bowl sits low in its box).
      const keyBox = keyGlyph ? rectOf(keyGlyph) : null;
      if (!keyGlyph || !keyBox || !row) continue;
      const from = userBox(svg, keyBox);
      const head = userBox(svg, row.box);
      const dx = head.left - spacing * HEAD_GAP - from.right;
      const dy = (head.top + head.bottom) / 2 - (keyFifths > 0 ? (from.top + from.bottom) / 2 : from.top + (from.bottom - from.top) * 0.7);
      const base = toRoot(svg, keyGlyph);
      glyphs.push({ key, d: keyGlyph.getAttribute('d'), transform: `translate(${dx} ${dy})${base ? ` ${base}` : ''}`, slot: null });
    }
  }
  return glyphs;
}

/**
 * @param {Object} p
 * @param {Array<{key:string, d:string, transform?:string|null}>} p.glyphs the reminder's glyphs (`reminderGlyphs`)
 * @param {number} p.keyFifths the sounding key signature
 * @param {string|null} [p.viewBox] the engraved SVG's camera, when it has one (see FingeringLayer)
 */
export default function KeyAccidentalLayer({ glyphs = [], keyFifths = 0, viewBox = null }) {
  if (!keyFifths || !glyphs.length) return null;
  const acc = keyFifths > 0 ? 'sharp' : 'flat';
  return (
    <svg className="piano-key-accidental" aria-hidden="true" {...(viewBox ? { viewBox, preserveAspectRatio: 'xMidYMid meet' } : {})}>
      {glyphs.map((glyph) => (
        <g key={glyph.key} className="piano-key-accidental__glyph" data-acc={acc}>
          <path className="piano-key-accidental__acc" d={glyph.d} fill="currentColor" {...(glyph.transform ? { transform: glyph.transform } : {})} />
        </g>
      ))}
    </svg>
  );
}
