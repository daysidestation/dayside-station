import { useEffect, useRef } from 'react';
import { readerKey } from '../paged/readerKey.js';

/** The chapters of a book. It takes the keys while it is open: arrows move, Enter opens, Escape goes back to the text. */
export default function BookContents({ title, contents, current, onOpen, onClose }) {
  const list = useRef(null);
  const latest = useRef({});
  latest.current = { onClose };
  useEffect(() => {
    const buttons = () => [...(list.current?.querySelectorAll('button') ?? [])];
    const start = buttons()[Math.max(0, current)];
    start?.focus({ preventScroll: true });
    start?.scrollIntoView?.({ block: 'center' });
    const onKey = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const key = readerKey(event);
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[key];
      if (step) {
        const entries = buttons();
        entries[Math.min(entries.length - 1, Math.max(0, entries.indexOf(document.activeElement) + step))]?.focus();
      } else if (['Escape', 'g', 't'].includes(key)) latest.current.onClose();
      else if (key === 'Enter' && document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="page-browser flow-contents" role="dialog" aria-label="Contents">
    <div className="page-browser__bar">
      <strong>{title}</strong>
      <button type="button" onClick={onClose}>Back to the book</button>
    </div>
    <nav ref={list} className="page-browser__contents" aria-label="Contents">
      <ol>{contents.map((entry, i) => <li key={`${i}-${entry.title}`}>
        <button type="button" aria-current={i === current ? 'true' : undefined} onClick={() => onOpen(entry)}>
          <span>{entry.title}</span><span>{entry.page}</span>
        </button>
      </li>)}</ol>
    </nav>
  </div>;
}
