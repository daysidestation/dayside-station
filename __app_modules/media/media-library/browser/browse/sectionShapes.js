// browse/sectionShapes.js
// How each section of the start page was drawn last time in this browser: how many
// rows, and which frames. A film's poster and an episode's still take very different
// room, and only the answer says which will come, so the next visit's loading shape
// goes by the last one. It holds no titles and no ids.
import { browserPreference } from '../../../../../frontend/src/lib/browserPreference.js';
import { artShapeOf } from "./artShape.js";
import { artMix, frameShapeOf } from "./artMix.js";

const FRAMES = new Set(['tall', 'square', 'landscape']);
const stored = browserPreference('media.home.shapes', {}, (raw) => {
  const saved = JSON.parse(raw);
  return saved && typeof saved === 'object' ? saved : null;
});

/** `{ lead, rows, frame, context, lines }` as last drawn; `usual` where there is no such visit. */
export function sectionShape(id, usual) {
  const saved = stored.read()[id];
  if (!saved) return usual;
  return {
    lead: usual.lead && (FRAMES.has(saved.lead) ? saved.lead : usual.lead),
    rows: Number.isInteger(saved.rows) && saved.rows >= 0 ? saved.rows : usual.rows,
    frame: FRAMES.has(saved.frame) ? saved.frame : usual.frame,
    context: saved.context === true,
    lines: saved.lines === 1 || saved.lines === 2 ? saved.lines : usual.lines ?? 1,
  };
}

/** @param {{lead: Object|null, rows: Object[], context: boolean, lines?: number}} drawn - the items now on the page */
export function rememberSection(id, { lead, rows, context, lines = 1 }) {
  const next = { lead: lead ? artShapeOf(lead) ?? 'square' : null, rows: rows.length, frame: frameShapeOf(artMix(rows)), context, lines };
  const all = stored.read();
  if (JSON.stringify(all[id]) === JSON.stringify(next)) return;
  stored.write(JSON.stringify({ ...all, [id]: next }));
}
