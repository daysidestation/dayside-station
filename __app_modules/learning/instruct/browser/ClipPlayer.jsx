import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/lib/ui';

export function ClipPlayer({ args, preview = false }) {
  const { resource, start, end, mix, speed, loop } = args;
  const video = useRef();
  const [state, setState] = useState('Loading');
  function play() {
    const media = video.current;
    if (media.ended || state === 'Ended') media.currentTime = start;
    media.play().catch(() => { if (media === video.current && !media.error) setState('Paused'); });
  }
  function ready() {
    const media = video.current;
    if (media.duration <= start || end > media.duration + 0.5) return setState('Unavailable');
    media.playbackRate = speed;
    media.volume = mix === 'quiet' ? 0.25 : 1;
    media.muted = mix === 'muted';
    media.currentTime = start;
    play();
  }
  function boundary() {
    const media = video.current;
    if (!media || media.seeking || (!media.ended && !(media.currentTime >= end))) return;
    if (loop) {
      media.currentTime = start;
      if (media.paused) play();
    } else {
      media.pause();
      setState('Ended');
    }
  }
  useLayoutEffect(() => {
    const media = video.current;
    let frame;
    function tick() {
      if (!media.paused) boundary();
      frame = requestAnimationFrame(tick);
    }
    if (end !== undefined) frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      if (!media.paused) media.pause();
    };
  }, []);
  return <div className="instruct-video">
    <video ref={video} aria-label={preview ? 'Private preview' : 'Presented clip'}
      playsInline muted={mix === 'muted'} src={'/api/v1/instruct/library/clip?' + new URLSearchParams({ id: resource.id, revision: resource.revision })}
      onLoadedMetadata={ready} onTimeUpdate={boundary} onEnded={boundary}
      onPlaying={() => setState('Playing')} onWaiting={() => setState('Buffering')}
      onPause={() => setState(current => current === 'Ended' ? current : 'Paused')}
      onError={() => setState('Unavailable')} />
    {state === 'Unavailable' ? <p role="alert">Clip unavailable. Your activity is still open.</p>
      : <div className="instruct-line">
        <span role="status">{state} · {start}–{end ?? 'end'} s · {speed}× · {mix}{loop && ' · repeating'}</span>
        <Button density="compact" variant="secondary" disabled={state === 'Loading'}
          onClick={() => state === 'Playing' ? video.current.pause() : play()}>
          {state === 'Playing' ? 'Pause clip' : state === 'Ended' ? 'Replay clip' : 'Play clip'}
        </Button>
      </div>}
  </div>;
}

// Re-resolve the pinned revision before opening private media. This is a
// Library read only. There is no lesson command or presentation handle.
export function PrivatePreview({ args, findClips }) {
  const [status, setStatus] = useState('Checking clip…');
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { id, revision } = args.resource;
    const unavailable = 'Clip unavailable or changed. Choose it again in Library.';
    findClips(id.slice(6), controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setStatus(result?.clips?.some(row => row.id === id && row.revision === revision) ? '' : unavailable);
      }
    }).catch(() => { if (!controller.signal.aborted) setStatus(unavailable); });
    return () => controller.abort();
  }, [args.resource.id, args.resource.revision, findClips]);
  return status ? <p role="status">{status}</p> : <ClipPlayer key={args.resource.revision} args={args} preview />;
}
