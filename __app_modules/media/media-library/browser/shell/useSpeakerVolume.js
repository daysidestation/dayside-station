// shell/useSpeakerVolume.js
// The Sound sheet's Speaker row on a screen whose real volume is hardware
// (its mix says `phoneVolume: 'output'`): the level the device reports
// (GET /device/:id/volume) and one hardware step from it
// (GET /device/:id/volume/+ or /-, the same steps the remote's Vol ± make,
// under the device's cap). Read only while `enabled` (the sheet is open), and
// asked again after RETRY_MS until a level comes. `relative`: the device takes
// each step itself (a TV through Home Assistant), so it can be stepped while
// its level is not known.
import { useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

/** The waits between tries at a level that did not come; the last repeats. */
const RETRY_MS = Object.freeze([1000, 2000, 4000, 8000, 16000, 30000]);

const levelOf = (reply) => {
  const n = reply?.level == null ? NaN : Number(reply.level);
  return reply?.ok !== false && Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};

export function useSpeakerVolume(deviceId, enabled) {
  const [level, setLevel] = useState(null);
  const [relative, setRelative] = useState(false);
  const [words, setWords] = useState(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(0);
  const readRef = useRef(null);

  useEffect(() => {
    const gen = ++live.current;
    setLevel(null);
    setRelative(false);
    setWords(null);
    setBusy(false);
    if (!enabled || !deviceId) return undefined;
    let timer = null;
    let turn = 0;
    // One read at a time: a newer one drops the older one's answer and its next try.
    const read = (tries = 0) => {
      const mine = ++turn;
      clearTimeout(timer);
      const settled = (next, failure) => {
        if (gen !== live.current || mine !== turn) return;
        setLevel(next);
        if (next !== null || failure) setWords(failure);
        if (next === null) timer = setTimeout(() => read(tries + 1), RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
      };
      DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/volume`).then((reply) => {
        if (gen === live.current && mine === turn) setRelative(reply?.relativeSteps === true);
        settled(levelOf(reply), null);
      }, () => settled(null, 'Can’t read the speaker level'));
    };
    readRef.current = read;
    read();
    return () => { live.current += 1; clearTimeout(timer); readRef.current = null; };
  }, [deviceId, enabled]);

  const onStep = useCallback((dir) => {
    if (!deviceId) return;
    const gen = live.current;
    setBusy(true);
    setWords(null);
    DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/volume/${dir > 0 ? '+' : '-'}`).then((reply) => {
      if (gen !== live.current) return;
      if (reply?.ok === false) { setWords(`Speaker: ${reply.error || 'did not change'}`); return; }
      const next = levelOf(reply);
      // Stepped, without saying to where: ask.
      if (next === null) readRef.current?.(); else setLevel(next);
    }, () => {
      if (gen === live.current) setWords('Speaker: the screen did not answer');
    }).finally(() => { if (gen === live.current) setBusy(false); });
  }, [deviceId]);

  return { level, relative, words, disabled: busy, onStep };
}

export default useSpeakerVolume;
