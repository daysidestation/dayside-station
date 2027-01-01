import { VideoShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { LoadingState } from '@/lib/ui/states.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { MediaPlaybackProvider, useSessionController } from '../../../../media/media-library/browser/embedded.mjs';
import Listening from '../Listening.jsx';
import { playInput } from './StudyPlayback.jsx';
import { resolveSelection } from './studyWindow.js';

export function StudyPlayerWindow({ scope }) {
  return <MediaPlaybackProvider embedded><Player scope={scope} /></MediaPlaybackProvider>;
}

function Player({ scope }) {
  const { controller, snapshot } = useSessionController('local');
  const [status, setStatus] = useState('waiting');
  const launch = useRef(null);
  const { owner, household } = scope;
  useEffect(() => {
    const opener = window.opener;
    if (!opener || !owner || !household) {
      setStatus('missing');
      return;
    }
    const origin = window.location.origin;
    const abort = new AbortController();
    const send = type => opener.postMessage({ type, id: launch.current?.id, scope: { owner, household } }, origin);
    const timeout = setTimeout(() => setStatus('missing'), 5000);
    async function handle({ source, origin: from, data }) {
      if (source !== opener || from !== origin || !data?.id) return;
      if (data.type === 'study:resolve' && !launch.current) {
        launch.current = { id: data.id };
        try {
          const selection = await resolveSelection(data.selection,
            path => DaysideAPI(path, {}, 'GET', { signal: abort.signal }));
          if (abort.signal.aborted) return;
          if (!selection) {
            send('study:failed');
            return;
          }
          launch.current.input = playInput(data.selection.listId, selection.lesson, selection.edition);
          send('study:ready');
        } catch {
          if (!abort.signal.aborted) send('study:failed');
        }
      } else if (data.type === 'study:start' && data.id === launch.current?.id && launch.current.input) {
        const input = launch.current.input;
        delete launch.current.input;
        clearTimeout(timeout);
        // A read-along decoder can start before Media's position observer
        // attaches. Accept that event too, but never a background sound.
        const playing = event => {
          if (event.target?.matches?.('.study-player :is(audio, video):not([data-role="ambient"])')) {
            setStatus(previous => previous === 'starting' ? 'playing' : previous);
            window.removeEventListener('playing', playing, true);
          }
        };
        window.addEventListener('playing', playing, { capture: true, signal: abort.signal });
        controller.queue.playNow(input, { clearRest: true });
        setStatus('starting');
      }
    }
    window.addEventListener('message', handle);
    send('study:hello');
    return () => {
      abort.abort();
      clearTimeout(timeout);
      window.removeEventListener('message', handle);
      launch.current = null;
    };
  }, [owner, household, controller]);

  useEffect(() => {
    if (!['starting', 'playing'].includes(status) || !launch.current) return;
    const failed = snapshot?.state === 'error';
    if (status !== 'playing' && !failed && !['paused', 'playing'].includes(snapshot?.state)) return;
    window.opener?.postMessage({ type: failed ? 'study:failed' : 'study:started',
      id: launch.current.id, scope: { owner, household } }, window.location.origin);
    setStatus('started');
  }, [status, snapshot?.state, owner, household]);

  return <main className="study-window">
    {status === 'waiting' && <LoadingState componentId="Player" regionId="video" placeholder={PlayerVideoShape} label="player" />}
    {status === 'missing' && <p>Open a lesson from Study to use this player.</p>}
    <Listening onChange={() => {
      const { state, currentItem } = controller.getSnapshot();
      if (!currentItem || state === 'ended') window.close();
    }} />
    {(status === 'missing' || (status === 'started' && !snapshot?.currentItem)) &&
      <Button onClick={() => window.close()}>Close player</Button>}
  </main>;
}

function PlayerVideoShape() {
  return <VideoShape />;
}
