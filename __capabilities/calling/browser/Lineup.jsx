import { Suspense, useCallback, useEffect, useState } from 'react';
import { IconArrowLeft, IconX } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { readItem } from '../portable/providers.mjs';
import { StageError } from './stage/StageError.jsx';
import './lineup.scss';

const KEY = 'instruct.visit.lineup', LONGEST = 30;
function lineupItem(providers, row) {
  const item = readItem(providers, row);
  if (!item) return null;
  const metadata = {};
  for (const key of ['from', 'image', 'last']) {
    if (typeof row[key] === 'string') metadata[key] = row[key];
  }
  return { ...item, ...metadata };
}

function saved(providers) {
  let rows;
  try { rows = JSON.parse(localStorage.getItem(KEY)); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  // Migrate stored picks once. The effect below writes back the checked rows.
  return rows.map(row => {
    if (!row) return null;
    const { provider = row.kind, id, title, data = row.plan, from, image, last } = row;
    return lineupItem(providers, { provider, id, title, data, from, image, last });
  }).filter(Boolean).slice(-LONGEST);
}
/** What the caller picked to use on a call, in order, kept in this browser. */
export function useLineup(providers) {
  const [items, setItems] = useState(() => saved(providers));
  const [kind, setKind] = useState(null); // the activity being picked from, which a call that starts leaves open
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage unavailable */ } }, [items]);
  const note = useCallback((id, last) => setItems(now => now.map(row => (row.id === id ? { ...row, last } : row))), []);
  return { items, note, kind, setKind, add: item => setItems(now => (now.some(row => row.id === item.id) ? now : [...now, item].slice(-LONGEST))),
    remove: id => setItems(now => now.filter(row => row.id !== id)) };
}

function ProviderIcon({ icon: Icon, size }) {
  return <StageError fallback={null}>
    <Suspense fallback={null}><Icon aria-hidden="true" size={size} /></Suspense>
  </StageError>;
}

/**
 * Offers what there is to do together, and keeps what was picked. With `onOpen`, a call is on and an item opens on the
 * other screen; it answers whether the change was sent. `answered`: someone there took the call, so a live thing may start.
 */
export function Lineup({ providers, lineup, item = null, place = null, onOpen, answered = false }) {
  const { kind, setKind, note } = lineup;
  const openId = item?.id;
  let did;
  try { did = item && place != null && providers.get(item.provider)?.summary?.(place, item); }
  catch { /* A broken activity cannot prevent the caller opening another one. */ }
  useEffect(() => { if (did) note(openId, did); }, [did, note, openId]);
  const offers = [...providers].filter(([, provider]) => (onOpen && answered) || !provider.inCallOnly);
  const chosen = kind && offers.find(([key]) => key === kind)?.[1];
  const picked = useCallback(id => lineup.items.some(row => row.id === id), [lineup.items]);
  return <section className="visit-lineup">
    <h3>Lineup</h3>
    {lineup.items.length > 0 && <ul>{lineup.items.map(item => { const { icon: Icon, words } = providers.get(item.provider); return <li key={item.id} className="visit-item">
      {item.image ? <img src={item.image} alt="" loading="lazy" /> : <ProviderIcon icon={Icon} />}
      <span><strong>{item.title}</strong>{item.from && <small>{item.from}</small>}{item.last && <small>Done: {item.last}</small>}</span>
      {onOpen && <Button density="compact" disabled={item.id === openId} onClick={() => onOpen(item)}>{item.id === openId ? 'On screen' : words.start}</Button>}
      <Button density="compact" variant="secondary" aria-label={'Remove ' + item.title} onClick={() => lineup.remove(item.id)}><IconX aria-hidden="true" size={18} /></Button>
    </li>; })}</ul>}
    {chosen ? <div className="visit-picker" role="group" aria-label={chosen.label}>
      <Button density="compact" variant="secondary" onClick={() => setKind(null)}><IconArrowLeft aria-hidden="true" size={18} /> {chosen.label}</Button>
      <StageError key={kind} provider={kind}>
        <Suspense fallback={<p role="status">Opening</p>}><chosen.Picker picked={picked} onPick={item => {
          const pick = lineupItem(providers, { ...item, provider: kind });
          if (!pick) return false;
          if (!chosen.inCallOnly) { lineup.add(pick); return true; }
          const opened = onOpen(pick);
          if (opened) setKind(null);
          return opened;
        }} /></Suspense>
      </StageError>
    </div> : <ul className="visit-offers" aria-label="Things to do together">{offers.map(([key, { label, about, icon: Icon }]) =>
      <li key={key}><button type="button" onClick={() => setKind(key)}><ProviderIcon icon={Icon} size={28} /><span><strong>{label}</strong><small>{about}</small></span></button></li>)}</ul>}
  </section>;
}
