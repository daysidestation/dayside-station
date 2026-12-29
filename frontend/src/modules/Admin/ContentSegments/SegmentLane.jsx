import { useMemo, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { previewStore } from '../../../../../__app_modules/media/media-library/browser/content-filter/adminWorkspace.mjs';
import { Playhead } from '../shared/media/Playhead.jsx';
import { PendingMark } from '../shared/media/PendingMark.jsx';
import { stripView, useStripView } from '../shared/media/stripView.js';
import { leavesOf } from './segmentTree.js';
import { listTime } from './SegmentTree.jsx';

// Movement under this is a click (seek); more is a drag (zoom the timing strip to the range).
const DRAG_PX = 4;
const pct = (v) => `${Math.max(0, Math.min(100, v * 100))}%`;
const timed = (l) => Number.isFinite(l.start) && Number.isFinite(l.end);

/** Each group's extent over its timed leaves, with its depth: [{ id, title, depth, start, end }]. */
export function groupBrackets(root) {
  const out = [];
  const walk = (nodes, depth) => nodes.forEach((n) => {
    if (n.type !== 'group') return;
    const ls = leavesOf(n.children).filter(timed);
    if (ls.length) out.push({ id: n.id, title: n.title, depth, start: Math.min(...ls.map((l) => l.start)), end: Math.max(...ls.map((l) => l.end)) });
    walk(n.children, depth + 1);
  });
  walk(root, 0);
  return out;
}

/**
 * The whole recording on one lane (the content filter's Film lane, ReviewTimeline.jsx): a band per
 * segment, the groups as brackets above them (one row per nesting level), the chapter marks as
 * ticks, the playhead, a new segment's pending mark and the timing strip's window outlined. A band
 * click puts its segment in hand; a click on the track seeks there; a drag zooms the strip to the
 * range dragged. Each gap (`gaps`, from gapsOf) is a dashed "+" block: a click adds a segment filling
 * it (`onAddGap(gap)`). A right-click on a band opens its menu (`onMenu(id, { x, y })`).
 */
export function SegmentLane({ root, duration, chapters = [], selectedId = null, selected = [], onSelect, gaps = [], onAddGap = null, onMenu = null }) {
  const leaves = useMemo(() => leavesOf(root).filter(timed), [root]);
  const brackets = useMemo(() => groupBrackets(root), [root]);
  const end = Math.max(1, duration || 0, ...leaves.map((l) => l.end));
  const depths = brackets.reduce((d, b) => Math.max(d, b.depth + 1), 0);
  const strip = useStripView();
  const track = useRef(null);
  const drag = useRef(null);
  const [range, setRange] = useState(null);
  const sel = new Set(selected);
  const timeAt = (clientX) => {
    const box = track.current?.getBoundingClientRect();
    if (!box?.width) return null;
    return (Math.min(Math.max(clientX - box.left, 0), box.width) / box.width) * end;
  };
  const press = (e) => {
    if (e.button != null && e.button !== 0) return;
    if (e.target.closest?.('[data-band], [data-gap]')) return;
    const t = timeAt(e.clientX);
    if (t == null) return;
    drag.current = { x: e.clientX, t, moved: false };
    track.current?.setPointerCapture?.(e.pointerId);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < DRAG_PX) return;
    d.moved = true;
    const t = timeAt(e.clientX);
    if (t != null) setRange([Math.min(d.t, t), Math.max(d.t, t)]);
  };
  const release = (e) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setRange(null);
    track.current?.releasePointerCapture?.(e.pointerId);
    const t = timeAt(e.clientX);
    if (t == null || e.type === 'pointercancel') return;
    if (d.moved || Math.abs(e.clientX - d.x) >= DRAG_PX) {
      stripView.request([Math.round(Math.min(d.t, t) * 1000) / 1000, Math.round(Math.max(d.t, t) * 1000) / 1000]);
    } else previewStore.seekTo(Math.round(t * 10) / 10);
  };
  const box = (a, b) => ({ left: pct(a / end), right: `${100 - parseFloat(pct(b / end))}%` });
  return (
    <div className="cs-lane" aria-label="Whole recording" style={{ '--cs-bracket-rows': depths }}>
      <div className="cs-lane__brackets" aria-hidden="true">
        {brackets.map((b) => (
          <span key={b.id} className="cs-lane__bracket" data-bracket={b.id} title={`${b.title} ${listTime(b.start)}–${listTime(b.end)}`}
            style={{ ...box(b.start, b.end), top: `calc(${b.depth} * var(--cs-bracket-h))` }}>{b.title}</span>
        ))}
      </div>
      <div className="cs-lane__track" ref={track} onPointerDown={press} onPointerMove={move} onPointerUp={release} onPointerCancel={release}
        onMouseDown={(e) => e.preventDefault()} title={`The whole recording, 0:00–${listTime(end)}: click to move there, drag to zoom the strip`}>
        {strip ? <span className="cs-lane__view" aria-hidden="true" style={box(strip[0], strip[1])} /> : null}
        {range ? <span className="cs-lane__range" aria-hidden="true" style={box(range[0], range[1])} /> : null}
        {chapters.filter((c) => Number.isFinite(c?.start)).map((c, i) => (
          <span key={`${i}:${c.start}`} className="cs-lane__chapter" data-chapter="" title={`Chapter: ${c.title || i + 1} ${listTime(c.start)}`} style={{ left: pct(c.start / end) }} />
        ))}
        {onAddGap ? gaps.map((g) => (
          <UnstyledButton key={`gap:${g.start}`} type="button" tabIndex={-1} data-gap={g.start} className="cs-lane__gap"
            aria-label={`Add a segment in the gap ${listTime(g.start)}–${listTime(g.end)}`} title={`Nothing here ${listTime(g.start)}–${listTime(g.end)}: click to add a segment`}
            style={{ left: pct(g.start / end), width: `max(10px, ${pct((g.end - g.start) / end)})` }}
            onMouseDown={(e) => e.preventDefault()} onClick={() => onAddGap(g)}>+</UnstyledButton>
        )) : null}
        {leaves.map((l) => (
          <UnstyledButton key={l.id} type="button" tabIndex={-1} data-band={l.id}
            onContextMenu={onMenu ? (e) => { e.preventDefault(); onMenu(l.id, { x: e.clientX, y: e.clientY }); } : undefined}
            className={`cs-lane__band${l.id === selectedId ? ' is-selected' : ''}${sel.has(l.id) ? ' is-in-run' : ''}`}
            aria-label={`${l.name || 'New segment'}, ${listTime(l.start)}`} title={`${l.name || 'New segment'} ${listTime(l.start)}–${listTime(l.end)}`}
            style={{ left: pct(l.start / end), width: `max(3px, ${pct((l.end - l.start) / end)})` }}
            onMouseDown={(e) => e.preventDefault()} onClick={(e) => onSelect(l.id, { shift: e.shiftKey })} />
        ))}
        <PendingMark from={0} span={end} className="cs-lane__pending" />
        <Playhead from={0} span={end} className="cs-lane__playhead" />
      </div>
    </div>
  );
}

export default SegmentLane;
