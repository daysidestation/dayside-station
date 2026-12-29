import { useState } from 'react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { ProportionBar } from '@/lib/ui';

export function Identity({ id, name }) {
  return <span className="instruct-identity">
    <span aria-hidden="true"><ProfileAvatar id={id} name={name} /></span>
    <span>{name}</span>
  </span>;
}

// Every course row has a cover. Without art, or when it fails to load, this is
// the empty poster slot School's teacher console draws for a lesson: the same
// mark on the same surface, in the same box as a real cover.
export function Cover({ src }) {
  const [failed, setFailed] = useState(null);
  return src && src !== failed ? <img className="instruct-cover" loading="lazy" alt="" src={src}
    onError={() => setFailed(src)} />
    : <span className="instruct-cover instruct-cover--empty" aria-hidden="true">✦</span>;
}

export function Progress({ completed, total, unit, fallback = null }) {
  if (!Number.isInteger(completed) || !Number.isInteger(total) || completed < 0 || total < 1 || completed > total) return fallback;
  const label = completed + ' of ' + total + ' ' + unit + (total === 1 ? '' : 's') + ' complete';
  return <span className="instruct-progress">
    <ProportionBar label={label} parts={[
      { value: completed, label: 'Complete', tone: 'success' },
      { value: total - completed, label: 'Remaining', tone: 'neutral' },
    ]} />
    <span aria-hidden="true">{completed} of {total} {unit}{total === 1 ? '' : 's'}</span>
  </span>;
}

export function Status({ state, children }) {
  return <span className="instruct-status" data-state={state}>{children}</span>;
}
