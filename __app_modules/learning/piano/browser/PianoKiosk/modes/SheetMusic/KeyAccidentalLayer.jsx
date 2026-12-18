// KeyAccidentalLayer.jsx — a clearly visible, pulsing sharp or flat beside each notehead the key signature alters.
//
// A reminder, not engraving: after a learner has played the natural for the sharp (or flat) the key implies a few
// times (shared/music/keyAccidentals.mjs), the score shows the accidental they keep leaving out. It is semi-opaque
// and breathes in OPACITY only (one @keyframes on the <svg>, so every glyph pulses in phase); never a filter, never a
// transform. Mounted by the drill, never on a Silver check (LearnLab decides).
//
// One <svg> in the layout's pixel space, like LearnInkLayer/FingeringLayer. Glyphs are the hand-drawn sharp/flat
// paths (wetGlyphs `accidental`), never Unicode music characters.
import './KeyAccidentalLayer.scss';
import { accidental } from '../Composer/wetGlyphs.jsx';
import { isKeyAltered } from '../../../../../../../shared/music/keyAccidentals.mjs';

/** Engraved accidentals span about 3 staff spaces; the hand-drawn glyph spans about 1.4 of its own size. */
const GLYPH_SCALE = 2;
/** How far the hand-drawn glyph reaches left and right of its anchor, in its own size (wetGlyphs `accidental`). */
const REACH = { sharp: { left: 0.36, right: 0.36 }, flat: { left: 0.2, right: 0.26 } };
/** The white space between the glyph and its notehead, in staff spaces (an engraved accidental's gap). */
const HEAD_GAP = 0.25;
/** The least space kept from the notehead before it, and the smallest the glyph may shrink to fit, in staff spaces. */
const NEIGHBOUR_GAP = 0.15;
const MIN_SCALE = 1.1;

/**
 * The notehead's vertical centre. A note's box can be the whole engraved note (its stem too), so it is not the box's
 * centre: with the engraved SVG at hand, the head's own element (`.vf-notehead`) is read as a share of the note's box
 * (the share does not depend on the camera's units). Without it, a box taller than a head has its head at the end the
 * stem leaves: the top for a note above the staff's middle line (stem down), the bottom below it (stem up).
 */
export function headCentreY(note, spacing, staffBox = null) {
  const top = note.top;
  const bottom = note.bottom;
  const height = bottom - top;
  if (!(height > spacing * 1.6)) return (top + bottom) / 2;
  const el = note.el;
  try {
    const head = el?.querySelector?.('.vf-notehead');
    const whole = el?.getBoundingClientRect?.();
    const own = head?.getBoundingClientRect?.();
    if (own && whole && whole.height > 0 && own.height > 0) return top + ((own.top + own.bottom) / 2 - whole.top) / whole.height * height;
  } catch { /* fall through to the staff's own reading */ }
  // A stem down hangs from a head on or above the middle line, a stem up rises from one on or below it. When only one
  // end can be the head, it is; when both could (a stem across the middle line), the box's centre.
  const middle = Number.isFinite(staffBox?.top) ? staffBox.top + 2 * spacing : null;
  const atTop = top + spacing / 2;
  const atBottom = bottom - spacing / 2;
  const topFits = middle != null && atTop <= middle + spacing / 4;
  const bottomFits = middle != null && atBottom >= middle - spacing / 4;
  return topFits && !bottomFits ? atTop : bottomFits && !topFits ? atBottom : (top + bottom) / 2;
}

/**
 * @param {Object} p
 * @param {Array<{x:number, top:number, bottom:number, width?:number, staff:number, system?:number, midi:number}>} p.notes
 *   the score's noteheads (layout steps' notes): x is the head's centre, top/bottom its box.
 * @param {Array<{system:number, staff:number, lineSpacing:number}>} p.staffBoxes
 * @param {number} p.keyFifths the sounding key signature
 * @param {string|null} [p.viewBox] the engraved SVG's camera, when it has one (see FingeringLayer)
 */
export default function KeyAccidentalLayer({ notes = [], staffBoxes = [], keyFifths = 0, viewBox = null }) {
  if (!keyFifths || !notes.length) return null;
  const sign = keyFifths > 0 ? 1 : -1;
  const glyphs = [];
  notes.forEach((note, index) => {
    if (!isKeyAltered(note.midi, keyFifths) || !Number.isFinite(note.x) || !Number.isFinite(note.top) || !Number.isFinite(note.bottom)) return;
    const box = staffBoxes.find((b) => b.staff === note.staff && (note.system == null || b.system === note.system)) ?? staffBoxes[0];
    const spacing = box?.lineSpacing ?? 10;
    // The glyph is drawn at 2x the line spacing so it matches an engraved sharp/flat (about three staff spaces tall). It sits
    // where an engraved one would: its right edge (stroke included) a small gap left of the head's left edge, which is also
    // where a down stem is, so it clears the head and its stem. It never reaches the note before it on the staff (its head,
    // and an up stem at the head's right edge): with too little room it shrinks, then its gap narrows; with none, it is left out.
    const reach = REACH[sign > 0 ? 'sharp' : 'flat'];
    const headLeft = note.x - (note.width ?? spacing * 1.3) / 2;
    const before = notes.filter((other) => other !== note && other.staff === note.staff && (other.system ?? null) === (note.system ?? null)
      && Number.isFinite(other.x) && other.x < headLeft)
      .map((other) => other.x + (other.width ?? spacing * 1.3) / 2);
    const floor = before.length ? Math.max(...before) + spacing * NEIGHBOUR_GAP : -Infinity;
    const fits = (size, gap) => headLeft - spacing * gap - (size * (reach.left + reach.right) + Math.max(1, size * 0.11));
    let size = spacing * GLYPH_SCALE;
    let gap = HEAD_GAP;
    if (fits(size, gap) < floor) {
      const room = headLeft - spacing * gap - floor;
      size = Math.max(spacing * MIN_SCALE, room / (reach.left + reach.right + 0.11));
      if (fits(size, gap) < floor) gap = NEIGHBOUR_GAP;
      if (fits(size, gap) < floor) return;
    }
    const stroke = Math.max(1, size * 0.11) / 2;
    const left = headLeft - spacing * gap - stroke - size * reach.right;
    const y = headCentreY(note, spacing, box);
    glyphs.push(<g key={`${index}:${note.x}:${note.midi}`} className="piano-key-accidental__glyph">{accidental(sign, left, y, size, 'piano-key-accidental')}</g>);
  });
  if (!glyphs.length) return null;
  return (
    <svg className="piano-key-accidental" aria-hidden="true" {...(viewBox ? { viewBox, preserveAspectRatio: 'xMidYMid meet' } : {})}>
      {glyphs}
    </svg>
  );
}
