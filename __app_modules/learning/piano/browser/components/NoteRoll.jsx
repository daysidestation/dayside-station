import { useEffect, useMemo, useRef } from 'react';
import { getNoteHue, getNotePosition, getNoteWidth } from '../noteUtils.js';
import { RECENT_MS, WHOLE, easeView, rollNote, viewOf } from './noteRoll.js';
import './NoteRoll.scss';

const RADIUS = 6;

/**
 * Minutes of playing over a keyboard at its foot, on a log scale (noteRoll.js). Every note moves in every frame and
 * there can be thousands, so it is one canvas and not an element for each, as the 8-second NoteWaterfall has.
 *
 * It follows the playing: the part of the keyboard in use fills the width, and after a pause all notes on the roll are
 * in view again. `children` is the keyboard at its foot, which pans and zooms with the notes.
 */
export function NoteRoll({ noteHistory = [], capMs, startNote = 21, endNote = 108, children = null }) {
  const canvasRef = useRef(null);
  const keysRef = useRef(null);
  const camera = useRef({ view: WHOLE, at: 0 });
  const lanes = useMemo(() => new Map(Array.from({ length: endNote - startNote + 1 }, (_, i) => startNote + i).map(note => [note, {
    x: getNotePosition(note, startNote, endNote) / 100, width: getNoteWidth(note, startNote, endNote) / 100, hue: getNoteHue(note, startNote, endNote),
  }])), [startNote, endNote]);

  // The loop runs only while there is something to move, and starts again with the next note.
  useEffect(() => {
    const canvas = canvasRef.current;
    const pen = canvas?.getContext?.('2d');
    if (!pen) return undefined;
    let frame = 0;
    const follow = now => {
      const recent = new Set();
      const all = new Set();
      for (const { note, startTime, endTime } of noteHistory) {
        if (!lanes.has(note) || (endTime && now - endTime >= capMs)) continue;
        all.add(note);
        if (!endTime || now - startTime < RECENT_MS) recent.add(note);
      }
      const target = viewOf([...(recent.size ? recent : all)].map(note => lanes.get(note)));
      const was = camera.current;
      // After standing still for a while the first step is a normal one, not a jump.
      const view = easeView(was.view, target, Math.min(50, now - was.at));
      camera.current = { view, at: now };
      const span = view.to - view.from;
      if (keysRef.current) keysRef.current.style.transform = `scaleX(${1 / span}) translateX(${-view.from * 100}%)`;
      return { ...view, span, settled: view.from === target.from && view.to === target.to };
    };
    const draw = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      pen.clearRect(0, 0, width, height);
      const now = Date.now();
      const view = follow(now);
      let moving = !view.settled;
      for (const note of noteHistory) {
        const lane = lanes.get(note.note);
        const place = lane && rollNote(note, now, capMs);
        if (!place) continue;
        moving = true;
        const long = Math.max(1, (place.to - place.from) * height);
        const wide = (lane.width / view.span) * width;
        const left = ((lane.x - view.from) / view.span) * width - wide / 2;
        const top = height * (1 - place.from) - long;
        pen.globalAlpha = place.alpha;
        pen.fillStyle = `hsl(${lane.hue}, 100%, ${58 + 16 * (note.velocity / 127)}%)`;
        if (long < RADIUS) { pen.fillRect(left, top, wide, long); continue; }
        pen.beginPath();
        pen.roundRect(left, top, wide, long, Math.min(RADIUS, long / 2));
        pen.fill();
      }
      if (moving) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [noteHistory, lanes, capMs]);

  return (
    <div className="note-roll">
      <canvas ref={canvasRef} />
      <div className="note-roll__keys"><div ref={keysRef}>{children}</div></div>
    </div>
  );
}
