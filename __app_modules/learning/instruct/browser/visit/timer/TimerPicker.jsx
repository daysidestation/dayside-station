import { useState } from 'react';
import { IconPlus } from '@tabler/icons-react';
import { Button } from '@/lib/ui';

const READY = [1, 2, 5, 10, 15];
const minutes = value => `${value} ${value === 1 ? 'minute' : 'minutes'}`;

export function TimerPicker({ picked, onPick }) {
  const [own, setOwn] = useState('');
  const item = value => ({ id: 'timer:' + value, title: minutes(value), plan: { seconds: Math.round(value * 60) } });
  const wanted = Number(own), fits = wanted > 0 && wanted <= 180 && Math.round(wanted * 60) >= 1;
  return <form onSubmit={event => { event.preventDefault(); if (fits) { onPick(item(wanted)); setOwn(''); } }}>
    <div role="group" aria-label="Minutes">{READY.map(value =>
      <Button key={value} density="compact" variant="secondary" disabled={picked('timer:' + value)} onClick={() => onPick(item(value))}>{minutes(value)}</Button>)}</div>
    <input className="ds-input" type="number" min="0.5" max="180" step="0.5" aria-label="Another number of minutes" placeholder="Minutes" value={own} onChange={event => setOwn(event.target.value)} />
    <Button type="submit" density="compact" variant="secondary" disabled={!fits}><IconPlus aria-hidden="true" size={18} /> Add timer</Button>
  </form>;
}
