import React, { memo, useMemo } from 'react';
import { liveSpan, timelineView } from './punchTimelineModel.js';

const pct = (n) => ({ left: `${n}%` });

/** The dots, misses and the best streak's bracket: redrawn per punch, not per clock tick. */
const Marks = memo(function Marks({ marks, spanMs }) {
  const { dots, misses, best } = useMemo(() => timelineView(marks, spanMs), [marks, spanMs]);
  return (
    <>
      {best && (
        <span className="reflex-ball__bracket" data-testid="reflex-ball-timeline-best" data-tone={best.tone} style={{ ...pct(best.left), width: `${best.right - best.left}%` }}>
          <strong>{best.count}</strong>
        </span>
      )}
      {misses.map((miss) => <span key={miss.key} className="reflex-ball__miss" data-testid="reflex-ball-miss" style={pct(miss.left)}>×</span>)}
      {dots.map((dot) => (
        <span key={dot.key} className="reflex-ball__dot" data-testid="reflex-ball-dot" data-tone={dot.tone ?? 'none'} data-lost={dot.lost || undefined} style={{ ...pct(dot.left), '--d': dot.size }} />
      ))}
    </>
  );
});

/**
 * The round as a picture: one dot per punch at its time, bigger for a harder
 * punch, colored by streak, a red × where a streak broke, and the longest
 * streak bracketed with its count. Live, the line fills with the clock
 * (`elapsedMs`); on the round-over card it is the whole round (`over`).
 */
export default function PunchTimeline({ marks = [], elapsedMs = 0, over = false }) {
  const spanMs = over ? Math.max(1000, elapsedMs) : liveSpan(elapsedMs);
  const filled = Math.min(100, (elapsedMs / spanMs) * 100);
  return (
    <figure className="reflex-ball__timeline" data-testid="reflex-ball-timeline" data-span={spanMs}>
      <figcaption>
        <span>Every punch in this round. Bigger dot, harder punch.</span>
        <span>{`${Math.round(spanMs / 1000)}\u00a0s`}</span>
      </figcaption>
      <div className="reflex-ball__track" aria-hidden="true">
        <span className="reflex-ball__line"><span style={{ width: `${filled}%` }} /></span>
        <Marks marks={marks} spanMs={spanMs} />
      </div>
    </figure>
  );
}
