import Button from "../../../../../../frontend/src/lib/ui/Button.jsx";
import { useState, useEffect, useRef } from 'react';
import { IconMicrophone, IconKeyboard, IconBulb } from '@tabler/icons-react';
import { TextEntry } from './modules.jsx';
import { wordsOf } from './ui.js';

function Talk({ send, stopPlayback, capture, say }) {
  const current = useRef();
  const [status, set] = useState('');
  function release(cancel = false) {
    const session = current.current;
    if (!session) return;
    if (cancel || !session.recorder) current.current = null;
    if (session.recorder && !session.ended) {
      session.ended = true;
      if (session.recorder.state !== 'inactive') session.recorder.stop();
      session.stop();
    }
    set('');
  }
  useEffect(() => {
    const cancel = () => release(true);
    capture.current = cancel;
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      capture.current = null;
      cancel();
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, []);
  async function start() {
    if (current.current) return;
    stopPlayback();
    const session = (current.current = {});
    set('pending');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      session.stop = () => stream.getTracks().forEach((t) => t.stop());
      if (session !== current.current) return session.stop();
      const recorder = (session.recorder = new MediaRecorder(stream));
      const data = [];
      recorder.ondataavailable = (e) => data.push(e.data);
      recorder.onstop = () => {
        session.stop();
        if (current.current !== session) return;
        if (!session.ended) {
          current.current = null;
          set('error');
          return;
        }
        const blob = new Blob(data);
        if (!blob.size || blob.size > 1125000) {
          current.current = null;
          set('error');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (current.current !== session) return;
          current.current = null;
          send('ask', undefined, reader.result.split(',')[1]);
        };
        reader.onerror = () => {
          if (current.current === session) {
            current.current = null;
            set('error');
          }
        };
        reader.readAsDataURL(blob);
      };
      recorder.start();
      set('active');
    } catch {
      session.stop?.();
      if (current.current === session) {
        current.current = null;
        set('error');
      }
    }
  }
  function press(e, fn) {
    if (e.key === 'Escape') release(true);
    if ([' ', 'Enter'].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) fn();
    }
  }
  return (
    <>
      <Button bare
        className="gl-mic"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          start();
        }}
        onPointerUp={() => release()}
        onPointerCancel={() => release(true)}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => press(e, start)}
        onKeyUp={(e) => press(e, () => release())}
        onBlur={() => release(true)}
      >
        <IconMicrophone />
        {say('screen', status === 'active' ? 'talkRelease' : status === 'pending' ? 'talkWait' : 'talkHold')}
      </Button>
      {status === 'error' && <p role="status">{say('screen', 'micUnavailable')}</p>}
    </>
  );
}
export default function TutorControls({ view, topic, send, can, stopPlayback, capture }) {
  const [typing, setTyping] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const say = wordsOf(view);
  // The hint button names the next rung of the help ladder: why, an example,
  // the answer. After the answer the server stops offering a hint.
  const actions = {
    hint: view.ui?.helpLabels?.[view.nextHelp] ? say('helpLabels', view.nextHelp) : say('screen', 'hint'),
    teach: say('screen', 'teachMe'),
  };
  if (!Object.keys(actions).some(can) && !can('ask')) return null;
  return (
    <aside>
      <Button bare aria-expanded={expanded} className="gl-title" onClick={() => setExpanded(!expanded)}>
        <IconBulb /> {say('screen', 'tutorTitle')} <span aria-hidden>{expanded ? '−' : '+'}</span>
      </Button>
      {expanded && (
        <>
          <div aria-live="polite">
            {view.reply && <p>{view.reply}</p>}
            {view.structured && <p>{say('screen', 'structured')}</p>}
            {topic.Feedback && <topic.Feedback view={view} />}
          </div>
          <div className="gl-row">
            {Object.entries(actions).map(
              ([type, label]) =>
                can(type) && (
                  <Button bare key={type} onClick={() => send(type)}>
                    {label}
                  </Button>
                ),
            )}
          </div>
          {can('ask') && (
            <div className="gl-row">
              <Button bare aria-expanded={typing} onClick={() => setTyping(!typing)}>
                <IconKeyboard />
                {say('screen', 'askTyping')}
              </Button>
              <Talk send={send} capture={capture} stopPlayback={stopPlayback} say={say} />
              {typing && (
                <span className="gl-entry">
                  <TextEntry
                    topic={{ composing: topic.composing }}
                    label={say('screen', 'yourQuestion')}
                    focus
                    submit={(v) => send('ask', v)}
                    button={say('screen', 'ask')}
                  />
                </span>
              )}
            </div>
          )}
        </>
      )}
    </aside>
  );
}
