import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ProportionBar } from '@/lib/ui/ProportionBar.jsx';
import { refreshStudySource, useStudySource } from './dashboard/useStudySource.js';
import { tileModel } from './dashboard/tileModel.js';
import { LessonRows, WatchlistDetails } from './dashboard/WatchlistDetails.jsx';
import { playInput, StudyMediaActions } from './playback/StudyPlayback.jsx';
import { DaysideAPI } from '@/lib/api.mjs';
import { Button } from '@/lib/ui/Button.jsx';
import { Select } from '@/lib/ui/Select.jsx';
import { ErrorState, LoadingState } from '@/lib/ui/states.jsx';
import { audioFor, editionName, readingFor, watchlistPath } from './schedule.js';
import { clock } from './Listening.jsx';
import ReadingDialog from './ReadingDialog.jsx';

function Progress({ model, format }) {
  const { progressText, completed, total } = model;
  return progressText && <div className="study-progress">
    <span>{progressText}</span>
    {format === 'progress' && total > 0 && <ProportionBar label={progressText} parts={[
      { value: completed, label: 'complete', tone: 'success' },
      { value: total - completed, label: 'remaining', tone: 'neutral' },
    ]} />}
  </div>;
}

export default function Watchlist({ tileId, tile, source, scope }) {
  const name = source.name;
  const scripture = source.kind === 'scripture';
  const path = watchlistPath + '/' + encodeURIComponent(name);
  const { data, error, reload, loadMore, loadingMore, loadMoreError } =
    useStudySource(scope, source, tile.action === 'listen' ? 'listen' : 'read');
  const location = useLocation();
  const navigate = useNavigate();
  const detail = location.state?.studyDetail;
  const [selection, select] = useState(null);
  const reader = location.state?.studyReader;
  const reading = reader?.tileId === tileId && reader?.list === name;
  const currentLocation = useRef(location.key);
  currentLocation.current = location.key;
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  if (!data) return error ? <ErrorState label="Watchlist" onRetry={reload} error={error} />
    : <LoadingState componentId="Watchlist" regionId="list" placeholder={WatchlistListShape} label="watchlist" />;
  const model = tileModel(tile, source, data);
  const selected = selection && data.items.find(item => item.uid === selection.uid);
  const chapter = selected || model.primary;
  const edition = scripture && readingFor(chapter, selected && selection.version);
  const audio = scripture && audioFor(chapter, edition, data.translationStrategy, selected && selection.explicit);
  const readable = scripture ? edition?.readable : chapter?.actions.includes('read');
  const playable = scripture ? audio : chapter?.actions.some(action => ['watch', 'listen'].includes(action));
  const input = playable && playInput(name, chapter, audio || undefined);
  const preferRead = readable && (!input || ['auto', 'read'].includes(tile.action));
  const unavailable = tile.action !== 'auto' && !(tile.action === 'read' && readable) && tile.action !== input?.medium;
  const progress = tile.showProgress && <Progress model={model} format={tile.format} />;
  const group = detail?.tileId === tileId && model.groups.find(item => item.id === detail.group);
  const preview = tile.format === 'detailed' && model.groups.find(item => ['current', 'curriculum'].includes(item.id));
  const position = scripture ? audio?.playhead : chapter?.seconds;
  const duration = scripture ? audio?.duration : chapter?.duration;
  const complete = scripture ? edition?.complete : chapter?.complete;

  function choose(item, version) {
    select(item && { uid: item.uid, version: version || item.version, explicit: !!version });
    if (group) navigate(-1);
  }

  async function save(action, verse) {
    if (request.current) return;
    const abort = new AbortController();
    request.current = abort;
    const undo = action === 'undo';
    const { uid, version, undoToken } = undo ? notice : { uid: chapter.uid, version: edition.version };
    setPending(true);
    try {
      const result = await DaysideAPI(path + '/progress', { uid, version, action, verse, undoToken }, 'POST', { signal: abort.signal });
      if (abort.signal.aborted) return;
      // Keep each action pending until its refreshed schedule is visible.
      // A failed reload has its own alert and must not discard the undo token.
      await refreshStudySource(scope, name);
      if (abort.signal.aborted) return;
      const label = data.items.find(item => item.uid === uid)?.title;
      setNotice({ uid, version, undoToken: result?.undoToken, message: undo ? 'Progress restored.'
        : action === 'bookmark' ? label + ' · Verse ' + verse + ' saved.' : label + ' · ' + editionName(version) + ' complete.' });
      if (action === 'complete') {
        if (reading && currentLocation.current === location.key) navigate(-1);
        select(null);
      }
    } catch {
      if (!abort.signal.aborted) setNotice({ ...(undo ? notice : {}), failed: true,
        message: undo ? 'Could not undo this change. Refresh to check your progress.' : 'Could not save progress. Try again.' });
    } finally {
      if (!abort.signal.aborted) setPending(false);
      request.current = null;
    }
  }

  const feedback = notice && <div role={notice.failed ? 'alert' : 'status'} className="study-feedback">
    <span>{notice.message}</span>
    {notice.undoToken && <Button variant="plain" disabled={pending} onClick={() => save('undo')}>Undo</Button>}
    <Button variant="plain" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</Button>
  </div>;
  return <section className="study-watchlist" aria-label={tile.title} data-format={tile.format}>
    {!tile.collapsible && <h2>{tile.title}</h2>}
    {error && <ErrorState title="Could not refresh this watchlist" onRetry={reload} error={error} />}
    {tile.format === 'progress' && progress}
    <h3>{chapter?.title ?? model.empty}</h3>
    {chapter && <>
      <div className="study-meta">
        {scripture && edition && (chapter.editions.length > 1
          ? <Select aria-label="Translation" density="compact" value={edition.version}
              onChange={event => choose(chapter, event.target.value)}>
              {chapter.editions.map(entry => <option key={entry.version} value={entry.version}>
                {editionName(entry.version)}{entry.complete ? ' · Complete' : ''}
              </option>)}
            </Select>
          : <span>{editionName(edition.version)}</span>)}
        {complete ? <span>Complete</span> : <>
          {edition?.verse > 0 && <span>Verse {edition.verse}</span>}
          {duration > 0 && <span>{position > 0 && clock(position) + ' / '}{clock(duration)}</span>}
        </>}
      </div>
      <div className="study-actions">
        {readable && <Button density="compact" variant={preferRead ? 'primary' : 'secondary'} onClick={() => {
          choose(chapter, edition?.version);
          navigate(location, { state: { studyReader: { tileId, list: name } } });
        }}>Read</Button>}
        {input && <StudyMediaActions input={input} target={tile.target} primary={!preferRead}
          label={audio && audio.version !== edition.version ? 'Listen · ' + editionName(audio.version) : undefined} />}
        {edition && !complete && (readable || input) && <Button variant="plain" density="compact"
          disabled={pending} onClick={() => save('complete')}>Mark complete</Button>}
        {selected && selected.uid !== model.primary?.uid &&
          <Button variant="plain" density="compact" onClick={() => choose(null)}>Back to next</Button>}
      </div>
      {(!readable && !input) ? <p role="status">{scripture ? 'This translation is unavailable.' : 'Lesson unavailable.'}
        <Button variant="plain" onClick={reload}>Retry</Button></p>
        : unavailable && <p role="status">Preferred action unavailable for this lesson.</p>}
    </>}
    {!reading && feedback}
    {tile.format !== 'progress' && progress}
    {preview && <LessonRows rows={preview.rows.filter(row => row.uid !== chapter?.uid).slice(0, 3)} items={data.items} onSelect={choose} />}
    <div className="study-groups">{model.groups.map(item => <Button key={item.id} bare aria-label={item.label}
      onClick={() => navigate(location, { state: { studyDetail: { tileId, group: item.id } } })}>
      {item.label} <span>{item.count}{data.cursor && '+'}</span>
    </Button>)}</div>
    <WatchlistDetails group={group} items={data.items} onSelect={choose} onClose={() => navigate(-1)}
      onLoadMore={data.cursor ? loadMore : undefined} error={loadMoreError} loading={loadingMore} />
    {reading && chapter && readable && <ReadingDialog chapter={chapter} edition={edition || chapter} busy={pending}
      feedback={feedback} onSave={scripture ? save : undefined} onClose={() => navigate(-1)} />}
  </section>;
}

function WatchlistListShape() {
  return <ListShape count={4} icon="cover" detail trailing />;
}
