import { useEffect, useState } from 'react';
import { osmdEngrave, extractMeasureBounds, extractPerStaffGeometry } from '../../../../../__capabilities/music-notation/browser/renderers/osmdRender.js';
import { parseMusicXml } from '../../../../../__capabilities/music-notation/browser/parseMusicXml.js';
import { buildEngravedMeasureRects, engravedSystems, loadScoreXml, measureInk, systemCuts, titleFromScoreId } from '../../../../../__app_modules/learning/piano/browser/score-pages.mjs';
import getLogger from '../../../lib/logging/Logger.js';

let serial = 0;
const nextFrame = () => new Promise(resolve => { setTimeout(resolve, 0); });

function titleOf(xml, contentId) {
  try { return parseMusicXml(xml)?.title || titleFromScoreId(contentId); } catch { return titleFromScoreId(contentId); }
}

/**
 * A score, loaded and engraved once into `hostRef` for as long as it is the document. Pages are cut from that one
 * engraving, so a turn or a new highlight draws no music.
 * @returns {{ status: 'loading'|'ready'|'failed', title: string, svgId?, width?, rects?, systems?, cuts? }}
 */
export function useScoreBook({ contentId, hostRef, width, scale, load = loadScoreXml }) {
  const [book, setBook] = useState({ status: 'loading', contentId: null });
  useEffect(() => {
    if (!width) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const log = getLogger().child({ component: 'screen-companion' });
    let title = titleFromScoreId(contentId);
    setBook({ status: 'loading', contentId, title });
    (async () => {
      const startedAt = performance.now();
      const xml = await load(contentId, { signal });
      if (signal.aborted) return;
      if (!xml?.trim()) throw new Error('Empty score');
      title = titleOf(xml, contentId);
      setBook({ status: 'loading', contentId, title });
      await nextFrame(); // the strip is painted before the engraver takes the thread
      const host = hostRef.current;
      const engraved = await osmdEngrave(host, xml, { width, scale, flow: 'wrapped', shouldAbort: () => signal.aborted });
      if (!engraved || signal.aborted) return;
      const svg = host.querySelector('svg');
      svg.id = `companion-score-${++serial}`;
      const bounds = extractMeasureBounds(engraved.osmd);
      const rects = buildEngravedMeasureRects(bounds.map((_, index) => ({ index, firstStep: 0, lastStep: -1 })), bounds, extractPerStaffGeometry(engraved.osmd));
      const systems = engravedSystems(rects);
      const cuts = systemCuts(systems, engraved.height, measureInk(host.parentElement));
      if (!systems.length) throw new Error('No systems in the engraving');
      log.info('screen.companion.score', { contentId, measures: bounds.length, systems: systems.length, ms: Math.round(performance.now() - startedAt) });
      setBook({ status: 'ready', contentId, title, svgId: svg.id, width: engraved.width, rects, systems, cuts });
    })().catch(error => {
      if (signal.aborted) return;
      log.warn('screen.companion.score-failed', { contentId, error: String(error?.message ?? error) });
      setBook({ status: 'failed', contentId, title });
    });
    return () => controller.abort();
  }, [contentId, hostRef, width, scale, load]);
  return book.contentId === contentId ? book : { status: 'loading', contentId, title: titleFromScoreId(contentId) };
}
