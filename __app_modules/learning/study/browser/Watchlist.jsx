import { useEffect, useRef, useState } from 'react';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { useVisibleRefresh } from '@/lib/hooks/useVisibleRefresh.js';
import { DaysideAPI } from '@/lib/api.mjs';
import { Button } from '@/lib/ui/Button.jsx';
import { Select } from '@/lib/ui/Select.jsx';
import { ErrorState, LoadingState } from '@/lib/ui/states.jsx';
import { CastButton, EmbeddedPlaybackStatus, useSessionController } from '../../../media/media/browser/embedded.mjs';
import { audioFor, dateLabel, editionName, playbackInput, readingFor, studyGroups, watchlistPath } from './schedule.js';
import Listening, { clock } from './Listening.jsx';
import ReadingDialog from './ReadingDialog.jsx';

function ChapterRows({ items, active, onSelect }) {
  return <ul className="study-rows">{items.map(item => {
    const edition = readingFor(item);
    const label = item.complete ? 'Complete' : item.status === 'unavailable' ? 'Unavailable'
      : edition?.percent > 0 ? Math.round(edition.percent) + '%' : edition?.verse ? 'Verse ' + edition.verse
        : item.rank != null && item.uid === active ? 'Selected' : 'Unread';
    return <li key={item.uid}>
      <Button bare className="study-row" aria-pressed={item.uid === active}
        onClick={() => onSelect(item)}>
        <span>{item.title}</span>
        <small>{editionName(edition?.version)}</small>
        <small className={item.complete ? 'study-done' : ''}>{label}</small>
      </Button>
    </li>;
  })}</ul>;
}

export default function Watchlist({ name }) {
  const path = watchlistPath + '/' + encodeURIComponent(name);
  const { data, error, reload, poll, refresh } = useApiResource(path, { dedupe: false, label: 'study schedule' });
  const [selection, select] = useState(null);
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState(null);
  const [remote, setRemote] = useState(null);
  const request = useRef(null);
  const heading = useRef(null);
  const { queue, snapshot } = useSessionController('local');
  const { snapshot: destination } = useSessionController(remote ? { deviceId: remote } : 'local');
  const remotePlaying = remote && destination?.currentItem &&
    ['playing', 'buffering', 'stalled'].includes(destination.state);
  useVisibleRefresh({ reload: poll, intervalMs: snapshot?.currentItem || remote ? 15000 : 60000, refreshOnFocus: true });
  useEffect(() => () => request.current?.abort(), []);

  if (!data) return error ? <ErrorState label="Watchlist" onRetry={reload} error={error} />
    : <LoadingState label="schedule" />;
  const { next, current, due, finished, missed, upcoming, index, end, days } = studyGroups(data);
  const selected = selection && index.get(selection.uid);
  const chapter = selected || next || current.find(item => !item.complete) || missed[0];
  const edition = readingFor(chapter, selected && selection.version);
  const audio = audioFor(chapter, edition, data.translationStrategy, selected && selection.explicit);
  const input = audio && playbackInput(name, chapter, audio);
  const incomplete = current.filter(item => !item.complete);
  const sameAsNext = next?.uid === chapter?.uid && next?.version === edition?.version;

  function choose(item, version) {
    select(item && { uid: item.uid, version: version || item.version, explicit: !!version });
    if (!version) heading.current?.focus();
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
      await refresh({ followSuperseding: true }).catch(() => {});
      if (abort.signal.aborted) return;
      const label = index.get(uid)?.title;
      setNotice({ uid, version, undoToken: result?.undoToken, message: undo ? 'Progress restored.'
        : action === 'bookmark' ? label + ' · Verse ' + verse + ' saved.' : label + ' · ' + editionName(version) + ' complete.' });
      if (action === 'complete') {
        setReading(false);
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
  return <>
    {error && <ErrorState title="Could not refresh this schedule" onRetry={reload} error={error} />}
    <div className="study-layout">
      <div>
        <section className="study-next" aria-label="Reading">
          <small className="study-kicker">{chapter ? chapter.skipAfter < data.today ? 'Catch up'
            : sameAsNext ? 'Up next' : 'Selected reading' : 'Progress'}</small>
          <h3 ref={heading} tabIndex={-1}>{chapter?.title ?? (upcoming.length ? 'Caught up' : 'Schedule complete')}</h3>
          {chapter && !edition ? <p role="status">This reading has no available translation. <Button variant="plain" onClick={reload}>Retry</Button></p> : chapter ? <>
            <div className="study-meta">
              {chapter.editions.length > 1
                ? <Select aria-label="Translation" density="compact" value={edition.version}
                    onChange={event => choose(chapter, event.target.value)}>
                    {chapter.editions.map(entry => <option key={entry.version} value={entry.version}>
                      {editionName(entry.version)}{entry.complete ? ' · Complete' : ''}
                    </option>)}
                  </Select>
                : <span>{editionName(edition.version)}</span>}
              {edition.complete ? <span>Complete</span> : <>
                {edition.verse > 0 && <span>Verse {edition.verse}</span>}
                {audio?.duration > 0 && <span>{audio.playhead > 0 && clock(audio.playhead) + ' / '}{clock(audio.duration)}</span>}
              </>}
            </div>
            <div className="study-actions">
              {edition.readable && <Button density="compact" onClick={() => {
                choose(chapter, edition.version);
                setReading(true);
              }}>Read</Button>}
              {input && <>
                <Button density="compact" variant="secondary" disabled={!!remotePlaying} onClick={() => {
                  setRemote(null);
                  queue.playNow(input, { clearRest: true });
                }}>Listen{audio.version !== edition.version && ' · ' + editionName(audio.version)}</Button>
                <CastButton item={input} title={input.title} contentId={input.contentId}
                  onAction={result => setRemote(result?.targetIds?.[0] ?? null)} />
              </>}
              {!edition.complete && <Button variant="plain" density="compact" disabled={pending} onClick={() => save('complete')}>Mark complete</Button>}
              {selected && !sameAsNext && <Button variant="plain" onClick={() => choose(null)}>Back to next</Button>}
            </div>
            {remotePlaying && <p role="status">Pause or stop the screen to listen here.</p>}
            {(!audio || !edition.readable) && <p role="status">{!audio && !edition.readable ? 'This translation is unavailable.'
              : !audio ? 'Audio unavailable for this translation.' : 'Text unavailable for this translation.'}
              <Button variant="plain" onClick={reload}>Retry</Button></p>}
          </> : <p>{upcoming.length ? 'Next reading opens ' + dateLabel(upcoming[0].waitUntil) + '.' : 'Choose any completed chapter to read again.'}</p>}
        </section>
        <Listening onChange={poll} />
        {!reading && feedback}
        {current.length > 0 && <section className="study-week">
          <h3>This week <small>{dateLabel(current[0].waitUntil)} – {dateLabel(end)}</small></h3>
          <p>{incomplete.length ? (current.length - incomplete.length) + ' of ' + current.length + ' complete · ' + incomplete.length + ' left · ' + days + (days === 1 ? ' day' : ' days') + ' remaining' : 'All readings complete'}</p>
          <div className="study-meter" aria-hidden="true">{current.map(item => <i className={item.complete ? 'complete' : ''} key={item.uid} />)}</div>
          <ChapterRows items={current} active={chapter?.uid} onSelect={choose} />
        </section>}
      </div>
      <aside aria-label="Watchlist progress">
        <h3>Progress</h3>
        <p>{finished.length} of {due.length} chapters complete through today</p>
        {missed.length > 0 && <details><summary>Catch up <small>{missed.length}</small></summary>
          <ChapterRows items={missed} active={chapter?.uid} onSelect={choose} /></details>}
        {upcoming.length > 0 && <details><summary>Coming up <small>{dateLabel(upcoming[0].waitUntil)}</small></summary>
          <ul className="study-rows">{upcoming.map(item => <li key={item.uid} className="study-row">
            <span>{item.title}</span><small>{dateLabel(item.waitUntil)}</small>
          </li>)}</ul></details>}
        {finished.length > 0 && <details><summary>Completed <small>{finished.length}</small></summary>
          <ChapterRows items={finished.slice().reverse()} active={chapter?.uid} onSelect={choose} /></details>}
      </aside>
    </div>
    {reading && selected && edition && <ReadingDialog chapter={chapter} edition={edition} busy={pending}
      feedback={feedback} onSave={save} onClose={() => setReading(false)} />}
    <EmbeddedPlaybackStatus target={remote} setTarget={setRemote} />
  </>;
}
