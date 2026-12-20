import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { accordionShares, useEasedVector, ACCORDION_MS } from '../surround-band.mjs';
import { chapterAt, chapterLabel } from './timeline.js';
import { useChapters } from './useChapters.js';
import './ChapterRail.scss';

function clock(seconds) {
  const t = Math.max(0, Math.floor(seconds));
  const pad = n => String(n).padStart(2, '0');
  return (t >= 3600 ? Math.floor(t / 3600) + ':' + pad(Math.floor(t / 60) % 60) : Math.floor(t / 60))
    + ':' + pad(t % 60);
}

export function ChapterContext({ item, seconds }) {
  const chapters = useChapters(item);
  if (!chapters.length || !Number.isFinite(seconds)) return null;
  return <span> · {chapterLabel(chapters, chapterAt(chapters, seconds))}</span>;
}

export function ChapterList({ chapters, seconds, seek }) {
  const index = chapterAt(chapters, seconds);
  return <details className="book-contents">
    <summary>{Number.isFinite(seconds) ? chapterLabel(chapters, index) : chapters.length + ' chapters'}</summary>
    <div>{chapters.map((c, i) => <button type="button" key={c.start}
      aria-current={Number.isFinite(seconds) && index === i ? 'true' : undefined}
      onClick={event => {
        event.currentTarget.closest('details').open = false;
        seek(c.start);
      }}>
      <span>{c.title ? (i + 1) + '. ' + c.title : 'Chapter ' + (i + 1)}</span> <time>{clock(c.start)}</time>
    </button>)}</div>
  </details>;
}

// Use the actual painted bounds, including mid-animation. Freeze them during a drag.
export function timeAt(bounds, chapters, x) {
  const i = bounds.findIndex(b => x < b.right);
  if (i < 0) return chapters.at(-1).end;
  const { left, width } = bounds[i];
  const c = chapters[i];
  return c.start + Math.max(0, (x - left) / width) * (c.end - c.start);
}

function Rail({ chapters, seconds, seek }) {
  const root = useRef(null);
  const lastWidth = useRef(0);
  const drag = useRef(null);
  const [preview, setPreview] = useState(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      if (lastWidth.current === root.current.clientWidth) return;
      lastWidth.current = root.current.clientWidth;
      drag.current = null;
      setPreview(null);
      setWidth(root.current.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const at = preview ?? seconds;
  const index = chapterAt(chapters, drag.current ? at : seconds);
  const current = chapters[index];
  const duration = chapters.at(-1).end;
  const floor = Math.max(30, String(chapters.length).length * 10 + 12);
  const compact = width < 180 + (chapters.length - 1) * floor;
  const shares = useMemo(() => {
    // Reserve a readable chip even for a few seconds of opening credits.
    // Only the space left after the reservation is duration weighted.
    if (compact) return chapters.map(() => 1 / chapters.length);
    const extra = width - floor * chapters.length;
    return accordionShares({
      natural: chapters.map(c => (floor + extra * (c.end - c.start) / duration) / width),
      activeIndex: index, railPx: width, floorPx: floor,
      desiredPx: Math.min(width - (chapters.length - 1) * floor, Math.max(180, ((current.title?.length ?? 0) + 6) * 9)),
    });
  }, [chapters, index, duration, width, floor, current, compact]);
  const { shares: eased } = useEasedVector(shares, ACCORDION_MS);
  const cancel = () => { drag.current = null; setPreview(null); };
  const move = e => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
    if (d.moved) setPreview(timeAt(d.bounds, chapters, e.clientX));
  };
  return <section ref={root} className="book-rail" aria-label="Audiobook chapters">
    <header>
      <ChapterList chapters={chapters} seconds={at} seek={seek} />
      <time>{clock(Math.round(at - current.start))} / {clock(Math.round(current.end - current.start))}</time>
    </header>
    {compact && <input aria-label="Seek in chapter" type="range" min={current.start} max={current.end}
      step="any" value={at} onChange={e => setPreview(e.target.valueAsNumber)}
      onPointerUp={e => { seek(e.currentTarget.valueAsNumber); cancel(); }}
      onPointerCancel={cancel} onKeyUp={e => { if (preview != null) seek(preview); cancel(); }} onBlur={cancel} />}
    <div className="book-strip" data-compact={compact}
      onPointerDown={e => {
        if (compact || e.button !== 0 || drag.current) return;
        const bounds = Array.from(e.currentTarget.children, el => el.getBoundingClientRect());
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { bounds, id: e.pointerId, x: e.clientX, shares: eased, moved: false };
      }}
      onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
      onPointerUp={e => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        move(e);
        const i = d.bounds.findIndex(b => d.x < b.right);
        cancel();
        if (d.moved) seek(timeAt(d.bounds, chapters, e.clientX));
        else if (i >= 0) seek(chapters[i].start);
      }}>
      {chapters.map((c, i) => {
        const active = i === index;
        const fill = Math.min(1, Math.max(0, (at - c.start) / (c.end - c.start)));
        return <button type="button" key={c.start} aria-label={chapterLabel(chapters, i)}
          aria-current={active ? 'true' : undefined}
          style={{ width: (compact ? 100 / chapters.length : 100 * (drag.current?.shares ?? eased)[i]) + '%',
            '--progress': 100 * fill + '%' }}
          onKeyDown={e => {
            const delta = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (!delta) return;
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.parentElement.children[i + delta]?.focus();
          }}
          onClick={e => { if (compact || e.detail === 0) seek(c.start); }}>
          {!compact && (active ? c.title || 'Chapter ' + (i + 1) : i + 1)}
        </button>;
      })}
    </div>
    <footer>Book {clock(at)} / {clock(duration)}</footer>
  </section>;
}

export function ChapterRail(props) {
  return props.chapters.length ? <Rail {...props} /> : null;
}
