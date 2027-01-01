import { entriesFrom } from './journalEntries.js';
import { Button, DataSlot, dataOutcome, SubmitButton } from '@/lib/ui';
import { JournalHistoryShape } from './LogShapes.jsx';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useJournalDraft } from '../../hooks/useJournalDraft.jsx';
import { daysideApiResponse } from '@/lib/api.mjs';
import { getUser } from '@/lib/auth.js';
import { formatDate } from '../../lib/format.js';
import './Log.scss';

// The signed-in account owns the export and the new entry. Neither request
// accepts a selected household member. Keep the Markdown as text, never HTML.
function JournalHistory({ revision, date, refresh }) {
  const [search, setSearch] = useState(() => formatDate(date)
    ? new Date(date + 'T12:00:00').toLocaleDateString('en-US', { dateStyle: 'full' }) : '');
  const [count, setCount] = useState(10);
  const [result, setResult] = useState({});
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (refresh) {
      setSearch('');
      setCount(10);
    }
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    setResult(previous => ({ days: previous.days }));
    async function load() {
      const response = await daysideApiResponse('/api/v1/journalist/journal', { signal: controller.signal });
      if (!response.ok) throw new Error('Journal unavailable', { cause: response.status });
      const days = entriesFrom(await response.text());
      if (!controller.signal.aborted) setResult({ days });
    }
    load().catch(error => {
      if (controller.signal.aborted) return;
      const refused = [401, 403].includes(error.cause);
      setResult(previous => ({ days: refused ? undefined : previous.days, error, refused }));
    });
    return () => controller.abort();
  }, [revision, retry, refresh]);

  const needle = search.trim().toLowerCase();
  const days = (result.days ?? []).filter(day => [day.date, ...day.entries].some(line => line.toLowerCase().includes(needle)));
  return (
    <section className="life-journal-history" aria-label="Previous entries">
      <div className="life-log-tools">
        <h3>Previous entries</h3>
        <input className="ds-input" type="search" aria-label="Search journal" placeholder="Find a word or date" value={search}
          onChange={event => { setSearch(event.target.value); setCount(10); }} />
      </div>
      <DataSlot componentId="JournalHistory" regionId="JournalHistory" name="your journal" outcome={dataOutcome({ data: result.days, error: result.error })}
        placeholder={JournalHistoryShape} count={count} onRetry={() => setRetry(n => n + 1)}
        refused={result.refused ? 'Sign in with your own account to read your journal.' : null}
        refreshFailed={Boolean(result.error)} empty={<p className="life-muted">No entries yet. Write your first entry above.</p>}>
        {!days.length && <p role="status">No matching entries. <Button variant="plain" density="compact" onClick={() => setSearch('')}>Clear search</Button></p>}
        {days.slice(0, count).map(({ date, entries }, i) => (
          <article className="life-journal-day" key={i}>
            <h4>{date}</h4>
            <div>{entries.map((line, index) => (
              <p key={index}>{line.replace(/^\*([^*]+)\*:\s/, '$1 · ')}</p>
            ))}</div>
          </article>
        ))}
        {count < days.length && <Button variant="plain" density="compact" onClick={() => setCount(count + 10)}>Earlier entries</Button>}
      </DataSlot>
    </section>
  );
}

export function Journal() {
  const { state } = useLocation();
  const account = getUser()?.sub;
  const area = useRef(null);
  const history = useRef(null);
  const [refresh, setRefresh] = useState(0);
  function showRecent() {
    setRefresh(n => n + 1);
    history.current.focus();
  }
  const { text, edit, save, busy, error, revision } = useJournalDraft();
  useEffect(() => {
    if (state?.compose) area.current?.focus();
  }, [state]);

  return (
    <section className="life-log life-journal">
      <h2>Journal</h2>
      <form onSubmit={save}>
        <label htmlFor="life-journal-text">What would you like to remember?</label>
        <textarea className="ds-input" ref={area} id="life-journal-text" rows={5} value={text} readOnly={busy}
          onChange={event => edit(event.target.value)} />
        <div className="life-log-tools">
          <SubmitButton density="compact" pending={busy} disabled={!text.trim()}>{busy ? 'Saving…' : 'Save entry'}</SubmitButton>
          {error ? <span role="alert">{error}</span> : <span className="life-muted" role="status">{revision && !text
            ? 'Entry saved. It may take a moment to appear.'
            : account ? 'This is the private journal for ' + account + '.' : 'Only the signed-in account can open this journal.'}</span>}
        </div>
      </form>
      {revision > 0 && !text && <Button variant="plain" density="compact" onClick={showRecent}>Refresh recent entries</Button>}
      <div ref={history} tabIndex={-1}>
        <JournalHistory key={JSON.stringify([account, state?.date])} date={state?.date} revision={revision} refresh={refresh} />
      </div>
    </section>
  );
}
