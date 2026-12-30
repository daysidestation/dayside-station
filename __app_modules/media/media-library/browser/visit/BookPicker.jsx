import { useEffect, useState } from 'react';
import { IconArrowLeft, IconPlus } from '@tabler/icons-react';
import { Button } from '@/lib/ui';

const book = row => ({ id: row.id, title: row.title, image: row.thumbnail ?? null, from: row.metadata?.parentTitle ?? null,
  series: row.itemType === 'container' });
async function shelf(path, signal) {
  const response = await fetch('/api/v1/' + path, { signal, credentials: 'same-origin' });
  if (!response.ok) throw new Error('Library unavailable');
  return (await response.json()).items ?? [];
}
/** Sheet music is on the same shelf and has its own place at the piano. */
const search = async (text, signal) => (await shelf('content/query/search?' + new URLSearchParams({ source: 'komga', take: 40, text }), signal))
  .filter(row => !row.metadata?.labels?.includes('sheet music')).map(book).sort((a, b) => b.series - a.series);
const inside = async (id, signal) => (await shelf('list/' + id.replace(':', '/'), signal)).map(book);

/** Finds a book in the Library, by itself or inside its series. */
export function BookPicker({ picked, onPick }) {
  const [text, setText] = useState('');
  const [series, setSeries] = useState(null);
  const [found, setFound] = useState(null); // null: nothing asked; 'failed'; or rows
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const query = text.trim();
    if (!series && query.length < 2) { setFound(null); setBusy(false); return undefined; }
    const controller = new AbortController(), { signal } = controller;
    setBusy(true);
    const timer = setTimeout(() => {
      (series ? inside(series.id, signal) : search(query, signal))
        .then(rows => { if (!signal.aborted) { setFound(rows); setBusy(false); } })
        .catch(() => { if (!signal.aborted) { setFound('failed'); setBusy(false); } });
    }, series ? 0 : 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [series, text]);
  return <>
    {series ? <Button density="compact" variant="secondary" onClick={() => { setSeries(null); setFound(null); }}><IconArrowLeft aria-hidden="true" size={18} /> {series.title}</Button>
      : <input className="ds-input" type="search" aria-label="Find a book" placeholder="Find a comic or picture book" value={text} onChange={event => setText(event.target.value)} />}
    {busy && <p role="status">Looking</p>}
    {!busy && found === 'failed' && <p role="alert">The library did not answer. Try again.</p>}
    {!busy && Array.isArray(found) && (found.length ? <ul>{found.map(({ series: whole, ...item }) => <li key={item.id} className="instruct-line visit-item">
      <img src={item.image} alt="" loading="lazy" /><span><strong>{item.title}</strong>{item.from && <small>{item.from}</small>}</span>
      {whole ? <Button density="compact" variant="secondary" onClick={() => { setFound(null); setSeries(item); }}>Look inside</Button>
        : <Button density="compact" variant="secondary" disabled={picked(item.id)} aria-label={'Add ' + item.title} onClick={() => onPick(item)}>
          <IconPlus aria-hidden="true" size={18} /> {picked(item.id) ? 'Added' : 'Add'}</Button>}
    </li>)}</ul> : <p>No book by that name.</p>)}
  </>;
}
