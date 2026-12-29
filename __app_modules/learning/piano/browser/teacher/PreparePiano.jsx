import { useMemo, useState } from 'react';
import { Button, FieldRow, Select } from '@/lib/ui';
import { UploadModal } from '../admin/SheetMusicLibrary.jsx';
import { PassageStrip } from '../admin/SheetMusicScore.jsx';
import { parseMusicXml } from '../../../../../__capabilities/music-notation/browser/parseMusicXml.js';
import { MusicXmlRenderer } from '../../../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx';
import { excerptMusicXml } from '../PianoKiosk/modes/Exercises/scorePassageXml.js';
import { readMaterial, scales, eventsFor, maxPresses } from '../../portable/music/instruction.mjs';
import { uploadLessonScore, useScoreSource } from './scoreSource.js';
import './lesson.scss';

export default function PreparePiano({ material, change, initial }) {
  if (!initial()) return <PassageEditor {...{ material, change }} />;
  return <><label>Scale<Select density="compact" value={material?.id ?? ''} onChange={event =>
    change({ owner: 'piano', id: event.target.value, revision: '1' })}>
    <option value="" disabled>Choose a scale</option>
    {scales.map(key => <option key={key} value={'scale-' + key}>{key} major</option>)}
  </Select></label><span>For supervised or instructor-led lessons.</span></>;
}

function PassageEditor({ material, change }) {
  const [version, refresh] = useState(0);
  const [uploading, upload] = useState(false);
  const [selected, select] = useState(material?.id ?? '');
  const catalog = useScoreSource(undefined, version);
  const source = useScoreSource(selected || null, version);
  const choose = id => { select(id); change(null); };
  const folders = catalog.data?.folders ?? [];
  return <section className="piano-lesson">
    <span>For supervised or instructor-led lessons.</span>
    <div className="instruct-line">
      <label>Sheet music<Select density="compact" value={selected} onChange={event => choose(event.target.value)}>
        <option value="">Choose a score</option>
        {catalog.data?.scores.map(score => <option key={score.id} value={score.id}>{score.title}</option>)}
      </Select></label>
      <Button density="compact" variant="secondary" disabled={!folders.length} onClick={() => upload(true)}>Upload MusicXML</Button>
    </div>
    {catalog.error || source.error ? <p role="alert">{catalog.error || source.error}
      <Button density="compact" onClick={() => refresh(version + 1)}>Retry</Button></p>
      : !catalog.data || (selected && !source.data) ? <p role="status">Loading scores…</p>
      : !catalog.data.scores.length ? <p>No scores available. {folders.length ? 'Upload a score to begin.' : 'Check Piano folders in Admin.'}</p>
      : source.data && <Range key={selected} score={source.data} {...{ material, change }} />}
    {uploading && <UploadModal opened folders={folders} upload={uploadLessonScore} onClose={() => upload(false)}
      onUploaded={({ id }) => { upload(false); refresh(version + 1); choose(id); }} />}
  </section>;
}

function Range({ score, material, change }) {
  const item = readMaterial(material);
  const [from, to] = (item?.passage ?? '1-1').split('-');
  const [first, setFirst] = useState(from);
  const [last, setLast] = useState(to);
  const measures = useMemo(() => {
    try { return parseMusicXml(score.xml).parts[0]?.measures ?? []; } catch { return []; }
  }, [score]);
  const start = Number(first) - 1, end = Number(last) - 1;
  const valid = Number.isInteger(start) && start >= 0 && Number.isInteger(end) && end >= start && end < measures.length;
  const passage = (start + 1) + '-' + (end + 1);
  const xml = useMemo(() => valid ? excerptMusicXml(score.xml, { start, end }).musicXml : null, [valid, start, end, score]);
  const count = useMemo(() => valid ? eventsFor({ passage }, score.xml).reduce((n, event) => n + event.notes.length, 0) : 0,
    [score, passage, valid]);
  const apply = () => change({ owner: 'piano', id: score.id, revision: score.revision + ':' + passage });
  const edit = (setter, value) => { setter(value); change(null); };
  if (!measures.length) return <p role="alert">Could not read this score.</p>;
  return <>
    <FieldRow>
      <label>First bar<input type="number" min={1} max={measures.length} className="ds-input" value={first}
        onChange={event => edit(setFirst, event.target.value)} /></label>
      <label>Last bar<input type="number" min={1} max={measures.length} className="ds-input" value={last}
        onChange={event => edit(setLast, event.target.value)} /></label>
    </FieldRow>
    {valid && xml && <div className="piano-lesson__paper">
      <MusicXmlRenderer musicXml={xml} scale={0.8} />
      <PassageStrip measures={measures} segments={[{ id: 'lesson', start, end }]} title="Lesson passage" />
    </div>}
    {!valid || !xml || !count || count > maxPresses
      ? <p role="alert">Select consecutive bars with 1–{maxPresses} playable notes.</p>
      : item && item.revision === score.revision && item.passage === passage ? <p role="status">Selected bars {passage}</p>
        : <Button density="compact" onClick={apply}>Use bars {passage}</Button>}
  </>;
}
