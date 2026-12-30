import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MusicXmlRenderer } from '../../../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx';
import ScorePassage, { paintPassageCursor } from '../PianoKiosk/modes/Exercises/ScorePassage.jsx';
import { excerptMusicXml } from '../PianoKiosk/modes/Exercises/scorePassageXml.js';

const PAGE_SCALE = 0.7;

/**
 * The learner's music, engraved here from the same document and place. A drill uses the very stage the learner has, so
 * the bars, the hands, the cursor and a wrong note are the same. A page of a score is its bars with the cursor on them.
 */
export default function StudentScore({ view, musicXml }) {
  return view.kind === 'drill' ? <Drill view={view} musicXml={musicXml} /> : <Page view={view} musicXml={musicXml} />;
}

function Drill({ view, musicXml }) {
  const { from, to } = view, parts = view.hands?.join();
  const bars = useMemo(() => ({ start: from, end: to }), [from, to]);
  const hands = useMemo(() => (parts ? parts.split(',') : null), [parts]);
  return <div className="student-view__drill">
    <ScorePassage musicXml={musicXml} sourceId="lesson-call" rangeIndices={bars} activeParts={hands} leadIn={view.leadIn}
      keepWholePassage={view.whole} hideNotation={view.hidden} showCursor={view.showCursor} cursorIndex={view.cursor} wrongMidi={view.wrong} />
  </div>;
}

function Page({ view: { from, to, at }, musicXml }) {
  const { musicXml: bars } = useMemo(() => excerptMusicXml(musicXml, { start: from, end: to }), [musicXml, from, to]);
  const [layout, setLayout] = useState(null);
  const host = useRef(null);
  const onLayout = useCallback(result => setLayout(result), []);
  const { bar, quarter } = at ?? {};
  useLayoutEffect(() => {
    if (!layout || bar === undefined) return undefined;
    const start = layout.measureMap?.find(({ index }) => index === bar - from)?.onsetQuarter;
    // The note being played, or the one still sounding there.
    const step = layout.steps?.findLast(item => item.measure === bar - from && item.onsetQuarter - start <= quarter + 0.01);
    const cursor = step && paintPassageCursor(step.notes, { staffBoxes: layout.staffBoxes ?? [], zoom: layout.scale ?? PAGE_SCALE,
      activeStaffs: [...new Set(layout.steps.flatMap(item => item.notes.map(note => note.staff ?? 0)))] });
    const paper = host.current, box = cursor?.getBoundingClientRect(), frame = paper.getBoundingClientRect();
    if (box && (box.top < frame.top || box.bottom > frame.bottom)) paper.scrollTop += box.top - frame.top - 16;
    return () => cursor?.remove();
  }, [layout, bar, quarter, from]);
  return <div className="student-view__page" ref={host}>
    {bars && <MusicXmlRenderer key={from + '-' + to} musicXml={bars} scale={PAGE_SCALE} onLayout={onLayout} />}
  </div>;
}
