import { Suspense, useCallback, useEffect, useState } from 'react';
import { IconArrowLeft, IconX } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { visitRules } from '../../portable/visit.mjs';

const KEY = 'instruct.visit.lineup', LONGEST = 30;
function saved(activities) {
  const { readItem } = visitRules(activities);
  try { const rows = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(rows) ? rows.filter(readItem) : []; } catch { return []; }
}
/** What the instructor picked to use on a visit, in order, kept in this browser. */
export function useLineup(activities) {
  const [items, setItems] = useState(() => saved(activities));
  const [kind, setKind] = useState(null); // the activity being picked from, which a call that starts leaves open
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage unavailable */ } }, [items]);
  const note = useCallback((id, last) => setItems(now => now.map(row => (row.id === id ? { ...row, last } : row))), []);
  return { items, note, kind, setKind, add: item => setItems(now => (now.some(row => row.id === item.id) ? now : [...now, item].slice(-LONGEST))),
    remove: id => setItems(now => now.filter(row => row.id !== id)) };
}

/** Offers what there is to do together, and keeps what was picked. With `onOpen`, a visit is on and an item opens on the other screen. */
export function Lineup({ activities, lineup, openId = null, onOpen }) {
  const { kind, setKind } = lineup;
  const chosen = kind && activities.get(kind);
  const picked = useCallback(id => lineup.items.some(row => row.id === id), [lineup.items]);
  return <section className="visit-lineup">
    <h3>Lineup</h3>
    {lineup.items.length > 0 && <ul>{lineup.items.map(item => { const { icon: Icon, words } = activities.get(item.kind); return <li key={item.id} className="instruct-line visit-item">
      {item.image ? <img src={item.image} alt="" loading="lazy" /> : <Icon aria-hidden="true" />}
      <span><strong>{item.title}</strong>{item.from && <small>{item.from}</small>}{item.last && <small>Done: {item.last}</small>}</span>
      {onOpen && <Button density="compact" disabled={item.id === openId} onClick={() => onOpen(item)}>{item.id === openId ? 'On screen' : words.start}</Button>}
      <Button density="compact" variant="secondary" aria-label={'Remove ' + item.title} onClick={() => lineup.remove(item.id)}><IconX aria-hidden="true" size={18} /></Button>
    </li>; })}</ul>}
    {chosen ? <div className="visit-picker" role="group" aria-label={chosen.label}>
      <Button density="compact" variant="secondary" onClick={() => setKind(null)}><IconArrowLeft aria-hidden="true" size={18} /> {chosen.label}</Button>
      <Suspense fallback={<p role="status">Opening</p>}><chosen.Picker picked={picked} onPick={item => lineup.add({ ...item, kind })} /></Suspense>
    </div> : <ul className="visit-offers" aria-label="Things to do together">{[...activities].map(([key, { label, about, icon: Icon }]) =>
      <li key={key}><button type="button" onClick={() => setKind(key)}><Icon aria-hidden="true" size={28} /><span><strong>{label}</strong><small>{about}</small></span></button></li>)}</ul>}
  </section>;
}
