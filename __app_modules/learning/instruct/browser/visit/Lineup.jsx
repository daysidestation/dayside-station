import { useCallback, useEffect, useState } from 'react';
import { IconArrowLeft, IconBarbell, IconPlus, IconX } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { parsePlan, readPlan } from '../../portable/workout.mjs';
import { wording } from './Material.jsx';

const KEY = 'instruct.lineup', LONGEST = 30;
const saved = () => {
  try { const rows = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(rows) ? rows.filter(row => row?.id && row.title && Object.hasOwn(wording, String(row.kind)) && (row.kind !== 'workout' || readPlan(row.plan))) : []; } catch { return []; }
};
/** What the instructor picked to use on a visit, in order, kept in this browser. */
export function useLineup() {
  const [items, setItems] = useState(saved);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage unavailable */ } }, [items]);
  const note = useCallback((id, last) => setItems(now => now.map(row => (row.id === id ? { ...row, last } : row))), []);
  return { items, note, add: item => setItems(now => (now.some(row => row.id === item.id) ? now : [...now, item].slice(-LONGEST))),
    remove: id => setItems(now => now.filter(row => row.id !== id)) };
}

/** Finds books, takes set lists and keeps the ones picked. With `onOpen`, a visit is on and one can be opened on the other screen. */
export function Lineup({ books, lineup, openId = null, onOpen }) {
  return <section className="visit-lineup">
    <h3>Lineup</h3>
    {lineup.items.length ? <ul>{lineup.items.map(item => <Row key={item.id} item={item}>
      {onOpen && <Button density="compact" disabled={item.id === openId} onClick={() => onOpen(item)}>{item.id === openId ? 'Open' : wording[item.kind].start}</Button>}
      <Button density="compact" variant="secondary" aria-label={'Remove ' + item.title} onClick={() => lineup.remove(item.id)}><IconX aria-hidden="true" size={18} /></Button>
    </Row>)}</ul> : <p>Find a book to read together, or write a set list to coach.</p>}
    <Finder books={books} picked={lineup.items} onPick={lineup.add} />
    <SetList onAdd={lineup.add} />
  </section>;
}

function Row({ item, children }) {
  return <li className="instruct-line visit-item">
    {item.kind === 'workout' ? <IconBarbell aria-hidden="true" /> : <img src={item.image} alt="" loading="lazy" />}
    <span><strong>{item.title}</strong>{item.from && <small>{item.from}</small>}{item.last && <small>Done: {item.last}</small>}</span>
    {children}
  </li>;
}

function SetList({ onAdd }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(false);
  const add = event => {
    event.preventDefault();
    const plan = parsePlan(text);
    setProblem(!plan);
    if (!plan) return;
    onAdd({ id: 'sets:' + crypto.randomUUID(), kind: 'workout', title: plan.map(row => row.name).join(', ').slice(0, 120),
      from: plan.map(row => `${row.sets}×${row.reps}`).join(', '), plan });
    setText('');
  };
  return <details className="visit-setlist"><summary>Write a set list</summary>
    <form onSubmit={add}>
      <textarea className="ds-input" aria-label="Set list, one exercise on each line" placeholder={'Squat 3x10\nRow 3x12'} value={text} onChange={event => setText(event.target.value)} />
      {problem && <p role="alert">Write one exercise on each line, such as Squat 3x10.</p>}
      <Button type="submit" density="compact" variant="secondary"><IconPlus aria-hidden="true" size={18} /> Add set list</Button>
    </form></details>;
}

function Finder({ books, picked, onPick }) {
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
      (series ? books.inside(series.id, signal) : books.search(query, signal))
        .then(rows => { if (!signal.aborted) { setFound(rows); setBusy(false); } })
        .catch(() => { if (!signal.aborted) { setFound('failed'); setBusy(false); } });
    }, series ? 0 : 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [books, series, text]);
  return <div className="visit-finder">
    {series ? <Button density="compact" variant="secondary" onClick={() => { setSeries(null); setFound(null); }}><IconArrowLeft aria-hidden="true" size={18} /> {series.title}</Button>
      : <input className="ds-input" type="search" aria-label="Find a book" placeholder="Find a comic or picture book" value={text} onChange={event => setText(event.target.value)} />}
    {busy && <p role="status">Looking</p>}
    {!busy && found === 'failed' && <p role="alert">The library did not answer. Try again.</p>}
    {!busy && Array.isArray(found) && (found.length ? <ul>{found.map(item => <Row key={item.id} item={item}>
      {item.kind === 'series' ? <Button density="compact" variant="secondary" onClick={() => { setFound(null); setSeries(item); }}>Look inside</Button>
        : <Button density="compact" variant="secondary" disabled={picked.some(row => row.id === item.id)} aria-label={'Add ' + item.title} onClick={() => onPick(item)}>
          <IconPlus aria-hidden="true" size={18} /> {picked.some(row => row.id === item.id) ? 'Added' : 'Add'}</Button>}
    </Row>)}</ul> : <p>No book by that name.</p>)}
  </div>;
}
