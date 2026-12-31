import { useEffect, useRef } from 'react';

/**
 * What this page has open, for a teacher on the line: the place in the app, the open page of a score, the drill on top
 * of it, and a video. Outside React, because the cursor moves with every note and only a call listens.
 */
const open = { screen: null, page: null, drill: null, video: null };
const listeners = new Set();
let shown = null;
let player = null;

function put(kind, view) {
  if (!view && !open[kind]) return;
  open[kind] = view;
  // A drill stands on the open score and takes its name and step.
  shown = open.drill ? { ...open.page, ...open.drill, title: open.page?.title ?? open.drill.title } : open.page ?? open.video ?? open.screen;
  listeners.forEach(tell => tell());
}
export const studentView = {
  subscribe(tell) { listeners.add(tell); return () => listeners.delete(tell); },
  getSnapshot: () => shown,
  /** Asks the open video to play, pause or seek. Without `contentId`, whichever is open. False when there is none, or another one. */
  askVideo({ do: act, to, contentId }) {
    if (!player || (contentId && contentId !== open.video?.contentId)) return false;
    if (act === 'seek') player.seek(to); else player[act]();
    return true;
  },
};

/** While mounted, this is what `kind` shows. `musicXml` is the document its bars are counted in. */
export function useStudentView(kind, view, musicXml = null) {
  const key = view ? JSON.stringify(view) : null;
  useEffect(() => { put(kind, key ? { ...JSON.parse(key), kind, musicXml } : null); }, [kind, key, musicXml]);
  useEffect(() => () => put(kind, null), [kind]);
}

/** A playing video says where it is this often, so the teacher's copy stays in step. */
const STEP_MS = 5_000;
const MOVES = ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata', 'ended'];

/** While `mediaEl` is on this page, the teacher sees it and can move it. `control` is `{ play, pause, seek }`. */
export function useStudentVideo(mediaEl, { contentId, title }, control) {
  const latest = useRef(control);
  latest.current = control;
  useEffect(() => {
    if (!mediaEl || !contentId) return undefined;
    const tell = () => put('video', { kind: 'video', title, contentId, musicXml: null, playing: !mediaEl.paused && !mediaEl.ended,
      position: mediaEl.currentTime || 0, duration: mediaEl.duration || 0, rate: mediaEl.playbackRate || 1 });
    const mine = player = { play: () => latest.current.play(), pause: () => latest.current.pause(), seek: to => latest.current.seek(to) };
    MOVES.forEach(name => mediaEl.addEventListener(name, tell));
    const timer = setInterval(() => { if (!mediaEl.paused) tell(); }, STEP_MS);
    tell();
    return () => {
      MOVES.forEach(name => mediaEl.removeEventListener(name, tell));
      clearInterval(timer);
      if (player !== mine) return;
      player = null;
      put('video', null);
    };
  }, [contentId, mediaEl, title]);
}
