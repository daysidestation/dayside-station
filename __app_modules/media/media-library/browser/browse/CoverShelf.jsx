// browse/CoverShelf.jsx
// Shelves of covers facing out, for On display. The measures are shelfFit.js; the
// loading shape is drawn with the same parts, so it has the same size. A cover is
// always whole: one that is not exactly its frame stands on the shelf's edge.
// Pictures are read when their row comes near the part of the page in sight.
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PrintedCover } from './PrintedCover.jsx';
import { ShelfPlayback } from './useOpenTitle.js';
import { verbsOf } from '../shared/itemVerbs.js';
import { IconChevronRight, IconPlayerPlayFilled } from '@tabler/icons-react';
import Skeleton, { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { sizedPlexImage } from '@/lib/plexImage.js';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { PlainButton } from '../shared/PlainButton.jsx';
import { artUrlOf } from './artShape.js';
import { RATIO, fitRows, fitShelf, framesOf, layShelves, sizesFor } from './shelfFit.js';
import './Displays.scss';

const NEAR_PX = 200;
// Until the page is measured, which is before it is painted.
const ANY_WIDTH = 328;
const CODE = Object.freeze({ t: 'tall', s: 'square', l: 'landscape' });

/** The frames of some titles as letters (`tts`, `2tts` in two rows), to remember the size of a page by. */
export const frameCodes = (titles, rows = 1) => `${rows === 2 ? '2' : ''}${framesOf(titles).map((frame) => frame[0]).join('')}`;
const framesFrom = (codes) => [...codes.replace(/^2/, '')].map((code) => CODE[code] ?? 'tall');
const rowsFrom = (codes) => (codes.startsWith('2') ? 2 : 1);
const rowsOf = ({ rows }) => rows ?? 1;

/** The address of a cover in about the size it is drawn. */
export const coverUrl = (title, frame, height) => normalizeImageUrl(sizedPlexImage(artUrlOf(title), RATIO[frame] * height, height));

// A film's parent is the library it is in, which says nothing beside the film.
const ALONE = new Set(['movie', 'film', 'show']);
export const underTitle = ({ type, parentTitle, title }) => (parentTitle && parentTitle !== title && !ALONE.has(type) ? parentTitle : null);

/** An element's inner width, known before the first paint and kept up to date. */
export function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setWidth(ref.current?.clientWidth ?? 0);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width || ANY_WIDTH];
}

/** Whether an element has been near the part of the page in sight. Once is enough. */
function useNear() {
  const ref = useRef(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return undefined;
    if (typeof IntersectionObserver !== 'function') { setNear(true); return undefined; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true);
    }, { root: ref.current.closest('.media-canvas'), rootMargin: `${NEAR_PX}px 0px` });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [near]);
  return [ref, near];
}

// Keep authored titles intact. Unlabelled file entries sometimes expose a
// numbered slug and its directory instead of a caption.
function caption(value) {
  if (!value || !/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(value)) return value;
  return value.replace(/^\d+[-_]/, '').split(/[-_]/).map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
}

const playable = new Set(['movie', 'film', 'episode', 'video', 'audio', 'clip', 'track', 'song', 'hymn', 'chapter', 'podcast', 'radio']);

function Cover({ title, frame, height, near, onOpen }) {
  const url = coverUrl(title, frame, height);
  const [seen, setSeen] = useState({ url: null, state: null });
  const state = !url ? 'none' : seen.url === url ? seen.state : null;
  const play = useContext(ShelfPlayback);
  const local = title.id.startsWith('files:');
  const name = (local ? caption(title.title) : title.title) || 'Untitled';
  const parent = underTitle(title);
  const under = local ? caption(parent) : parent;
  const direct = play && (playable.has(title.type) || title.id.startsWith('singalong:')) && title.kind !== 'collection';
  const action = direct ? verbsOf(title).to : null;
  return (
    <li className="cover" style={{ width: RATIO[frame] * height }}>
      <PlainButton className="cover__open" aria-label={under ? `${name}, ${under}` : name} title={under ? `${name}, ${under}` : name} onClick={onOpen}>
        <span className="cover__frame" data-frame={frame} data-picture={state ?? 'waiting'} style={{ height }}>
          {near && url && state !== 'none' && (
            <img key={url} src={url} alt="" decoding="async" draggable={false}
              onLoad={() => setSeen({ url, state: 'loaded' })} onError={() => setSeen({ url, state: 'none' })} />
          )}
          {state === 'none' && <PrintedCover title={title} name={name} />}
        </span>
        <span className="cover__words">
          <span className={under ? 'cover__title cover__title--one' : 'cover__title'}>{name}</span>
          {under && <span className="cover__under">{under}</span>}
        </span>
      </PlainButton>
      {direct && (
        <PlainButton className="cover__play" aria-label={`${action} ${name}`} title={`${action} ${name}`}
          onClick={() => play(title)}>
          <IconPlayerPlayFilled size={17} aria-hidden />
        </PlainButton>
      )}
    </li>
  );
}

/** A cover that has not arrived: the same frame and the same two lines. */
function CoverShape({ frame, height }) {
  return (
    <li className="cover" style={{ width: RATIO[frame] * height }}>
      <span className="cover__frame" data-frame={frame} style={{ height }}><Skeleton height="100%" radius="3px" /></span>
      <span className="cover__words"><span className="cover__title"><SkeletonText width="70%" /></span></span>
    </li>
  );
}

function Row({ height, gap, near, children }) {
  return <ul className="cover-row" ref={near} style={{ '--shelf-h': `${height}px`, gap }}>{children}</ul>;
}

/** One row of real covers. */
export function CoverRow({ titles, frames, height, gap, onTitle, from = 0 }) {
  const [ref, near] = useNear();
  return (
    <Row height={height} gap={gap} near={ref}>
      {titles.map((title, i) => (
        <Cover key={title.id} title={title} frame={frames[i]} height={height} near={near} onOpen={() => onTitle(title, from + i)} />
      ))}
    </Row>
  );
}

function RowShape({ frames, height, gap }) {
  return <Row height={height} gap={gap}>{frames.map((frame, i) => <CoverShape key={i} frame={frame} height={height} />)}</Row>;
}

const SMALL = 44;
/** One cover, whole, at the start of a row of words. */
export function SmallCover({ title, frame = framesOf([title])[0] }) {
  const url = coverUrl(title, frame, SMALL);
  return <span className="arrange-title__cover" aria-hidden="true">{url && <img src={url} alt="" loading="lazy" decoding="async" draggable={false} style={{ height: Math.min(SMALL, SMALL / RATIO[frame]), width: Math.min(SMALL, SMALL * RATIO[frame]) }} />}</span>;
}

export const howMany = (total) => `${total} title${total === 1 ? '' : 's'}`;
/** What stands beside a shelf's name: its note and how many titles it holds. */
export const shelfFacts = ({ note, total }) => [note, howMany(total)].filter(Boolean).join(' · ');

/** The pictures a tab opens with: those of its first shelf, as they are drawn on a page this wide. */
export function coversAtOnce(shelves, width) {
  const frames = shelves.map(({ titles }) => framesOf(titles));
  const [first] = layShelves(frames.map((shelf) => shelf.map((frame) => RATIO[frame])), width || ANY_WIDTH, shelves.map(rowsOf));
  return (first?.rows ?? []).flatMap(({ from, count, height }) => shelves[0].titles.slice(from, from + count).map((title, i) => coverUrl(title, frames[0][from + i], height))).filter(Boolean);
}

function useShelves(frames, rows) {
  const [ref, width] = useWidth();
  const placed = useMemo(() => layShelves(frames.map((shelf) => shelf.map((frame) => RATIO[frame])), width, rows), [frames, rows, width]);
  return { ref, placed, gap: sizesFor(width).gap };
}

/** A shelf's covers in its row or two. */
function ShelfRows({ rows, titles, frames, gap, onTitle }) {
  return rows.map(({ from, count, height }) => (
    <CoverRow key={from} from={from} titles={titles.slice(from, from + count)} frames={frames.slice(from, from + count)} height={height} gap={gap} onTitle={onTitle} />
  ));
}

/** One shelf by itself, as wide as where it stands. */
export function OneShelf({ titles, rows, onTitle }) {
  const [ref, width] = useWidth();
  const frames = useMemo(() => framesOf(titles), [titles]);
  const { gap, usual } = sizesFor(width);
  const placed = useMemo(() => fitShelf(frames.map((frame) => RATIO[frame]), { width, gap, usual, rows }), [frames, gap, rows, usual, width]);
  return <div className="display-one" ref={ref}><ShelfRows rows={placed} titles={titles} frames={frames} gap={gap} onTitle={onTitle} /></div>;
}

/**
 * The shelves of one tab.
 * @param {{shelves: Object[], onShelf: (shelf: Object) => void, onTitle: (title: Object, position: number, shelf: Object) => void}} props
 */
export function DisplayShelves({ shelves, onShelf, onTitle }) {
  const frames = useMemo(() => shelves.map(({ titles }) => framesOf(titles)), [shelves]);
  const rows = useMemo(() => shelves.map(rowsOf), [shelves]);
  const { ref, placed, gap } = useShelves(frames, rows);
  return (
    <div className="display-shelves" ref={ref}>
      {shelves.map((shelf, i) => (
        <section key={shelf.id} className="display-shelf" data-size={placed[i].size} data-testid={`display-shelf-${shelf.id}`} aria-label={shelf.name}>
          <h2 className="display-shelf__head">
            <PlainButton className="display-shelf__open" onClick={() => onShelf(shelf)}>
              <span className="display-shelf__name">{shelf.name}</span>{' '}
              <span className="display-shelf__facts">{shelfFacts(shelf)}</span>
              <IconChevronRight size={18} stroke={1.6} aria-hidden />
            </PlainButton>
          </h2>
          <ShelfRows rows={placed[i].rows} titles={shelf.titles} frames={frames[i]} gap={gap}
            onTitle={(title, position) => onTitle(title, position, shelf)} />
        </section>
      ))}
    </div>
  );
}

/** The same shelves while they are on their way. `shapes`: the frames of each, as `frameCodes`. */
export function ShelvesShape({ shapes }) {
  const frames = useMemo(() => shapes.map(framesFrom), [shapes]);
  const rows = useMemo(() => shapes.map(rowsFrom), [shapes]);
  const { ref, placed, gap } = useShelves(frames, rows);
  return (
    <div className="display-shelves" ref={ref} aria-hidden="true">
      {frames.map((each, i) => (
        <div key={i} className="display-shelf" data-size={placed[i].size}>
          <div className="display-shelf__head"><span className="display-shelf__open"><span className="display-shelf__name"><SkeletonText width="16ch" /></span></span></div>
          {placed[i].rows.map(({ from, count, height }) => <RowShape key={from} frames={each.slice(from, from + count)} height={height} gap={gap} />)}
        </div>
      ))}
    </div>
  );
}

/**
 * Every title of an opened shelf in full rows. While `more` are to come, a last row that is
 * not full waits for them, so no cover changes its place when they do.
 */
export function CoverRows({ titles, more = false, onTitle }) {
  const [ref, width] = useWidth();
  const frames = useMemo(() => framesOf(titles), [titles]);
  const { gap, all: usual } = sizesFor(width);
  const rows = useMemo(() => fitRows(frames.map((frame) => RATIO[frame]), { width, gap, usual }), [frames, width, gap, usual]);
  const shown = more && rows.length > 1 ? rows.slice(0, -1) : rows;
  return (
    <div className="cover-rows" ref={ref}>
      {shown.map(({ from, count, height }) => (
        <CoverRow key={titles[from].id} from={from} titles={titles.slice(from, from + count)} frames={frames.slice(from, from + count)}
          height={height} gap={gap} onTitle={onTitle} />
      ))}
    </div>
  );
}

/** Rows of covers on their way, in the frames most of the shelf has. */
export function CoverRowsShape({ rows = 3, frame = 'tall' }) {
  const [ref, width] = useWidth();
  const { gap, all: usual } = sizesFor(width);
  const { count, height } = fitRows(Array(40).fill(RATIO[frame]), { width, gap, usual })[0];
  return (
    <div className="cover-rows" ref={ref} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => <RowShape key={i} frames={Array(count).fill(frame)} height={height} gap={gap} />)}
    </div>
  );
}
