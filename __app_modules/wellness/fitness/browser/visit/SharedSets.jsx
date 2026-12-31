import { useEffect, useRef, useState } from 'react';
import { IconArrowBackUp, IconCheck, IconMinus, IconPlus } from '@tabler/icons-react';
import { choose, countRep, finished, finishSet, reopenSet } from '../../shared/setList.mjs';
import './sharedSets.scss';

/** One end's view of the set list. Whoever leads counts; the other end shows the same count, large enough to read from a bench. */
export function SharedSets({ item, place, leading, onMove }) {
  const { data: plan } = item, now = plan[place.item], over = finished(place, plan);
  const latest = useRef({}); latest.current = { place, plan, onMove };
  useEffect(() => {
    if (!leading) return undefined;
    const onKey = event => {
      if (event.target.closest?.('button, input, textarea, select, a') || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      const { place: mine, plan: list, onMove: go } = latest.current;
      const next = event.key === ' ' || event.key === '+' ? countRep(mine) : event.key === '-' ? countRep(mine, -1) : event.key === 'Enter' ? finishSet(mine, list) : null;
      if (next) { event.preventDefault(); go(next); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leading]);
  const set = place.done[place.item].length + 1;
  return <div className="visit-sets" data-leading={leading || undefined}>
    <div className="visit-sets__now" aria-live="polite">
      <h2>{over ? 'All sets done' : now.name}</h2>
      <p>{place.resting ? <>Rest <Clock key={place.done.flat().length} /></> : over ? '' : `Set ${set} of ${Math.max(set, now.sets)}`}</p>
      <strong key={place.count} aria-label={`${place.count} of ${now.reps} repetitions`}>{place.count}<small>/{now.reps}</small></strong>
      <progress max={now.reps} value={Math.min(place.count, now.reps)} aria-hidden="true" />
    </div>
    {leading && <div className="visit-sets__count">
      <button type="button" aria-label="One less" disabled={!place.count} onClick={() => onMove(countRep(place, -1))}><IconMinus aria-hidden="true" /></button>
      <button type="button" className="visit-sets__rep" aria-label="Count one" onClick={() => onMove(countRep(place))}><IconPlus aria-hidden="true" /></button>
      <button type="button" disabled={!place.count} onClick={() => onMove(finishSet(place, plan))}><IconCheck aria-hidden="true" />Set done</button>
      <button type="button" aria-label="Open the last set again" disabled={!place.done[place.item].length || place.count > 0} onClick={() => onMove(reopenSet(place))}><IconArrowBackUp aria-hidden="true" /></button>
    </div>}
    <ol>{plan.map((row, index) => <li key={index} aria-current={index === place.item || undefined}>
      <Pick leading={leading} onClick={() => onMove(choose(place, index))}>{row.name}</Pick>
      <span>{Array.from({ length: Math.max(row.sets, place.done[index].length) }, (_, i) =>
        <i key={i} data-done={i < place.done[index].length || undefined}>{place.done[index][i] ?? row.reps}</i>)}</span>
    </li>)}</ol>
  </div>;
}

const Pick = ({ leading, onClick, children }) => (leading ? <button type="button" onClick={onClick}>{children}</button> : <b>{children}</b>);

/** Time since the last set. Each end counts from when it heard the set end. */
function Clock() {
  const [from] = useState(() => Date.now()), [now, setNow] = useState(from);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(timer); }, []);
  const seconds = Math.floor((now - from) / 1000);
  return <time>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>;
}
