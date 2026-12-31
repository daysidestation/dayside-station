import { useEffect, useState } from 'react';
import { IconArrowLeft, IconPlus } from '@tabler/icons-react';
import { Button } from '@/lib/ui';

async function shelf(path, signal) {
  const response = await fetch('/api/v1/' + path, { signal, credentials: 'same-origin' });
  if (!response.ok) throw new Error('Library unavailable');
  return (await response.json()).items ?? [];
}
const entry = row => ({ id: row.id, title: row.title, image: row.thumbnail ?? null,
  from: row.metadata?.grandparentTitle ?? row.metadata?.parentTitle ?? null, whole: row.itemType === 'container' });

/**
 * Finds one thing in the Library, by itself or inside what holds it.
 *
 * @param {string} source whose shelf
 * @param {(row: object) => boolean} fits which rows of a search belong here
 * @param {{ find: string, hint: string, none: string }} words
 */
export function LibraryPicker({ source, fits, words, picked, onPick }) {
  const [text, setText] = useState('');
  const [inside, setInside] = useState([]); // a show, then its season
  const [found, setFound] = useState(null); // null: nothing asked; 'failed'; or rows
  const [busy, setBusy] = useState(false);
  const holder = inside.at(-1);
  useEffect(() => {
    const query = text.trim();
    if (!holder && query.length < 2) { setFound(null); setBusy(false); return undefined; }
    const controller = new AbortController(), { signal } = controller;
    setBusy(true);
    const timer = setTimeout(() => {
      (holder ? shelf('list/' + holder.id.replace(':', '/'), signal).then(rows => rows.map(entry))
        : shelf('content/query/search?' + new URLSearchParams({ source, take: 40, text: query }), signal)
          .then(rows => rows.filter(fits).map(entry).sort((a, b) => b.whole - a.whole)))
        .then(rows => { if (!signal.aborted) { setFound(rows); setBusy(false); } })
        .catch(() => { if (!signal.aborted) { setFound('failed'); setBusy(false); } });
    }, holder ? 0 : 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [fits, holder, source, text]);
  const go = next => { setFound(null); setInside(next); };
  return <>
    {holder ? <Button density="compact" variant="secondary" onClick={() => go(inside.slice(0, -1))}><IconArrowLeft aria-hidden="true" size={18} /> {holder.title}</Button>
      : <input className="ds-input" type="search" aria-label={words.find} placeholder={words.hint} value={text} onChange={event => setText(event.target.value)} />}
    {busy && <p role="status">Looking</p>}
    {!busy && found === 'failed' && <p role="alert">The library did not answer. Try again.</p>}
    {!busy && Array.isArray(found) && (found.length ? <ul>{found.map(({ whole, ...item }) => <li key={item.id} className="instruct-line visit-item">
      <img src={item.image} alt="" loading="lazy" /><span><strong>{item.title}</strong>{item.from && <small>{item.from}</small>}</span>
      {whole ? <Button density="compact" variant="secondary" onClick={() => go([...inside, item])}>Look inside</Button>
        : <Button density="compact" variant="secondary" disabled={picked(item.id)} aria-label={'Add ' + item.title} onClick={() => onPick(item)}>
          <IconPlus aria-hidden="true" size={18} /> {picked(item.id) ? 'Added' : 'Add'}</Button>}
    </li>)}</ul> : <p>{words.none}</p>)}
  </>;
}
