import { useMemo, useRef, useState } from 'react';
import { mountId, useDeviceActivity } from '../../../../../__capabilities/screen-host/browser/activity.mjs';
import { staysHere } from '../../../../../shared/contracts/device-activity/moving.mjs';

const SAVED = { id: 'save-and-stop', label: 'Save and stop', confirm: true, saves: true };
const NOT_SAVED = { id: 'stop', label: 'Stop', confirm: true, warning: 'This game does not keep progress.' };

/**
 * The game on this screen as every remote sees it, with the way to stop it. The words are ours; no viewer knows them.
 * @param {object} props
 * @param {{ game: object, contentId: string, consoleLabel: string|null, userId: string|null }} props.launch
 *   `userId`: whose saved game it is, or null when nothing is saved
 * @param {'playing'|'paused'} props.phase
 * @param {() => Promise<object|undefined>} props.stop  answers after the save, with `{ ok: false }` when it is refused
 */
export function ScreenGameActivity({ launch, phase, stop }) {
  const [id] = useState(mountId);
  // Played time up to the last change, and when that was.
  const played = useRef({ ms: 0, since: Date.now(), phase });
  if (played.current.phase !== phase) {
    const now = Date.now();
    const { ms, since, phase: before } = played.current;
    played.current = { ms: before === 'playing' ? ms + now - since : ms, since: now, phase };
  }
  const { game, contentId, consoleLabel, userId } = launch;
  useDeviceActivity(useMemo(() => {
    const title = game.title || contentId;
    const { ms, since } = played.current;
    const playing = phase === 'playing';
    const emulation = { runtime: 'EmulatorJS', systemId: game.system, ...(consoleLabel && { systemLabel: consoleLabel }) };
    const entry = {
      id, schema: 'game.session', label: title, focused: true,
      payload: { gameId: contentId, title, phase, ...emulation },
      contexts: [
        { schema: 'emulation', version: 1, payload: emulation },
        { schema: 'observation', version: 1, payload: { method: 'direct' } },
        staysHere(id),
      ],
      ...(userId && { audience: { activity: 'game', people: [{ id: userId, role: 'player' }] } }),
    };
    const sample = (sampledAt) => ({ ...entry, progress: [{ key: 'played', kind: 'elapsed', unit: 'seconds', direction: 'up',
      current: Math.floor((ms + (playing ? Date.now() - since : 0)) / 1000), sampledAt, advancing: playing, rate: playing ? 1 : 0 }] });
    return { ...entry, sample, controls: [{ ...(userId ? SAVED : NOT_SAVED), run: stop }] };
  }, [id, game, contentId, consoleLabel, userId, phase, stop]));
  return null;
}
