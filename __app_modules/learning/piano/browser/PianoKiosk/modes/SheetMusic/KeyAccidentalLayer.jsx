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
/** How far the hand-drawn glyph reaches right of its anchor, in its own size (wetGlyphs `accidental`): the sharp's bars, the flat's bowl. */
const RIGHT_REACH = { sharp: 0.36, flat: 0.26 };
/** The white space between the glyph and its notehead, in staff spaces (an engraved accidental's gap). */
const HEAD_GAP = 0.25;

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
    // where a down stem is, so it clears the head and its stem and reaches no further left than its own width.
    const size = spacing * GLYPH_SCALE;
    const stroke = Math.max(1, size * 0.11) / 2;
    const headLeft = note.x - (note.width ?? spacing * 1.3) / 2;
    const left = headLeft - spacing * HEAD_GAP - stroke - size * RIGHT_REACH[sign > 0 ? 'sharp' : 'flat'];
    const y = (note.top + note.bottom) / 2;
    glyphs.push(<g key={`${index}:${note.x}:${note.midi}`} className="piano-key-accidental__glyph">{accidental(sign, left, y, size, 'piano-key-accidental')}</g>);
  });
  if (!glyphs.length) return null;
  return (
    <svg className="piano-key-accidental" aria-hidden="true" {...(viewBox ? { viewBox, preserveAspectRatio: 'xMidYMid meet' } : {})}>
      {glyphs}
    </svg>
  );
}
