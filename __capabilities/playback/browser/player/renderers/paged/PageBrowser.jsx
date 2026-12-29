import { useEffect, useMemo, useRef, useState } from 'react';
import { PageThumbnail } from './PageImage.jsx';
import { readerKey } from './readerKey.js';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The pages of a document in its articles: `{ title, pages }`, with what comes before the first one untitled. */
export function sectionsOf(pages, contents = []) {
  const starts = contents.filter((entry, i) => i === 0 || entry.page !== contents[i - 1].page);
  if (starts.length === 0) return [{ title: null, pages }];
  const sections = starts.map(({ title, page }, i) => ({
    title, pages: pages.slice(page - 1, i + 1 < starts.length ? starts[i + 1].page - 1 : undefined),
  }));
  return starts[0].page > 1 ? [{ title: null, pages: pages.slice(0, starts[0].page - 1) }, ...sections] : sections;
}

/** The tile a row above or below, nearest across: rows differ in length where an article ends. */
function vertical(tiles, from, sign) {
  const here = tiles[from].getBoundingClientRect();
  const middle = here.left + here.width / 2;
  let best = from;
  let row = null;
  let gap = Infinity;
  for (let i = from + sign; i >= 0 && i < tiles.length; i += sign) {
    const at = tiles[i].getBoundingClientRect();
    if (Math.abs(at.top - here.top) < 2) continue;
    if (row != null && Math.abs(at.top - row) > 2) break;
    row = at.top;
    const away = Math.abs(at.left + at.width / 2 - middle);
    if (away < gap) { gap = away; best = i; }
  }
  return best;
}

/**
 * Every page of a document as a grid, under the articles it is divided into, with the list of articles beside it.
 * It takes the keys while it is open: arrows move, Enter opens, Escape goes back to the page.
 */
export default function PageBrowser({ manifest, page, onOpen, onClose }) {
  const [chosen, setChosen] = useState(page);
  const root = useRef(null);
  const grid = useRef(null);
  const sections = useMemo(() => sectionsOf(manifest.pages, manifest.contents), [manifest]);
  const contents = manifest.contents ?? [];
  const current = contents.reduce((found, entry, i) => (entry.page <= chosen ? i : found), -1);

  const tiles = () => [...(grid.current?.querySelectorAll('[data-page]') ?? [])];
  const latest = useRef({});
  latest.current = { chosen, onOpen, onClose, contents, current, pageCount: manifest.totalPages, rtl: manifest.readingDirection === 'rtl' };

  // The page being read is in the middle when the grid opens; after that the grid moves as little as it can.
  const opened = useRef(false);
  useEffect(() => {
    const tile = grid.current?.querySelector(`[data-page="${chosen}"]`);
    tile?.focus({ preventScroll: true });
    tile?.scrollIntoView?.({ block: opened.current ? 'nearest' : 'center' });
    opened.current = true;
  }, [chosen]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const now = latest.current;
      const key = readerKey(event);
      const across = (step) => clamp(now.chosen + (now.rtl ? -step : step), 1, now.pageCount);
      const down = (sign) => { const all = tiles(); return all.length ? vertical(all, now.chosen - 1, sign) + 1 : now.chosen; };
      const article = (step) => now.contents[clamp(now.current + step, 0, now.contents.length - 1)]?.page ?? now.chosen;
      const move = {
        ArrowRight: () => across(1), ArrowLeft: () => across(-1), ArrowDown: () => down(1), ArrowUp: () => down(-1),
        Home: () => 1, End: () => now.pageCount, ']': () => article(1), '[': () => article(-1),
      }[key];
      const inList = event.target instanceof Element && event.target.closest('.page-browser__contents, .page-browser__bar');
      if (move) setChosen(move());
      else if (key === 'Escape' || key === 'g' || key === 't') now.onClose();
      else if ((key === 'Enter' || key === ' ') && !inList) now.onOpen(now.chosen);
      else return;
      event.preventDefault();
      // Neither the page below nor the screen may take the same key.
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return <div ref={root} className="page-browser" role="dialog" aria-label="Pages and contents">
    <div className="page-browser__bar">
      <strong>{[manifest.series, manifest.title].filter(Boolean).join(' · ')}</strong>
      <button type="button" onClick={onClose}>Back to page {page}</button>
    </div>
    <div className="page-browser__body">
      {contents.length > 0 && <nav className="page-browser__contents" aria-label="Contents">
        <ol>
          {contents.map((entry, i) => <li key={`${entry.page}-${entry.title}`}>
            <button type="button" aria-current={i === current ? 'true' : undefined} onClick={() => onOpen(entry.page)}>
              <span>{entry.title}</span><span>{entry.page}</span>
            </button>
          </li>)}
        </ol>
      </nav>}
      <div ref={grid} className="page-browser__grid" dir={manifest.readingDirection === 'rtl' ? 'rtl' : undefined}>
        {sections.map((section) => <section key={section.pages[0]?.index ?? section.title}>
          {section.title && <h2>{section.title}</h2>}
          <div className="page-browser__tiles">
            {section.pages.map((entry) => <button key={entry.index} type="button" data-page={entry.index}
              tabIndex={entry.index === chosen ? 0 : -1} aria-label={entry.label} aria-current={entry.index === page ? 'page' : undefined}
              onClick={() => onOpen(entry.index)}>
              {entry.thumbnail ? <img src={entry.thumbnail} alt="" loading="lazy" decoding="async" draggable={false}
                onError={({ currentTarget }) => { currentTarget.style.visibility = 'hidden'; }} /> : entry.draw ? <PageThumbnail page={entry} /> : <i aria-hidden="true" />}
              <span>{entry.index}</span>
            </button>)}
          </div>
        </section>)}
      </div>
    </div>
  </div>;
}
