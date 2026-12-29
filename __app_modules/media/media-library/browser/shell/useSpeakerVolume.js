// shell/useSpeakerVolume.js
// The Sound sheet's Speaker row on a screen whose real volume is hardware
// (its mix says `phoneVolume: 'output'`): the level the device reports
// (GET /device/:id/volume) and one hardware step from it
// (GET /device/:id/volume/+ or /-, the same steps the remote's Vol ± make,
// under the device's cap). Read only while `enabled` (the sheet is open).
import { useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

const levelOf = (reply) => {
  const n = Number(reply?.level);
  return reply?.ok !== false && Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};

export function useSpeakerVolume(deviceId, enabled) {
  const [level, setLevel] = useState(null);
  const [words, setWords] = useState(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(0);

  useEffect(() => {
    const gen = ++live.current;
    setLevel(null);
    setWords(null);
    if (!enabled || !deviceId) return undefined;
    DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/volume`).then((reply) => {
      if (gen === live.current) setLevel(levelOf(reply));
    }, () => {
      if (gen === live.current) setWords('Can’t read the speaker level');
    });
    return () => { live.current += 1; };
  }, [deviceId, enabled]);

  const onStep = useCallback((dir) => {
    if (!deviceId) return;
    const gen = live.current;
    setBusy(true);
    setWords(null);
    DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/volume/${dir > 0 ? '+' : '-'}`).then((reply) => {
      if (gen !== live.current) return;
      if (reply?.ok === false) setWords(`Speaker: ${reply.error || 'did not change'}`);
      else { const next = levelOf(reply); if (next !== null) setLevel(next); }
    }, () => {
      if (gen === live.current) setWords('Speaker: the screen did not answer');
    }).finally(() => { if (gen === live.current) setBusy(false); });
  }, [deviceId]);

  return { level, words, disabled: busy, onStep };
}

export default useSpeakerVolume;
