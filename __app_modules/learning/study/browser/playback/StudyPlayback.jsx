import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { CastButton, EmbeddedPlaybackStatus, MediaPlaybackProvider, useSessionController } from '../../../../media/media-library/browser/embedded.mjs';
import Listening from '../Listening.jsx';
import { playbackInput } from '../schedule.js';
import { openStudyWindow } from './studyWindow.js';
import './playback.scss';

const Playback = createContext(null);

export function playInput(name, lesson, edition) {
  const medium = !edition && lesson.actions.includes('watch') ? 'watch' : 'listen';
  const mediaType = medium === 'watch' ? 'video' : 'audio';
  const item = edition ? playbackInput(name, lesson, edition) : {
    listId: name, contentId: lesson.contentId, title: lesson.title,
    duration: lesson.duration, seconds: lesson.complete ? 0 : lesson.seconds ?? 0,
    mediaType, format: lesson.format ?? mediaType, resume: false,
  };
  return { ...item, uid: lesson.uid, medium, version: edition?.version };
}

export function useStudyPlayback() {
  return useContext(Playback);
}

export function StudyPlayback({ children, scope, onChange }) {
  return <MediaPlaybackProvider embedded>
    <Session scope={scope} onChange={onChange}>{children}</Session>
  </MediaPlaybackProvider>;
}

function Session({ children, scope, onChange }) {
  const { controller, snapshot, queue, transport } = useSessionController('local');
  const [target, setTarget] = useState(null);
  const [launch, setLaunch] = useState(null);
  const windowRequest = useRef(null);
  const changed = useRef(onChange);
  changed.current = onChange;

  useEffect(() => () => windowRequest.current?.abort(), [scope?.owner, scope?.household]);

  function playLocal(input) {
    if (windowRequest.current) {
      windowRequest.current.abort();
      windowRequest.current = null;
      changed.current?.(launch.input.listId);
    }
    setLaunch(null);
    setTarget(null);
    queue.playNow(input, { clearRest: true });
  }

  async function popOut(input) {
    if (windowRequest.current) return;
    const request = new AbortController();
    windowRequest.current = request;
    setLaunch({ input, status: 'pending' });
    let paused = false;
    const result = await openStudyWindow(input, scope, {
      signal: request.signal,
      beforeStart() {
        const current = controller.getSnapshot();
        paused = ['playing', 'buffering', 'stalled', 'loading'].includes(current.state);
        if (paused) transport.pause();
      },
      onClose() {
        windowRequest.current = null;
        setLaunch(null);
        changed.current?.(input.listId);
      },
    });
    if (request.signal.aborted) return;
    if (result === 'ready') {
      if (controller.getSnapshot().currentItem) transport.stop();
    } else {
      windowRequest.current = null;
      if (paused) transport.play();
    }
    setLaunch({ input, status: result });
  }

  const detached = launch?.status === 'ready';
  const pending = launch?.status === 'pending';
  const value = {
    playLocal, popOut, pending, detached,
    active: detached ? launch.input : snapshot?.currentItem,
    stop: () => transport.stop(),
    // Media owns stopIfCurrent after confirmation and respects explicit forks.
    acceptCast: result => setTarget(result?.targetIds?.[0] ?? null),
  };
  return <Playback.Provider value={value}>
    <Listening onChange={onChange} />
    {launch && <div className="study-window-status" role="status">
      {pending ? 'Opening player…' : detached ? launch.input.title + ' is open in the player.'
        : launch.status === 'blocked' ? 'Your browser blocked the player window.' : 'Could not start the player window.'}
      {!pending && <Button variant="plain" onClick={() => playLocal(launch.input)}>Play here</Button>}
    </div>}
    {children}
    <EmbeddedPlaybackStatus activeOnly target={target} setTarget={setTarget} />
  </Playback.Provider>;
}

export function StudyMediaActions({ input, label, target = 'local', primary = true }) {
  const { playLocal, popOut, pending, detached, acceptCast } = useStudyPlayback();
  const popup = target === 'popup' && !detached;
  const cast = !pending && !detached && <CastButton item={input} title={input.title}
    contentId={input.contentId} onAction={acceptCast} />;
  return <>
    {target === 'cast' && cast}
    <Button density="compact" variant={primary && target !== 'cast' ? 'primary' : 'secondary'}
      disabled={pending} onClick={() => popup ? popOut(input) : playLocal(input)}>
      {label || (input.medium === 'watch' ? 'Watch' : 'Listen')}
    </Button>
    {target !== 'cast' && cast}
  </>;
}
