import { useCallback, useEffect, useRef, useState } from 'react';
import { WHOLE } from './pageFrame.js';

/** What the screen says this long after a move made here is that move, or one before it. */
const SETTLE_MS = 2500;
/** How long one move may keep the next one waiting: a screen that is slow to confirm has mostly moved already. */
const PACE_MS = 1000;
const KEPT = 'dispatch-screen-place';

const same = (a, b) => a.page === b.page && a.zoom === b.zoom && a.x === b.x && a.y === b.y;
function kept(deviceId, contentId, page) {
  try {
    const was = JSON.parse(localStorage.getItem(`${KEPT}:${deviceId}`));
    return was?.contentId === contentId && was.place.page === page ? was.place : null;
  } catch { return null; }
}

/**
 * Where a remote and its screen are: `{ page, zoom, x, y }`. A move shows here at once and the screen follows, one
 * command at a time and always to the newest place. What is moved at the screen, or by another remote, is followed.
 *
 * `reported`: the place the screen says, without `zoom` where this viewer may not read it. The last view asked for here
 * then stands in for it.
 */
export function useScreenPlace({ deviceId, contentId, reported, commands, onFailure }) {
  const page = reported?.page ?? 1;
  const [place, setPlace] = useState(() => kept(deviceId, contentId, page) ?? { page, ...WHOLE });
  const here = useRef(place);
  const moved = useRef(0), sending = useRef(false), count = useRef(0), confirmed = useRef(0), wanted = useRef(null), live = useRef(true);
  // The zoom the screen is at, as far as it has said or been told.
  const there = useRef(place.zoom);
  const latest = useRef({}); latest.current = { commands, onFailure, reported };
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const show = useCallback((next) => { here.current = next; setPlace(next); }, []);

  const refused = useCallback((error) => {
    wanted.current = null;
    moved.current = 0;
    if (!live.current) return;
    // It did not get there, so this goes back to where the screen is.
    const { page: at, zoom = 1, x = 0.5, y = 0.5 } = latest.current.reported ?? here.current;
    show({ page: at, zoom, x, y });
    latest.current.onFailure(error);
  }, [show]);

  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    const paced = (asked) => {
      const turn = ++count.current;
      // A refusal that comes after a newer move got there says nothing about where the screen is.
      const answered = Promise.resolve(asked).then(() => { confirmed.current = Math.max(confirmed.current, turn); },
        (error) => { if (turn > confirmed.current) refused(error); return false; });
      return Promise.race([answered, new Promise((done) => { setTimeout(done, PACE_MS); })]);
    };
    // The last move is sent even when this closes meanwhile.
    while (wanted.current) {
      const { turned, ...view } = wanted.current;
      wanted.current = null;
      if (turned && await paced(latest.current.commands.goTo(view.page)) === false) continue;
      // Between whole pages a turn is all there is to it.
      if (wanted.current || (turned && view.zoom === 1 && there.current === 1)) continue;
      await paced(latest.current.commands.view(view));
      there.current = view.zoom;
    }
    sending.current = false;
  }, [refused]);

  const move = useCallback((change) => {
    const next = { ...here.current, ...change };
    if (same(next, here.current)) return;
    const turned = next.page !== here.current.page || wanted.current?.turned === true;
    moved.current = Date.now();
    show(next);
    latest.current.onFailure(null);
    try { localStorage.setItem(`${KEPT}:${deviceId}`, JSON.stringify({ contentId, place: next })); } catch { /* it opens whole */ }
    wanted.current = { ...next, turned };
    void send();
  }, [show, send, deviceId, contentId]);

  const { page: saidPage, zoom, x, y } = reported ?? {};
  useEffect(() => {
    if (!saidPage) return undefined;
    const follow = () => {
      const now = here.current;
      // A page turned at the screen starts at its top, as near as the last one was read.
      const next = zoom !== undefined ? { page: saidPage, zoom, x, y }
        : now.page === saidPage ? now : { page: saidPage, zoom: now.zoom, x: 0.5, y: now.zoom > 1 ? 0 : 0.5 };
      if (zoom !== undefined) there.current = zoom;
      if (!same(next, now)) show(next);
    };
    const wait = moved.current + SETTLE_MS - Date.now();
    if (wait <= 0) { follow(); return undefined; }
    const timer = setTimeout(follow, wait);
    return () => clearTimeout(timer);
  }, [saidPage, zoom, x, y, place, show]);

  return { place, move };
}
