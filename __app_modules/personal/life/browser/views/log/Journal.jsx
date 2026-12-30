import { Button } from '@/lib/ui';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useJournalDraft } from '../../hooks/useJournalDraft.jsx';
import { daysideApiResponse } from '@/lib/api.mjs';
import { getUser } from '@/lib/auth.js';
import { formatDate } from '../../lib/format.js';
import './Log.scss';

// The signed-in account owns the export and the new entry. Neither request
// accepts a selected household member. Keep the Markdown as text, never HTML.
function entriesFrom(markdown) {
  return markdown.split(/^## /m).slice(1).map(section => {
    const [date, ...lines] = section.split('\n');
    return { date, entries: lines.join('\n').split(/^\* /m).map(line => line.trim()).filter(Boolean) };
  });
}

function JournalHistory({ revision, date }) {
  const [search, setSearch] = useState(() => formatDate(date)
    ? new Date(date + 'T12:00:00').toLocaleDateString('en-US', { dateStyle: 'full' }) : '');
  const [count, setCount] = useState(10);
  const [result, setResult] = useState({});
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setResult({});
    async function load() {
      const response = await daysideApiResponse('/api/v1/journalist/journal', { signal: controller.signal });
      if (!response.ok) throw new Error('Journal unavailable', { cause: response.status });
      const days = entriesFrom(await response.text());
      if (!controller.signal.aborted) setResult({ days });
    }
    load().catch(error => {
      if (!controller.signal.aborted) setResult({ error: [401, 403].includes(error.cause)
        ? 'Sign in with your own account to read your journal.'
        : 'Could not read your journal.' });
    });
    return () => controller.abort();
  }, [revision, retry]);

  if (result.error) return <p role="alert">{result.error} <Button bare className="life-action" onClick={() => setRetry(n => n + 1)}>Retry</Button></p>;
  if (!result.days) return <p role="status">Reading your journal…</p>;
  if (!result.days.length) return <p className="life-muted">No entries yet. Write your first entry above.</p>;

  const needle = search.trim().toLowerCase();
  const days = result.days.filter(day => [day.date, ...day.entries].some(line => line.toLowerCase().includes(needle)));
  return (
    <section className="life-journal-history" aria-label="Previous entries">
      <div className="life-log-tools">
        <h3>Previous entries</h3>
        <input type="search" aria-label="Search journal" placeholder="Find a word or date" value={search}
          onChange={event => { setSearch(event.target.value); setCount(10); }} />
      </div>
      {!days.length && <p role="status">No matching entries. <Button bare className="life-action" onClick={() => setSearch('')}>Clear search</Button></p>}
      {days.slice(0, count).map(({ date, entries }, i) => (
        <article className="life-journal-day" key={i}>
          <h4>{date}</h4>
          <div>{entries.map((line, index) => (
            <p key={index}>{line.replace(/^\*([^*]+)\*:\s/, '$1 · ')}</p>
          ))}</div>
        </article>
      ))}
      {count < days.length && <Button bare className="life-action" onClick={() => setCount(count + 10)}>Earlier entries</Button>}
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
        <textarea ref={area} id="life-journal-text" rows={5} value={text} readOnly={busy}
          onChange={event => edit(event.target.value)} />
        <div className="life-log-tools">
          <Button bare type="submit" className="life-primary" disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Save entry'}</Button>
          {error ? <span role="alert">{error}</span> : <span className="life-muted" role="status">{revision && !text
            ? 'Entry saved. It may take a moment to appear.'
            : account ? 'This is the private journal for ' + account + '.' : 'Only the signed-in account can open this journal.'}</span>}
        </div>
      </form>
      {revision > 0 && !text && <Button bare className="life-action" onClick={showRecent}>Refresh recent entries</Button>}
      <div ref={history} tabIndex={-1}>
        <JournalHistory key={state?.date + ':' + refresh} date={refresh ? null : state?.date} revision={revision} />
      </div>
    </section>
  );
}
