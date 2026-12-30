// What is on a screen, small, with a frame around the part the screen shows: pages, a photo, or a film's cover.
import React, { useEffect, useRef, useState } from 'react';
import { ActionIcon, Text, Title, Tooltip } from '@mantine/core';
import { aspectOf } from '../../../../../__capabilities/playback/browser/page-layout.mjs';
import { PRESS_ZOOM, WHOLE, seenPart, viewOf, zoomAt } from './pageFrame.js';
import './PageRemote.scss';

const DRAG_PX = 5;
const SWIPE_PX = 40;
const share = (part) => `${part * 100}%`;

export function Control({ label, icon: Icon, ...props }) {
  return <Tooltip label={label} openDelay={500} withArrow><ActionIcon variant="subtle" size={40} aria-label={label} {...props}><Icon size={22} stroke={1.75} aria-hidden /></ActionIcon></Tooltip>;
}

/** What is on and where, over the picture with its tools down its side. `foot` stands under both. `said` takes the place of `line`, never of `place`. */
export function StageFrame({ title, place, line, said, where, stage, tools, toolsLabel, foot, className = '', ...props }) {
  return <div className={`page-remote ${className}`} {...props}>
    <div className="page-remote__head">
      <div className="page-remote__name">
        <Title order={2} size="h4" lineClamp={1} title={title}>{title}</Title>
        {(place || said || line) && <Text size="sm" c="dimmed" truncate={!said}>
          {place && <span role="status" className="page-remote__place">{place}</span>}
          {place && (said || line) && ' · '}
          {said ? <span role="status" className="page-remote__said">{said}</span> : line && <span>{line}</span>}
        </Text>}
      </div>
      {where && <div className="page-remote__where">{where}</div>}
    </div>
    <div className="page-remote__body">
      {stage}
      <div className="page-remote__tools" role="group" aria-label={toolsLabel}>{tools}</div>
    </div>
    {foot && <div className="page-remote__foot">{foot}</div>}
  </div>;
}

/** The open pages and the frame. Every gesture ends in `onView` or `onTurn`. */
export function PageStage({ pages, shape, view, onView, onTurn = () => {}, onSize = () => {}, disabled, missing = 'This page has no picture' }) {
  const node = useRef(null);
  const fingers = useRef(new Map());
  const start = useRef(null);
  const [broken, setBroken] = useState(false);
  const part = seenPart(shape, view);
  const latest = useRef({}); latest.current = { view, shape, onView, disabled };
  useEffect(() => setBroken(false), [pages[0]?.index]);

  const spot = (event) => {
    const box = node.current.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };
  const spread = () => { const [a, b] = [...fingers.current.values()]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); };

  const down = (event) => {
    if (disabled || event.button > 0) return;
    node.current.setPointerCapture?.(event.pointerId);
    fingers.current.set(event.pointerId, event);
    start.current = { clientX: event.clientX, clientY: event.clientY, at: spot(event), view, moved: fingers.current.size > 1,
      ...(fingers.current.size === 2 && { apart: spread() }) };
  };
  const drag = (event) => {
    const from = start.current;
    if (!from || !fingers.current.has(event.pointerId)) return;
    fingers.current.set(event.pointerId, event);
    if (from.apart) { if (fingers.current.size === 2) onView(viewOf(shape, { ...from.view, zoom: from.view.zoom * spread() / from.apart })); return; }
    if (!from.moved && Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) < DRAG_PX) return;
    from.moved = true;
    if (from.view.zoom === 1) return;
    const { x, y } = spot(event);
    onView(viewOf(shape, { zoom: from.view.zoom, x: from.view.x + x - from.at.x, y: from.view.y + y - from.at.y }));
  };
  const up = (event) => {
    const from = start.current;
    if (!fingers.current.delete(event.pointerId) || !from) return;
    if (fingers.current.size) return;
    start.current = null;
    if (event.type === 'pointercancel' || from.apart) return;
    const across = event.clientX - from.clientX;
    if (from.moved) { if (from.view.zoom === 1 && Math.abs(across) > SWIPE_PX && Math.abs(across) > Math.abs(event.clientY - from.clientY)) onTurn(across < 0 ? 'right' : 'left'); return; }
    // A press goes closer there. Closer already, it moves there; on what is shown now, it goes back to the whole page.
    const { x, y } = from.at;
    const inside = x >= part.left && x <= part.left + part.width && y >= part.top && y <= part.top + part.height;
    onView(from.view.zoom > 1 && inside ? WHOLE : viewOf(shape, { zoom: from.view.zoom > 1 ? from.view.zoom : PRESS_ZOOM, x, y }));
  };

  // The wheel zooms at the pointer; a pinch on a trackpad arrives as a wheel with Ctrl. React's own handler could not
  // keep the page from scrolling or zooming with it.
  useEffect(() => {
    const element = node.current;
    const wheel = (event) => {
      const { view: now, shape: of, onView: go, disabled: off } = latest.current;
      // Whole already, there is nothing further out: what is around this may scroll.
      if (off || !event.deltaY || (now.zoom === 1 && event.deltaY > 0 && !event.ctrlKey)) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const turned = event.deltaY * (event.deltaMode === 1 ? 33 : 1);
      go(zoomAt(of, now, Math.exp(-turned / (event.ctrlKey ? 100 : 300)), { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);

  return <div className="page-remote__stage" style={{ '--shape': shape }}>
    <div ref={node} className="page-remote__pages" data-near={view.zoom > 1 || undefined}
      onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}>
      {broken || !pages.length ? missing && <Text size="sm" c="dimmed" role="status">{missing}</Text>
        : pages.map((page) => <img key={page.index} src={page.picture} alt="" draggable={false} style={{ aspectRatio: aspectOf(page) }}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => onSize(page.index, naturalWidth, naturalHeight)} onError={() => setBroken(true)} />)}
      {view.zoom > 1 && <span className="page-remote__frame" data-testid="page-frame"
        style={{ left: share(part.left), top: share(part.top), width: share(part.width), height: share(part.height) }} />}
    </div>
  </div>;
}
