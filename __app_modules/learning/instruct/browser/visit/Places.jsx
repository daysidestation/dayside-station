import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { IconPhone } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { SchoolRead, Waiting } from '../SchoolRead.jsx';
import { PlacesShape } from '../shapes.jsx';
import { Lineup, useLineup } from './Lineup.jsx';
import { PlaceNow } from './PlaceNow.jsx';
import './visit.scss';

const Visit = lazy(() => import('./Visit.jsx').then(module => ({ default: module.Visit })));

/** How often it looks again who is where, and which place is in a call. What is on each screen comes by itself. */
const LOOK_MS = 5_000;

/** The places in the house an instructor can drop in on. A piano has its own lesson; every other place has a screen. */
export function Places({ calls, activities, onVisiting }) {
  const [version, setVersion] = useState(0);
  const [places, setPlaces] = useState(null);
  const [visiting, setVisiting] = useState(null);
  const [message, setMessage] = useState('');
  const lineup = useLineup(activities);
  const load = useCallback(signal => calls.places(signal), [calls]);
  useEffect(() => {
    if (!version) return undefined;
    const controller = new AbortController();
    load(controller.signal).then(data => data && setPlaces(data.places)).catch(() => {});
    return () => controller.abort();
  }, [load, version]);
  const away = Boolean(visiting);
  useEffect(() => {
    if (away) return undefined;
    const timer = setInterval(() => { if (!document.hidden) setVersion(value => value + 1); }, LOOK_MS);
    return () => clearInterval(timer);
  }, [away]);
  useEffect(() => { onVisiting?.(away); return () => onVisiting?.(false); }, [away, onVisiting]);
  const done = said => { setVisiting(null); setMessage(said); setVersion(value => value + 1); };
  const { Tutor } = calls;
  return <SchoolRead load={load} label="Places" placeholder={PlacesShape}>{(data, deny) => {
    if (visiting) {
      const end = { place: visiting, calls, onDone: done, onDenied: deny };
      return <Suspense fallback={<Waiting label={visiting.name} placeholder={PlacesShape} />}>
        {visiting.kind === 'piano' ? <Tutor {...end} /> : <Visit {...end} activities={activities} lineup={lineup} />}</Suspense>;
    }
    const rows = places ?? data.places;
    return <>
      <section>
        <h3>Drop in</h3>
        {rows.length ? <ul>{rows.map(row => <li key={row.id} className="instruct-line">
          <PlaceNow place={row} />
          <Button density="compact" disabled={row.busy} aria-label={(row.busy ? 'In a call: ' : 'Call ') + row.name} onClick={() => { setMessage(''); setVisiting(row); }}>
            <IconPhone aria-hidden="true" size={18} /> {row.busy ? 'In a call' : 'Call'}</Button>
        </li>)}</ul> : <p>No place in the house takes a call.</p>}
        {message && <p role="status">{message}</p>}
      </section>
      {rows.some(row => row.kind !== 'piano') && <Lineup activities={activities} lineup={lineup} />}
    </>;
  }}</SchoolRead>;
}
