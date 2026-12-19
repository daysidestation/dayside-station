import Button from "../../../../../../frontend/src/lib/ui/Button.jsx";
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  IconBook2,
  IconArrowLeft,
  IconArrowRight,
  IconClock,
  IconVolume,
  IconPlayerPlay,
} from '@tabler/icons-react';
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
// Where in the workbook, as printed, e.g. "Workbook p.17 · Exercise 1 · Question (2)".
export const where = ({ book, page, exercise, part }, withPart = true) =>
  `${book} p.${page} · Exercise ${exercise}` + (withPart && part != null ? ` · Question (${part})` : '');
const doing = {
  write: 'write the missing words in the blank.',
  personal: 'write your own answer in the blank.',
  oral: 'say it aloud.',
  draw: 'draw it in your book.',
  mark: 'mark your answer in your book.',
  match: 'match them in your book.',
  count: 'count the words.',
};
function Where({ view }) {
  const { location, stage, paper } = view;
  if (!location || ['teach', 'inventory'].includes(stage)) return null;
  const task =
    stage === 'transfer'
      ? 'now copy this into your book.'
      : stage === 'target'
        ? (doing[paper] ?? doing.write)
        : 'answer here first, then copy it into your book.';
  return (
    <p className="gl-where">
      <strong>{where(location)}</strong>: {task}
    </p>
  );
}
function Teach({ view, can, send, listen }) {
  const t = view.teach;
  const clips = (i) => (view.audio ?? []).filter((a) => a.example === i);
  return (
    <>
      {t.rule && <p className="gl-rule">{t.rule}</p>}
      {t.explain && <p>{t.explain}</p>}
      {t.examples.length > 0 && (
        <ul className="gl-examples">
          {t.examples.map((x, i) => (
            <li key={i}>
              <div>
                <b lang="ko">{x.ko}</b>
                <span>{x.gloss}</span>
              </div>
              {clips(i).map((c) => (
                <Button
                  bare
                  key={c.handle}
                  aria-label={c.lang === 'ko' ? 'Hear in Korean: ' + x.ko : 'Hear in English: ' + x.gloss}
                  disabled={!can('play')}
                  onClick={() => listen([c])}
                >
                  <IconVolume />
                  {c.lang === 'ko' ? 'Korean' : 'English'}
                </Button>
              ))}
            </li>
          ))}
        </ul>
      )}
      {t.next && (
        <p className="gl-where">
          <strong>Next:</strong> open your {t.next.book} to page {t.next.page}, exercise {t.next.exercise}.
        </p>
      )}
      <Button bare className="primary" disabled={!can('continue')} onClick={() => send('continue')}>
        Got it — let’s practise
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
    view.stage === 'teach'
      ? 'Learn: ' + view.teach.title
      : (topic.title?.(view) ??
        (transfer ? (instructions[view.paper] ?? 'Write this in your book') : titles[view.stage]));
  return (
    <>
      <article>
        <h2 tabIndex={-1}>{title}</h2>
        {props.blocked && (
          <Button bare className="primary gl-listen" onClick={props.narrate}>
            <IconPlayerPlay />
            Listen
          </Button>
        )}
        <Where view={view} />
        {view.stage === 'teach' ? (
          <Teach {...props} />
        ) : view.stage === 'inventory' ? (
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
      {view.stage !== 'teach' && <TutorControls {...props} />}
      <footer>
        {can('pageDone') && (
          <Button bare onClick={() => send('pageDone')}>
            I already filled in this page
          </Button>
        )}
        {can('skip') && <Button bare onClick={() => send('skip')}>Skip this one</Button>}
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
  const activeType = useRef();
  const narrated = useRef();
  const [blocked, setBlocked] = useState(false);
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
    if (active.current) {
      // A learner action wins over narration that is still loading.
      if (activeType.current !== 'play' || event.type === 'play') return;
      active.current.abort();
      active.current = null;
    }
    capture.current?.();
    const controller = (active.current = new AbortController());
    activeType.current = event.type;
    const { signal } = controller;
    if (!['read', 'play'].includes(event.type)) setBusy(true);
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
      sound.play().catch((error) => {
        // Kiosk browsers block sound until a tap: offer one Listen button.
        if (error?.name === 'NotAllowedError') {
          if (player.current === sound) setBlocked(true);
        } else unavailable();
      });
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
  const narration = (view?.audio ?? []).filter((a) => a.narrate);
  const narrate = () => {
    setBlocked(false);
    if (narration.length) listen(narration);
  };
  // The tutor speaks on arrival at each new screen: what to learn, or where to write.
  const scene =
    view &&
    JSON.stringify([view.sittingId, view.stage, view.location, view.prompt, view.teach?.skill, view.text]);
  useEffect(() => {
    if (!scene || narrated.current === scene) return;
    narrated.current = scene;
    setBlocked(false);
    if (narration.length && view.allowed.includes('play') && !view.restrictions?.progression)
      listen(narration);
  }, [scene]);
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
                  narrate,
                  blocked,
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
