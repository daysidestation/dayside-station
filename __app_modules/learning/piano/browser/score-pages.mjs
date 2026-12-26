/** A score as a document to look at: its file, and the geometry of its systems. For a page that shows one without the player. */
import { DaysideAPIText } from '../../../../frontend/src/lib/api.mjs';

export { engravedSystems, systemCuts, windowEnd } from './PianoKiosk/modes/SheetMusic/systemPaging.js';
export { measureInk } from './PianoKiosk/modes/SheetMusic/useSystemPaging.js';
export { buildEngravedMeasureRects } from './PianoKiosk/modes/SheetMusic/focusRangeGeometry.js';
export { isNotationId } from './PianoKiosk/modes/SheetMusic/sheetMusicModel.js';

/** The MusicXML behind a score's content id, read the way the score player reads it. */
export async function loadScoreXml(contentId, { signal } = {}) {
  if (contentId.startsWith('starter:')) {
    const { readInstalledScore } = await import('./PianoKiosk/modes/SheetMusic/InstalledScore.jsx');
    return (await readInstalledScore(contentId, { signal })).xml;
  }
  return DaysideAPIText(`api/v1/proxy/media/stream/${encodeURIComponent(contentId.replace(/^[a-z]+:/i, ''))}`, { signal });
}
export { titleFromScoreId } from './PianoKiosk/modes/SheetMusic/scoreTitle.js';
