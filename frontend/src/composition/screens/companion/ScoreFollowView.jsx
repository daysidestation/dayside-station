import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isNotationId } from '../../../../../__app_modules/learning/piano/browser/score-pages.mjs';
import { bookPages, highlightBoxes, loneZoom, openAt, systemsOf } from './scorePages.js';
import { useScoreBook } from './useScoreBook.js';
import { normalizeImageUrl } from '../../../lib/api.mjs';
import './Companion.scss';

const SCALE = 0.8;

/** The whole piece as a line, the bars on the other screen lit on it. With all of them there, there is no place to show. */
function Place({ from, to, total, whole }) {
  if (whole) return <div className="companion-score__place"><p>All {total} measures</p></div>;
  return (
    <div className="companion-score__place">
      <p>{from === to ? `Measure ${from}` : `Measures ${from}–${to}`} of {total}</p>
      <div className="companion-score__line" aria-hidden="true">
        <span style={{ left: `${(100 * (from - 1)) / total}%`, width: `${(100 * (to - from + 1)) / total}%` }} />
      </div>
    </div>
  );
}

/** One page: a window on the engraving, with the bars that are on the other screen marked behind the ink. */
function Page({ page, book, boxes, height, zoom = 1 }) {
  const tall = page && Math.min(height, page.bottom - page.top);
  return (
    <div className="companion-score__page" data-testid="companion-page">
      {page && (
        <svg width={book.width * zoom} height={tall * zoom} viewBox={`0 ${page.top} ${book.width} ${tall}`} aria-hidden="true">
          {boxes.filter(box => box.system >= page.start && box.system < page.end).map(box => (
            <rect key={box.system} className="companion-score__here" x={box.left} y={box.top} width={box.right - box.left} height={box.bottom - box.top} rx="6" />
          ))}
          <use href={`#${book.svgId}`} />
        </svg>
      )}
    </div>
  );
}

/**
 * The score beside the screen it is being played from: two pages open like a book, the bars on the other screen marked,
 * and a strip with the piece, the step, what comes next and where in the whole piece the bars are. A score that cannot be shown leaves the strip.
 */
export function ScoreFollowView({ progress, picture = null, load }) {
  const paperRef = useRef(null);
  const hostRef = useRef(null);
  const [paper, setPaper] = useState({ width: 0, height: 0 });
  // The paper's inside, by the one page that is always measured. Layout pixels: a scaled screen does not change them.
  useLayoutEffect(() => {
    const el = paperRef.current;
    const css = getComputedStyle(el);
    const inside = (size, ...sides) => Math.max(0, Math.floor(sides.reduce((left, side) => left - (parseFloat(css[side]) || 0), size)));
    setPaper({ width: inside(el.clientWidth, 'paddingLeft', 'paddingRight'), height: inside(el.clientHeight, 'paddingTop', 'paddingBottom') });
  }, []);
  const { contentId, current, label, next } = progress;
  // Measures are counted from 1, the engraving's from 0.
  const [from, to] = [current - 1, (progress.to ?? current) - 1];
  const whole = progress.total > 1 && from <= 0 && to >= progress.total - 1;
  const book = useScoreBook({ contentId, hostRef, width: paper.width, scale: SCALE, ...(load && { load }) });
  const ready = book.status === 'ready';
  const pages = useMemo(() => (ready ? bookPages(book.cuts, paper.height) : []), [ready, book.cuts, paper.height]);
  const boxes = useMemo(() => (ready && !whole ? highlightBoxes({ rects: book.rects, systems: book.systems, cuts: book.cuts, from, to }) : []), [ready, whole, book.rects, book.systems, book.cuts, from, to]);
  // The page it was open at, kept between places.
  const open = useRef({ svgId: null, at: 0 });
  if (open.current.svgId !== book.svgId) open.current = { svgId: book.svgId, at: 0 };
  if (ready) open.current.at = openAt(pages, open.current.at, whole ? null : systemsOf(book.systems, from, to));
  const { at } = open.current;
  const alone = pages.length === 1;
  const zoom = alone ? loneZoom({ width: book.width, height: pages[0].bottom - pages[0].top }, { width: paper.width * 2, height: paper.height }) : 1;

  return (
    <section className={`companion-score${book.status === 'failed' ? ' companion-score--strip-only' : ''}`} data-status={book.status}>
      <header className="companion-score__strip">
        {picture && <img className="companion-score__cover" src={normalizeImageUrl(picture)} alt="" />}
        <div className="companion-score__words">
          <h1>{book.title}</h1>
          {(label || next) && <p>
            {label && <span className="companion-score__step">{label}</span>}
            {next && <span className="companion-score__next">Next: {next}</span>}
          </p>}
        </div>
        {progress.total > 0 && <Place from={current} to={progress.to ?? current} total={progress.total} whole={whole} />}
      </header>
      <div className={`companion-score__book${alone ? ' companion-score__book--alone' : ''}`}>
        <div className="companion-score__measure companion-score__page" ref={paperRef} aria-hidden="true" />
        {ready && <Page page={pages[at]} book={book} boxes={boxes} height={paper.height} zoom={zoom} />}
        {ready && !alone && <Page page={pages[at + 1]} book={book} boxes={boxes} height={paper.height} />}
      </div>
      <div className="companion-score__engraving" aria-hidden="true"><div className="musicxml-renderer"><div ref={hostRef} /></div></div>
    </section>
  );
}

export const scoreFollow = Object.freeze({ Component: ScoreFollowView, accepts: progress => progress.noun === 'measure' && isNotationId(progress.contentId) });
