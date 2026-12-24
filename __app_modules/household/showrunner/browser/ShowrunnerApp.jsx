import { useEffect, useRef, useState } from 'react';
import { IconAlertTriangle, IconDotsVertical, IconRefresh, IconSwitchHorizontal, IconWifiOff } from '@tabler/icons-react';
import { AppThemeProvider, BootSurface, Button, Sheet } from '@/lib/ui';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { ActionButton, Reason } from './ActionButton.jsx';
import { NowNextBar } from './NowNextBar.jsx';
import { SceneControls } from './scenes.jsx';
import { ConfirmSheet, ShowList } from './ShowList.jsx';
import logger from './showrunnerLogger.js';
import { useBodyTouch, useScreenOn } from './touch.js';
import { useShow } from './useShow.js';
import { canStop, sceneStartState } from './words.js';
import './ShowrunnerApp.scss';

// Stage cue lights: amber is the next thing to tap, green is on a screen now, red did not work.
const PACK = Object.freeze({
  name: 'showrunner',
  character: 'A stage manager\'s desk in a dark room: one amber cue at a time.',
  primaryColor: 'yellow',
  accent: '#f4b942',
  colors: { background: '#0f1419', surface: '#1d252e', border: '#33404d', textHigh: '#f1f5f8', textMid: '#aebac7', textLow: '#8492a1' },
  status: { danger: '#ff8078', success: '#4cc961' },
});

function SceneStrip({ scenes, liveId, viewedId, onLook }) {
  const viewedRef = useRef(null);
  useEffect(() => { viewedRef.current?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); }, [viewedId]);
  return <nav className="sr-strip" aria-label="Scenes">
    {scenes.map((scene, index) => <Button bare key={scene.id} ref={scene.id === viewedId ? viewedRef : null} className="sr-scene"
      data-live={scene.id === liveId || undefined} aria-current={scene.id === viewedId ? 'true' : undefined}
      onClick={() => onLook(scene.id)}>
      <span className="sr-scene__title"><span className="sr-scene__number">{index + 1}</span> {scene.title}</span>
      {scene.id === liveId && <span className="sr-scene__live"><span className="sr-dot" aria-hidden="true" />Live</span>}
      {scene.id !== liveId && scene.state === 'broken' && <IconAlertTriangle className="sr-scene__problem" size={16} aria-label="Has a problem" />}
    </Button>)}
  </nav>;
}

function ShowMenu({ show }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const { title, id } = show.live.show;
  return <>
    <Button bare className="sr-icon-button" aria-label="Show menu" onClick={() => setOpen(true)}><IconDotsVertical size={26} aria-hidden="true" /></Button>
    <Sheet open={open} onClose={() => setOpen(false)} title={title}>
      <div className="sr-sheet">
        <Button bare className="sr-button sr-button--row" onClick={() => { setOpen(false); show.choose(true); }}><IconSwitchHorizontal size={22} aria-hidden="true" />Change show</Button>
        <Button bare className="sr-button sr-button--row" disabled={show.offline} onClick={() => { setOpen(false); setAsking(true); }}><IconRefresh size={22} aria-hidden="true" />Start over</Button>
      </div>
    </Sheet>
    <ConfirmSheet open={asking} title="Start over?" confirm="Start over" message={`${title} goes back to the beginning, and every check mark is cleared.`}
      onClose={() => setAsking(false)} onConfirm={() => show.openShow(id, { restart: true })} />
  </>;
}

function RunningShow({ show }) {
  const { live, taps, offline } = show;
  // null follows the live scene; an id is a scene being looked at.
  const [lookingAt, setLookingAt] = useState(null);
  const { scenes } = live;
  const liveIndex = scenes.findIndex(scene => scene.id === live.sceneId);
  const lookIndex = scenes.findIndex(scene => scene.id === lookingAt);
  const index = lookIndex >= 0 ? lookIndex : Math.max(0, liveIndex);
  const scene = scenes[index] ?? null;
  const isLive = Boolean(scene) && scene.id === live.sceneId;

  const look = id => {
    logger.debug('showrunner.look', { sceneId: id });
    setLookingAt(id === live.sceneId ? null : id);
  };
  const touch = useBodyTouch(direction => {
    const target = scenes[index + direction];
    if (target) look(target.id);
  });
  // The scene being looked at went live: follow it from here on.
  useEffect(() => { if (lookingAt && lookingAt === live.sceneId) setLookingAt(null); }, [lookingAt, live.sceneId]);
  const bodyRef = useRef(null);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [live.show.id]);

  const room = live.rooms?.[scene?.room];
  const startState = scene && sceneStartState({ live, taps, sceneId: scene.id });
  const problems = (live.problems ?? []).filter(problem => (!problem.scene || problem.scene === scene?.id) && !problem.trigger);
  const liveScene = scenes[liveIndex];
  // What the live scene's room has to say, and a room left behind that still has something on.
  const messages = isLive ? Object.entries(live.rooms ?? {})
    .filter(([id, item]) => item.message && (id === scene.room || canStop(item.now))).map(([, item]) => item.message) : [];

  return <div className="sr-show-page" data-offline={offline || undefined}>
    <header className="sr-head">
      {offline
        ? <p className="sr-head__offline" role="alert"><IconWifiOff size={22} aria-hidden="true" />Can&apos;t reach home. Trying again.</p>
        : <h1>{live.show.title}</h1>}
      <ShowMenu show={show} />
    </header>
    <SceneStrip scenes={scenes} liveId={live.sceneId} viewedId={scene?.id} onLook={look} />
    <main className="sr-body" ref={bodyRef} {...touch}>
      <div className="sr-body__scene" key={scene?.id} data-type={scene?.type} data-looking={!isLive || undefined}>
        {problems.map(problem => <Reason key={problem.message}>{problem.message}</Reason>)}
        {messages.map(message => <Reason key={message}>{message}</Reason>)}
        {scene ? <SceneControls scene={scene} live={live} taps={taps} show={show} enabled={isLive && !offline}
          said={problems.map(problem => problem.message)} />
          : <p className="sr-empty">This show has no scenes yet.</p>}
      </div>
    </main>
    <div className="sr-dock">
      {scene && !isLive && <div className="sr-start">
        <p>{liveScene ? <>Only looking. <b>{liveScene.title}</b> is still live.</> : 'The show has not started.'}</p>
        <ActionButton className="sr-button--big" primary label="Start scene" state={startState} showSuccess={false}
          disabled={offline} onPress={() => show.startScene(scene.id)}>
          {startState.status === 'idle' && <span className="sr-start__where">{scene.title}{room?.label ? `, ${room.label}` : ''}</span>}
        </ActionButton>
        {startState.status === 'failed' && <Reason>{startState.reason}</Reason>}
      </div>}
      <NowNextBar show={show} viewed={scene} />
    </div>
  </div>;
}

function Page() {
  const show = useShow();
  const { live, list, access, offline, opening } = show;
  useDocumentTitle(live?.show?.title ?? 'Showrunner');
  useScreenOn(Boolean(live?.show));

  if (access === 'sign-in') return <main className="sr-sign-in">
    <h1>Sign in to run the show</h1>
    <LoginScreen onLogin={show.signedIn} />
  </main>;
  if (access === 'not-a-parent') return <main className="sr-gate">
    <h1>Only a parent can run a show.</h1>
    <Button bare className="sr-button sr-button--primary" onClick={() => show.setAccess('sign-in')}>Sign in as a parent</Button>
  </main>;
  if (live?.show && !show.choosing) return <RunningShow show={show} />;
  if (list || show.choosing) {
    // Tonight's one show opens by itself; do not flash the list on the way.
    if (opening && !live?.show && list?.shows.length === 1) return <BootSurface tone="app" />;
    return <ShowList show={show} />;
  }
  if (offline) return <main className="sr-gate"><IconWifiOff size={40} aria-hidden="true" /><h1>Can&apos;t reach home. Trying again.</h1></main>;
  return <BootSurface tone="app" />;
}

export default function ShowrunnerApp() {
  useEffect(() => {
    logger.info('showrunner.mount', {});
    return () => logger.info('showrunner.unmount', {});
  }, []);
  return <AppThemeProvider pack={PACK} forceColorScheme="dark" className="sr-app"><Page /></AppThemeProvider>;
}
