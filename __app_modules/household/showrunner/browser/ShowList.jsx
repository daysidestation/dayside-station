import { useState } from 'react';
import { IconAlertTriangle, IconChevronRight } from '@tabler/icons-react';
import { Button, Sheet } from '@/lib/ui';
import { Reason, Spinner } from './ActionButton.jsx';
import { dateWords } from './words.js';

/** Asks before something that throws away where the show is. */
export function ConfirmSheet({ open, title, message, confirm, onConfirm, onClose }) {
  return <Sheet open={open} onClose={onClose} title={title}>
    <div className="sr-sheet">
      <p>{message}</p>
      <Button bare className="sr-button sr-button--primary" onClick={() => { onClose(); onConfirm(); }}>{confirm}</Button>
      <Button bare className="sr-button" onClick={onClose}>Cancel</Button>
    </div>
  </Sheet>;
}

const problemText = problem => (typeof problem === 'string' ? problem : problem?.message);

function Problems({ problems }) {
  const items = Array.isArray(problems) ? problems : [];
  const count = Array.isArray(problems) ? problems.length : Number(problems) || 0;
  if (!count) return null;
  return <details className="sr-problems">
    <summary><IconAlertTriangle size={20} aria-hidden="true" />{count === 1 ? '1 thing to fix' : `${count} things to fix`}</summary>
    <ul>{items.map((problem, index) => <li key={index}>{problemText(problem)}</li>)}</ul>
  </details>;
}

export function ShowList({ show }) {
  const { live, list, offline, opening, openError } = show;
  const [asking, setAsking] = useState(null);
  const current = live?.show ?? null;
  const press = item => {
    if (item.id === current?.id) show.choose(false);
    else if (current) setAsking(item);
    else show.openShow(item.id);
  };
  return <main className="sr-list">
    <header className="sr-list__head">
      <h1>Shows</h1>
    </header>
    {offline && <Reason>Can&apos;t reach home. Trying again.</Reason>}
    {list && !list.shows.length && <p className="sr-empty">No shows yet. Shows are files in the household data folder.</p>}
    <ul>
      {(list?.shows ?? []).map(item => <li key={item.id} className="sr-show">
        <Button bare className="sr-show__open" disabled={offline || Boolean(opening)} aria-busy={opening === item.id} onClick={() => press(item)}>
          <span className="sr-show__words">
            <span className="sr-show__title">{item.title}</span>
            <span className="sr-show__line">{item.id === current?.id
              ? <><span className="sr-dot" aria-hidden="true" />Running now</>
              : [dateWords(item.date), `${item.sceneCount} ${item.sceneCount === 1 ? 'scene' : 'scenes'}`].filter(Boolean).join(', ')}</span>
          </span>
          {opening === item.id ? <Spinner size={24} /> : <IconChevronRight size={24} aria-hidden="true" />}
        </Button>
        <Problems problems={item.problems} />
        {openError?.showId === item.id && !offline && <Reason>{openError.message}</Reason>}
      </li>)}
    </ul>
    <ConfirmSheet open={Boolean(asking)} title={`Open ${asking?.title}?`} confirm={`Open ${asking?.title}`}
      message={`${current?.title} closes, and its place and check marks are forgotten.`}
      onClose={() => setAsking(null)} onConfirm={() => show.openShow(asking.id)} />
  </main>;
}
