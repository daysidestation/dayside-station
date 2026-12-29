import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/lib/ui';
import { subscribeToken } from '@/lib/auth.js';

function Remote({ track, label, audio = false }) {
  const element = useRef();
  const [blocked, setBlocked] = useState(false);
  function play() {
    const player = element.current;
    player.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
  }
  useLayoutEffect(() => {
    const player = element.current;
    player.srcObject = new MediaStream([track]);
    play();
    return () => { player.srcObject = null; };
  }, [track]);
  return <>
    {audio ? <audio ref={element} aria-label={label} /> : <video muted playsInline ref={element} aria-label={label} />}
    {blocked && <Button density="compact" onClick={play}>Play {label}</Button>}
  </>;
}

export function MediaControls({ api, token, host, onVoice, coach, canShare = true }) {
  const video = document.createElement('video');
  const target = 'playsInline' in video && 'srcObject' in video ? 'overlay' : 'voice';
  const call = api.useInstructionMedia({
    session: { token, open: api.mediaSocket, subscribe: subscribeToken }, grants: Boolean(token), target, canShare,
  });
  const { phase, role, name, message, pending, remote, voice, camera, screen, overlay, video: visual, voiceOnly, microphone } = call.state;
  const live = phase === 'connected';
  const guest = role === 'participant';
  useLayoutEffect(() => {
    onVoice?.(Boolean(voice || remote.voice));
    return () => onVoice?.(false);
  }, [onVoice, voice, remote.voice]);
  if (phase === 'ready' && guest && !message) return null;
  const controls = <section aria-label="Lesson call" className="instruct-call">
    {phase === 'ready' && !guest && <Button density="compact" variant="secondary" onClick={call.invite}>Invite to call</Button>}
    {phase === 'incoming' && <>
      <p role="status">Guest instructor {name} invites you to a call. Your microphone, camera and screen stay off until you choose.</p>
      <Button density="compact" onClick={call.accept}>Accept call</Button>
      <Button density="compact" variant="secondary" onClick={call.decline}>Decline call</Button>
    </>}
    {(live || phase === 'connecting' || phase === 'ringing') && <>
      <div className="instruct-line">
        <strong role="status">{guest ? 'Guest instructor ' + name + ' · ' : ''}
          {live ? 'Call connected' : phase === 'ringing' ? 'Waiting for an answer…' : 'Connecting call…'}</strong>
        <Button density="compact" variant="secondary" onClick={call.leave}>Leave call</Button>
      </div>
      {remote.voice && <Remote audio track={remote.voice} label="call audio" />}
      {(remote.screen || remote.camera) && <div className="instruct-call-picture">
        {remote.screen && <Remote track={remote.screen} label="shared screen" />}
        {remote.camera && <Remote track={remote.camera} label={coach ? 'coach camera' : 'call camera'} />}
      </div>}
      {live && <nav aria-label="My call devices">
        {microphone ? <Button density="compact" variant={voice ? 'primary' : 'secondary'} onClick={call.voice}>
          {voice ? 'Turn off microphone' : pending.voice ? 'Cancel microphone' : 'Turn on microphone'}</Button> : <span>Microphone off for this call.</span>}
        {overlay && visual && <>
          <Button density="compact" variant={camera ? 'primary' : 'secondary'} onClick={call.camera}>
            {camera ? 'Turn off camera' : pending.camera ? 'Cancel camera' : 'Turn on camera'}</Button>
          {canShare ? <Button density="compact" variant={screen ? 'primary' : 'secondary'} onClick={screen || pending.screen ? call.stopShare : call.share}>
            {screen ? 'Stop sharing' : pending.screen ? 'Cancel sharing' : 'Share screen'}</Button>
            : <span>Screen sharing is off for this clip.</span>}
        </>}
        {!overlay && <span>Voice only. Open this lesson on a second display for video.</span>}
        {overlay && voiceOnly && <span>Voice only for this call.</span>}
        {overlay && !voiceOnly && !visual && <span>Camera and screen sharing are off for this activity.</span>}
      </nav>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
  return host ? createPortal(controls, host) : controls;
}
