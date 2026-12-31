import { useEffect, useRef } from 'react';
import { bindSource, guardedElementSink } from '../../../../../__capabilities/audio-mix/browser/public.js';
import { SharedPicture } from '../../../../../__capabilities/calling/browser/public.mjs';
import './sharedScreen.scss';

/** One end's view of a shared computer screen: the caller sees what is being shared, the other end sees it arrive. */
export function SharedScreen({ live }) {
  const { mine, stream, live: connected, verify } = live;
  const video = useRef(null);
  const sound = !mine && Boolean(stream?.getAudioTracks().length);
  useEffect(() => (sound
    ? bindSource(video.current, 'call.shared-screen', { channel: 'video', label: 'Shared screen', sink: guardedElementSink(video.current) })
    : undefined), [sound]);
  useEffect(() => {
    if (!mine) return;
    video.current.srcObject = stream;
  }, [mine, stream]);
  return <div className="shared-screen" data-mine={mine || undefined}>
    {mine ? <video ref={video} autoPlay muted playsInline aria-label="What you are sharing" />
      : <SharedPicture stream={stream} videoRef={video} onPicture={verify} />}
    <p role="status">{connected ? (mine ? 'They see this' : '') : 'Connecting the shared screen'}</p>
  </div>;
}
