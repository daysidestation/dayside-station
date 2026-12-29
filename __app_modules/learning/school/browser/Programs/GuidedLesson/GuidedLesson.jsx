import Button from "../../../../../../frontend/src/lib/ui/Button.jsx";
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  IconBook2,
  IconArrowLeft,
  IconArrowRight,
  IconClock,
  IconVolume,
  IconPlayerPlay,
  IconCheck,
} from '@tabler/icons-react';
import { registry as standard, resolve } from './registry.js';
import { guidedLessonClient } from './client.js';
import TutorControls from './TutorControls.jsx';
import { wordsOf } from './ui.js';
import { useOwnExit } from '../../useOwnExit.js';
import './GuidedLesson.scss';

// The page as printed: one row per exercise, one button per question number.
// Tapping an exercise name ticks or clears its whole row.
function PageGrid({ items, ticked, setTicked, say }) {
  const rows = [...new Set(items.map((i) => i.exercise))];
  const flip = (keys, on) =>
    setTicked((t) => (on ? [...new Set([...t, ...keys])] : t.filter((k) => !keys.includes(k))));
  return (
    <div className="gl-grid">
      {rows.map((ex) => {
        const row = items.filter((i) => i.exercise === ex);
        const keys = row.map((i) => i.key);
        const full = keys.every((k) => ticked.includes(k));
        return (
          <div key={ex ?? 'all'} className="gl-grid-row">
            <Button bare className="gl-grid-ex" aria-pressed={full} onClick={() => flip(keys, !full)}>
              {ex != null ? say('screen', 'gridExercise', { exercise: ex }) : say('screen', 'questions')}
            </Button>
            <div className="gl-grid-qs">
              {row.map((i) => {
                const on = ticked.includes(i.key);
                return (
                  <Button bare
                    key={i.key}
                    aria-pressed={on}
                    aria-label={say('screen', 'gridQuestion', {
                      exercise: i.exercise,
                      part: i.part,
                      state: say('screen', on ? 'gridDone' : 'gridNotDone'),
                    })}
                    onClick={() => flip([i.key], !on)}
                  >
                    ({i.part ?? '•'}) {on && <IconCheck />}
                  </Button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Inventory({ view, can, send, say }) {
  const [parts, set] = useState([]);
  const items = (view.items ?? view.parts.map((part) => ({ part }))).map((i, n) => ({ ...i, key: n + 1 }));
  const left = items.length - parts.length;
  return (
    <>
      <p>{view.question}</p>
      <p className="gl-hint">{say('screen', 'inventoryHint')}</p>
      <PageGrid items={items} ticked={parts} setTicked={set} say={say} />
      <Button bare className="primary" disabled={!can('inventory')} onClick={() => send('inventory', parts)}>
        {parts.length === 0
          ? say('screen', 'inventoryNone')
          : left === 0
            ? say('screen', 'inventoryAll')
            : say('screen', 'inventoryLeft', { left })}
        <IconArrowRight />
      </Button>
    </>
  );
}
// After a report: what he says he wrote is trusted. Proving one is optional
// and earns a star; No thanks goes on to what he has not done.
function OfferCheck({ view, can, send, say }) {
  return (
    <>
      <p>{view.offer?.question}</p>
      <div className="gl-row">
        <Button bare className="primary" disabled={!can('prove')} onClick={() => send('prove')}>
          {say('screen', 'prove')}
        </Button>
        <Button bare disabled={!can('decline')} onClick={() => send('decline')}>
          {say('screen', 'noThanks')}
          <IconArrowRight />
        </Button>
      </div>
    </>
  );
}
// Where in the workbook, as printed, e.g. "Workbook p.17 · Exercise 1 · Question (2)".
export const where = (say, { book, page, exercise, part }, withPart = true) =>
  say('screen', 'where', { book, page, exercise }) +
  (withPart && part != null ? say('screen', 'wherePart', { part }) : '');
function Where({ view, say }) {
  const { location, stage, paper } = view;
  if (!location || ['teach', 'inventory', 'offerCheck'].includes(stage)) return null;
  const task =
    stage === 'transfer'
      ? say('doing', 'transfer')
      : stage === 'target'
        ? say('doing', view.ui?.doing?.[paper] ? paper : 'write')
        : say('doing', 'other');
  return (
    <p className="gl-where">
      <strong>{where(say, location)}</strong>: {task}
    </p>
  );
}
// The page's printed exercises: he can go straight to one he hasn't done.
function Exercises({ view, can, send, say }) {
  const list = view.exercises ?? [];
  if (list.length < 2 || !view.location) return null;
  return (
    <nav className="gl-exercises gl-row" aria-label={say('screen', 'exercisesNav')}>
      {list.map((e) => {
        const complete = e.done >= e.total;
        return (
          <Button bare
            key={e.exercise}
            aria-current={e.current ? 'step' : undefined}
            className={complete ? 'gl-complete' : undefined}
            disabled={e.current || complete || !can('goto')}
            onClick={() => send('goto', { book: view.location.book, page: view.location.page, exercise: e.exercise })}
          >
            {say('screen', 'exerciseButton', { exercise: e.exercise })}{' '}
            {complete ? <IconCheck /> : <small>{e.done}/{e.total}</small>}
          </Button>
        );
      })}
    </nav>
  );
}
// A printed passage, one line at a time: Korean large, its English under it.
function Reader({ view, can, listen, say }) {
  const lines = view.context ?? [];
  if (!lines.length) return null;
  const clips = (i) => (view.audio ?? []).filter((a) => a.line === i);
  return (
    <div className="gl-reader">
      <ol>
        {lines.map((line, i) => (
          <li key={i}>
            <div>
              {line.label ? (
                <b lang="ko">
                  <span className="gl-label">{line.label}</span> <span>{line.ko}</span>
                </b>
              ) : (
                <b lang="ko">{line.ko}</b>
              )}
              <span>{line.en}</span>
              {line.vocab && (
                <span className="gl-vocab">
                  {line.vocab.map((w) => (
                    <small key={w.ko}>
                      <span lang="ko">{w.ko}</span> {w.en}
                    </small>
                  ))}
                </span>
              )}
            </div>
            {clips(i).length > 0 && (
              <Button
                bare
                aria-label={say('screen', 'hearLine', { line: i + 1 })}
                disabled={!can('play')}
                onClick={() => listen(clips(i))}
              >
                <IconVolume />
              </Button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
// The page rail: every page of the books, grouped by lesson, in course order.
function Rail({ view, can, send, say }) {
  const pages = view.pages ?? [];
  const lessons = [...new Set(pages.map((p) => p.lessonId))];
  const unfinished = (p) => p.done < p.total;
  const at = pages.findIndex((p) => p.current);
  const go = (p) => send('goto', { book: p.book, page: p.page });
  const prev = at > 0 ? pages.slice(0, at).findLast(unfinished) : undefined;
  const next = pages.slice(at + 1).find(unfinished);
  return (
    <nav className="gl-rail" aria-label={say('screen', 'pagesNav')}>
      <div className="gl-row">
        <Button bare aria-label={say('screen', 'previousPage')} disabled={!prev || !can('goto')} onClick={() => go(prev)}>
          <IconArrowLeft />
        </Button>
        <Button bare aria-label={say('screen', 'nextPage')} disabled={!next || !can('goto')} onClick={() => go(next)}>
          <IconArrowRight />
        </Button>
      </div>
      {lessons.map((id) => {
        const mine = pages.filter((p) => p.lessonId === id);
        return (
          <section key={id}>
            {mine[0].lesson && <h3>{mine[0].lesson}</h3>}
            {[...new Set(mine.map((p) => p.book))].map((book) => (
              <div key={book}>
                <h4>{book}</h4>
                <ul>
                  {mine
                    .filter((p) => p.book === book)
                    .map((p) => {
                      const complete = !unfinished(p);
                      return (
                        <li key={p.page}>
                          <Button
                            bare
                            aria-current={p.current ? 'page' : undefined}
                            aria-label={say('screen', 'railPage', { book, page: p.page, done: p.done, total: p.total })}
                            className={complete ? 'gl-complete' : undefined}
                            disabled={complete || p.current || !can('goto')}
                            onClick={() => go(p)}
                          >
                            <span>p.{p.page}</span>
                            <small>{complete ? <IconCheck /> : p.done + '/' + p.total}</small>
                          </Button>
                        </li>
                      );
                    })}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </nav>
  );
}
function Teach({ view, can, send, listen, say }) {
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
                  aria-label={say('screen', 'hearIn', {
                    voice: view.voices?.[c.lang] ?? c.lang,
                    text: c.lang === 'en' ? x.gloss : x.ko,
                  })}
                  disabled={!can('play')}
                  onClick={() => listen([c])}
                >
                  <IconVolume />
                  {view.voices?.[c.lang] ?? c.lang}
                </Button>
              ))}
            </li>
          ))}
        </ul>
      )}
      {t.next && (
        <p className="gl-where">
          <strong>{say('screen', 'nextLabel')}</strong>{' '}
          {say('screen', 'nextPlace', { book: t.next.book, page: t.next.page, exercise: t.next.exercise })}
        </p>
      )}
      <Button bare className="primary" disabled={!can('continue')} onClick={() => send('continue')}>
        {say('screen', 'teachGo')}
        <IconArrowRight />
      </Button>
    </>
  );
}
// "I already filled in this page": he ticks every printed question on the
// page before the confirm button (at the bottom of the list) works.
function PageDone({ view, send, close, say }) {
  const items = (view.pageItems ?? []).filter((i) => !i.done).map((i) => ({ ...i, key: i.id }));
  const [ticked, setTicked] = useState([]);
  const all = items.length > 0 && items.every((i) => ticked.includes(i.id));
  const where = view.location
    ? say('screen', 'pageWhere', { book: view.location.book, page: view.location.page })
    : say('screen', 'thisPage');
  return (
    <section className="gl-pagedone" aria-label={say('screen', 'pageDoneLabel')}>
      <h3>{say('screen', 'pageDoneQuestion', { where })}</h3>
      <PageGrid items={items} ticked={ticked} setTicked={setTicked} say={say} />
      <div className="gl-row">
        <Button bare onClick={close}>{say('screen', 'notYet')}</Button>
        <Button className="primary" disabled={!ticked.length}
          onClick={() => send('pageDone', all ? undefined : { ids: ticked })}
        >
          {all
            ? say('screen', 'pageAll', { where })
            : ticked.length
              ? say('screen', 'pageMark', { count: ticked.length })
              : say('screen', 'pageTap')}
        </Button>
      </div>
    </section>
  );
}
function Activity(props) {
  const { view, registry, can, send, topic, say } = props;
  const spec = view.response ?? { use: topic.defaultResponse };
  const Input = resolve(registry, spec);
  const AudioControl = resolve(registry, { use: 'audio@1' });
  const [checking, setChecking] = useState(false);
  const pageKey = view.location ? view.location.book + view.location.page : '';
  useEffect(() => setChecking(false), [pageKey]);
  const transfer = view.stage === 'transfer';
  // A topic may name its own heading (a non-language topic's own task).
  const title =
    view.stage === 'teach'
      ? say('titles', 'teach', { title: view.teach.title })
      : (topic.title?.(view) ??
        (view.paper === 'count' && view.stage === 'target'
          ? say('titles', 'count')
          : transfer
            ? say('papers', view.ui?.papers?.[view.paper] ? view.paper : 'other')
            : view.proof
              ? say('titles', 'proof')
              : say('titles', view.stage)));
  return (
    <>
      <article>
        <h2 tabIndex={-1}>{title}</h2>
        {props.blocked && (
          <Button bare className="primary gl-listen" onClick={props.narrate}>
            <IconPlayerPlay />
            {say('screen', 'listen')}
          </Button>
        )}
        <Where view={view} say={say} />
        {view.audioMissing && (
          <p role="note" className="gl-audio-missing">
            {view.audioMissing.note}
          </p>
        )}
        {view.stage !== 'inventory' && !checking && <Exercises view={view} can={can} send={send} say={say} />}
        {view.stage === 'teach' ? (
          <Teach {...props} />
        ) : view.stage === 'inventory' ? (
          <Inventory {...props} />
        ) : view.stage === 'offerCheck' ? (
          <OfferCheck {...props} />
        ) : !Input ? (
          <p>{say('screen', 'loadFailed')}</p>
        ) : transfer ? (
          <Input {...props} />
        ) : (
          <>
            <Reader {...props} />
            {view.stage === 'meaning' && (
              <Button bare disabled={!can('confirm')} onClick={() => send('confirm')}>
                {say('screen', 'meaningYes')}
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
      {!['teach', 'offerCheck'].includes(view.stage) && <TutorControls {...props} />}
      <footer>
        {can('pageDone') && !checking && view.stage !== 'inventory' && (
          <Button bare onClick={() => setChecking(true)}>
            {say('screen', 'pageDoneOpen')}
          </Button>
        )}
        {view.proof && can('decline') && (
          <Button bare onClick={() => send('decline')}>
            {say('screen', 'noThanks')}
          </Button>
        )}
        {can('skip') && (
          <Button bare onClick={() => send('skip')}>
            {say('screen', 'skip')}
          </Button>
        )}
        {can('defer') && (
          <Button bare onClick={() => send('defer')}>
            <IconClock />
            {say('screen', 'later')}
          </Button>
        )}
        {can('help') && (
          <Button bare onClick={() => send('help')}>
            {say('screen', 'saveForHelp')}
          </Button>
        )}
      </footer>
      {checking && can('pageDone') && (
        <PageDone view={view} send={send} say={say} close={() => setChecking(false)} />
      )}
    </>
  );
}

function Session({ sitting, direct, dispatch, registry = standard, learnerId, courseId, grant, onExit, onComplete }) {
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
        setNotice(say('screen', 'audioUnavailable'));
        return;
      }
      const sound = (player.current = new Audio('data:' + clip.contentType + ';base64,' + clip.audio));
      sound.onended = () => {
        if (player.current === sound && playlist.length) listen(playlist);
      };
      const unavailable = () => {
        if (player.current === sound) setNotice(say('screen', 'audioUnavailable'));
      };
      sound.onerror = unavailable;
      sound.play().catch((error) => {
        // Kiosk browsers block sound until a tap: offer one Listen button.
        if (error?.name === 'NotAllowedError') {
          if (player.current === sound) setBlocked(true);
        } else unavailable();
      });
    } catch (error) {
      if (signal.aborted) return;
      // A stale sitting or revision (the server moved on: a changed time
      // limit, another tab) never strands him on the old page: reopen and
      // carry on. Only a failed reopen shows the failure screen.
      if (error.status === 409 && event.type !== 'open') {
        if (event.type === 'close') return onExit?.();
        try {
          const { clip, ...fresh } = await client.open(signal);
          if (!signal.aborted) setView(fresh);
          return;
        } catch {
          if (signal.aborted) return;
        }
      }
      setFailure(error.status === 409 ? { type: 'open' } : event);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  function send(type, value, audio, playlist) {
    if (type !== 'close' && !view.allowed.includes(type)) return;
    // The live host supplies each acknowledged sitting. Keep the local
    // input mounted while a reference is open and never open a second client.
    if (direct) return direct({ type: 'guided', operation: type, value });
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
    if (!view || (!view.restrictions?.free && !view.restrictions?.progression) || failure || dispatch || direct) return;
    const timer = setInterval(() => {
      if (!document.hidden) run({ type: 'read' });
    }, 1500);
    return () => clearInterval(timer);
  }, [view, failure, dispatch, direct]);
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
  // The lesson shows its own way out (the back arrow, which asks first), so the
  // locked shell must not also draw its corner Done that leaves at one touch.
  useOwnExit(Boolean(onExit));
  const [leaving, setLeaving] = useState(false);
  function exit() {
    setLeaving(false);
    interrupt();
    if (!view || view.restrictions?.progression || failure || stage === 'closed') onExit?.();
    else send('close');
  }
  const can = (type) => view.allowed.includes(type);
  // The screen's words, from the view (ui.js holds English only for the lines
  // shown before the first view arrives, when there is no course copy yet).
  const say = wordsOf(view);
  return (
    <section ref={root} className={'guided-lesson' + (view?.pages?.length ? ' gl-with-rail' : '')}>
      {view?.pages?.length > 0 && (
        <Rail view={view} can={can} send={send} say={say} />
      )}
      <div className="gl-wrap">
        <header>
          {onExit && stage !== 'done' && (
            <Button
              bare
              aria-label={say('screen', 'saveExit')}
              onClick={() => (stage === 'closed' || !view ? exit() : setLeaving(true))}
            >
              <IconArrowLeft />
            </Button>
          )}
          <IconBook2 className="gl-book" />
          <div>
            <strong>
              {location
                ? where(say, location, !['inventory', 'teach', 'offerCheck'].includes(stage))
                : say('screen', 'lessonTitle')}
            </strong>
            {location && view.page && (
              <div>
                {say('screen', 'headerPage', {
                  book: location.book,
                  page: location.page,
                  done: view.page.done,
                  total: view.page.total,
                })}
              </div>
            )}
          </div>
          {/* The day's time limit, once it is near: never a surprise stop. */}
          {view?.timeLeftMin > 0 && view.timeLeftMin <= 10 && !['done', 'closed'].includes(stage) && (
            <div className="gl-time-left">{view.timeLeft}</div>
          )}
          {progress && !['inventory', 'teach', 'offerCheck'].includes(stage) && (
            <div className="gl-progress">
              {say('screen', 'questionOf', { index: progress.index, total: progress.total })}
              <progress aria-label={say('screen', 'progressLabel')} value={progress.index} max={progress.total} />
            </div>
          )}
        </header>
        {leaving && (
          <div className="gl-leave" role="alertdialog" aria-label={say('screen', 'leaveLabel')}>
            <p>{say('screen', 'leaveText')}</p>
            <div className="gl-row">
              <Button bare className="primary" onClick={() => setLeaving(false)}>
                {say('screen', 'keepWorking')}
              </Button>
              <Button bare onClick={exit}>
                {say('screen', 'leave')}
              </Button>
            </div>
          </div>
        )}
        <div role="status">
          {view?.notice && <p className="gl-notice">{view.notice}</p>}
          {notice}
          {busy && !view && say('screen', 'opening')}
        </div>
        {failure && (
          <div role="alert">
            {say('screen', 'connectFailed')}{' '}
            <Button bare onClick={() => run(failure)}>
              {say('screen', 'tryAgain')}
            </Button>
          </div>
        )}
        {view && (
          <fieldset disabled={busy || !!failure || view.restrictions?.progression} aria-busy={busy}>
            {['done', 'closed'].includes(stage) ? (
              <article>
                <h2 tabIndex={-1}>
                  {view.timeUp
                    ? view.timeUp
                    : stage === 'done'
                      ? say('screen', 'allSet')
                      : say('screen', 'placeSaved')}
                </h2>
                <Button bare
                  className="primary"
                  onClick={() => (stage === 'done' ? (onComplete ?? onExit) : onExit)?.()}
                >
                  {say('screen', 'done')}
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
                  say,
                  topic: registry.topics[topic],
                }}
              />
            ) : (
              <p>{say('screen', 'unavailable')}</p>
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
