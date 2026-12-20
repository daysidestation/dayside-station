import React, { useState, useLayoutEffect, useRef } from 'react';
import { BeatView } from '../BeatView.jsx';
import { audienceBeat } from '../../portable/lesson.mjs';
import { negotiate } from '../../portable/surfaces.mjs';

const surfaces = {
  TV: { width: 1920, height: 1080, simultaneous: 4 },
  Tablet: { width: 768, height: 1024, simultaneous: 1 },
};
const reasons = {
  size: 'Screen too narrow',
  input: 'Input unavailable',
  simultaneous: 'Needs simultaneous responses',
  module: 'Check module inputs',
  audio: 'Audio unavailable',
};
export function LessonPreview({ beat, registry }) {
  const [name, setName] = useState('TV');
  const [width, setWidth] = useState(400);
  const frame = useRef(null);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const surface = surfaces[name];
  const [{ reason }] = negotiate(
    { beats: [beat] },
    { ...surface, inputs: ['select'], audio: true },
    registry,
  );
  const scale = Math.min(width / surface.width, 600 / surface.height);
  return (
    <section aria-label="Audience preview" className="le-card">
      <div className="le-row">
        <strong>Audience preview</strong>
        {Object.keys(surfaces).map((key) => (
          <button key={key} aria-pressed={key === name} onClick={() => setName(key)}>
            {key}
          </button>
        ))}
      </div>
      <small>
        {surface.width} × {surface.height} · {surface.simultaneous} simultaneous{' '}
        {surface.simultaneous === 1 ? 'response' : 'responses'}
      </small>
      {reason && (
        <p role="status">
          {name} · {reasons[reason]}
        </p>
      )}
      <div ref={frame} style={{ height: surface.height * scale, overflow: 'hidden' }}>
        <div
          className="le-stage"
          style={{
            width: surface.width,
            height: surface.height,
            transform: 'scale(' + scale + ')',
            fontSize: Math.max(17, surface.width * 0.015),
            '--heading': Math.max(24, surface.width * 0.033) + 'px',
            '--media': surface.height / 2 + 'px',
          }}
        >
          <BeatView beat={audienceBeat(beat, registry)} registry={registry} />
        </div>
      </div>
    </section>
  );
}
