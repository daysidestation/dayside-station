import Button from "../../../../../../frontend/src/lib/ui/Button.jsx";
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { IconBook2, IconArrowLeft, IconArrowRight, IconClock } from '@tabler/icons-react';
import { registry as standard, resolve } from './registry.js';
import { guidedLessonClient } from './client.js';
import TutorControls from './TutorControls.jsx';
import './GuidedLesson.scss';

function Inventory({ view, can, send }) {
  const [parts, set] = useState([]);
  const all = view.parts.map((_, i) => i + 1);
  return (
    <>
      <p>Choose the parts you’ve already finished in your book.</p>
      <div className="gl-row">
        <Button bare onClick={() => set(all)}>All</Button>
        {view.parts.map((label, i) => (
          <Button bare
            key={i}
            aria-pressed={parts.includes(i + 1)}
            onClick={() => set(parts.includes(i + 1) ? parts.filter((p) => p !== i + 1) : [...parts, i + 1])}
          >
            Part {label}
          </Button>
        ))}
        <Button bare onClick={() => set([])}>None</Button>
      </div>
      <Button bare className="primary" disabled={!can('inventory')} onClick={() => send('inventory', parts)}>
        Continue
        <IconArrowRight />
      </Button>
    </>
  );
}
const titles = {
  inventory: 'What’s already done?',
  target: 'Fill in the blank',
  checkpoint: 'Check the rule',
  guided: 'Try a similar one',
  meaning: 'Is this what you meant?',
  check: 'Let’s check one',
  practice: 'Quick practice',
};
const instructions = {
  oral: 'Say it aloud',
  draw: 'Draw in your book',
  match: 'Match in your book',
  mark: 'Mark your answer',
};
function Activity(props) {
  const { view, registry, can, send, topic } = props;
  const spec = view.response ?? { use: topic.defaultResponse };
  const Input = resolve(registry, spec);
  const AudioControl = resolve(registry, { use: 'audio@1' });
  const transfer = view.stage === 'transfer';
  const title =
    topic.title?.(view) ??
    (transfer ? (instructions[view.paper] ?? 'Write this in your book') : titles[view.stage]);
  return (
    <>
      <article>
        <h2 tabIndex={-1}>{title}</h2>
        {view.stage === 'inventory' ? (
          <Inventory {...props} />
        ) : !Input ? (
          <p>We couldn’t load this activity.</p>
        ) : transfer ? (
          <Input {...props} />
        ) : (
          <>
            {view.stage === 'meaning' && (
              <Button bare disabled={!can('confirm')} onClick={() => send('confirm')}>
                Yes, that’s my idea
              </Button>
            )}
            {spec.use === 'typed@1' ? (
              <Input {...props} />
            ) : (
              <topic.Prompt {...props} input={<Input {...spec.with} {...props} />} />
            )}
          </>
        )}
        {!!view.audio?.length && AudioControl && <AudioControl {...props} />}
      </article>
      <TutorControls {...props} />
      <footer>
        {can('defer') && (
          <Button bare onClick={() => send('defer')}>
            <IconClock />
            Come back later
          </Button>
        )}
        {can('help') && <Button bare onClick={() => send('help')}>Save for help</Button>}
      </footer>
    </>
  );
}

function Session({ sitting, dispatch, registry = standard, learnerId, courseId, grant, onExit, onComplete }) {
  const client = useMemo(
    () => guidedLessonClient({ learnerId, courseId, grant }),
    [learnerId, courseId, grant],
  );
  const [view, setView] = useState(sitting);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const root = useRef();
  const capture = useRef();
  const active = useRef();
  const player = useRef();
  const stopPlayback = () => {
    player.current?.pause();
    player.current = null;
  };
  function interrupt() {
    capture.current?.();
    stopPlayback();
    active.current?.abort();
    active.current = null;
    setBusy(false);
  }
  async function run(event, playlist = []) {
    if (active.current) return;
    capture.current?.();
    const controller = (active.current = new AbortController());
    const { signal } = controller;
    if (event.type !== 'read') setBusy(true);
    stopPlayback();
    setNotice('');
    setFailure(null);
    try {
      const next =
        event.type === 'open'
          ? await client.open(signal)
          : event.type === 'read'
            ? await client.read(signal)
            : await (dispatch ?? client.dispatch)(event, signal);
      if (
        signal.aborted ||
        next.generation < view?.generation ||
        (next.sittingId === view?.sittingId && next.revision < view?.revision)
      )
        return;
      const { clip, ...result } = next;
      const changed = view && next.generation !== view.generation;
      if (changed) delete result.reply;
      setView(result);
      if (event.type === 'close') return onExit?.();
      if (event.type !== 'play' || changed || !next.allowed.includes('play')) return;
      if (!clip) {
        setNotice('Audio unavailable. You can keep reading.');
        return;
      }
      const sound = (player.current = new Audio('data:' + clip.contentType + ';base64,' + clip.audio));
      sound.onended = () => {
        if (player.current === sound && playlist.length) listen(playlist);
      };
      const unavailable = () => {
        if (player.current === sound) setNotice('Audio unavailable. You can keep reading.');
      };
      sound.onerror = unavailable;
      sound.play().catch(unavailable);
    } catch (error) {
      if (!signal.aborted) setFailure(error.status === 409 ? { type: 'open' } : event);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  function send(type, value, audio, playlist) {
    if (type !== 'close' && !view.allowed.includes(type)) return;
    const { sittingId, revision, target } = view;
    run(
      {
        type,
        value,
        audio,
        sittingId,
        revision,
        target,
        key:
          crypto.randomUUID?.() ??
          Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(
            '',
          ),
      },
      playlist,
    );
  }
  const listen = ([clip, ...rest]) => send('play', clip.handle, undefined, rest);
  useEffect(() => {
    if (!sitting) run({ type: 'open' });
    function visibility() {
      if (document.hidden) interrupt();
      else if (!sitting) run({ type: 'open' });
    }
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      interrupt();
    };
  }, []);
  useEffect(() => {
    if (!view || (!view.restrictions?.free && !view.restrictions?.progression) || failure || dispatch) return;
    const timer = setInterval(() => {
      if (!document.hidden) run({ type: 'read' });
    }, 1500);
    return () => clearInterval(timer);
  }, [view, failure, dispatch]);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const resize = () => {
      if (!viewport) return;
      root.current.style.maxHeight = viewport.height + 'px';
      root.current.querySelector('input:focus')?.scrollIntoView?.({ block: 'center' });
    };
    resize();
    viewport?.addEventListener('resize', resize);
    return () => viewport?.removeEventListener('resize', resize);
  }, []);
  useLayoutEffect(() => {
    if (!root.current.contains(document.activeElement)) root.current.querySelector('h2')?.focus();
  }, [view?.revision, view?.stage]);
  const { location, progress, stage, topic } = view ?? {};
  function exit() {
    interrupt();
    if (!view || view.restrictions?.progression || failure || stage === 'closed') onExit?.();
    else send('close');
  }
  const can = (type) => view.allowed.includes(type);
  return (
    <section ref={root} className="guided-lesson">
      <div className="gl-wrap">
        <header>
          {onExit && stage !== 'done' && (
            <Button bare aria-label="Save and exit" onClick={exit}>
              <IconArrowLeft />
            </Button>
          )}
          <IconBook2 className="gl-book" />
          <div>
            <strong>{location ? location.book + ' • ' + location.page : 'Guided lesson'}</strong>
            {location && (
              <div>
                Exercise {location.exercise}
                {stage !== 'inventory' && location.part != null && ' · Part ' + location.part}
              </div>
            )}
          </div>
          {progress && (
            <div className="gl-progress">
              {progress.index} of {progress.total}
              <progress aria-label="Exercise progress" value={progress.index} max={progress.total} />
            </div>
          )}
        </header>
        <div role="status">
          {notice}
          {busy && !view && 'Opening lesson…'}
        </div>
        {failure && (
          <div role="alert">
            We couldn’t connect. <Button bare onClick={() => run(failure)}>Try again</Button>
          </div>
        )}
        {view && (
          <fieldset disabled={busy || !!failure || view.restrictions?.progression} aria-busy={busy}>
            {['done', 'closed'].includes(stage) ? (
              <article>
                <h2 tabIndex={-1}>{stage === 'done' ? 'All set for today' : 'Your place is saved'}</h2>
                <Button bare
                  className="primary"
                  onClick={() => (stage === 'done' ? (onComplete ?? onExit) : onExit)?.()}
                >
                  Done
                </Button>
              </article>
            ) : registry.topics[topic]?.Prompt ? (
              <Activity
                // The server rotates target and revision on hints as well as answers.
                key={JSON.stringify([
                  view.sittingId,
                  view.generation,
                  topic,
                  stage,
                  location,
                  view.prompt,
                  view.parts,
                ])}
                {...{
                  view,
                  can,
                  send,
                  listen,
                  stopPlayback,
                  capture,
                  registry,
                  topic: registry.topics[topic],
                }}
              />
            ) : (
              <p>This lesson is unavailable.</p>
            )}
          </fieldset>
        )}
      </div>
    </section>
  );
}
export default function GuidedLesson(props) {
  const { sitting: s, learnerId, courseId, grant } = props;
  return (
    <Session
      key={JSON.stringify([learnerId, courseId, grant, s?.sittingId, s?.revision, s?.generation])}
      {...props}
    />
  );
}
