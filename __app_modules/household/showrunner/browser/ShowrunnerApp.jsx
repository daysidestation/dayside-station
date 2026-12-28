import { useEffect, useRef, useState } from 'react';
import { IconAlertTriangle, IconChevronLeft, IconDotsVertical, IconFlag, IconRefresh, IconWifiOff } from '@tabler/icons-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Showtime, tabs } from './Showtime.jsx';
import { AppChrome, AppThemeProvider, BootSurface, Button, Sheet } from '@/lib/ui';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { ActionButton, Reason } from './ActionButton.jsx';
import { NowNextBar } from './NowNextBar.jsx';
import { SceneControls, ScreenCards } from './scenes.jsx';
import { ConfirmSheet, ShowList } from './ShowList.jsx';
import logger from './showrunnerLogger.js';
import { useBodyTouch, useScreenOn } from './touch.js';
import { useShow } from './useShow.js';
import { RoomLine } from './RoomLine.jsx';
import { canStop, roomWords, roomsOf, sceneStartState } from './words.js';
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

function SceneStrip({ live, viewedId, onLook }) {
  const { scenes, sceneId: liveId } = live;
  const viewedRef = useRef(null);
  useEffect(() => { viewedRef.current?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); }, [viewedId]);
  return <nav className="sr-strip" aria-label="Scenes">
    {scenes.map((scene, index) => <Button bare key={scene.id} ref={scene.id === viewedId ? viewedRef : null} className="sr-scene"
      data-live={scene.id === liveId || undefined} aria-current={scene.id === viewedId ? 'true' : undefined}
      onClick={() => onLook(scene.id)}>
      <span className="sr-scene__title"><span className="sr-scene__number">{index + 1}</span> {scene.title}</span>
      <span className="sr-scene__where">
        {scene.id === liveId && <span className="sr-scene__live"><span className="sr-dot" aria-hidden="true" />Live</span>}
        <span>{roomWords(live, roomsOf(live, scene)) || 'No screen'}</span>
      </span>
      {scene.id !== liveId && scene.state === 'broken' && <IconAlertTriangle className="sr-scene__problem" size={16} aria-label="Has a problem" />}
    </Button>)}
  </nav>;
}

function ShowMenu({ show }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(null); // 'restart' | 'end'
  const [failed, setFailed] = useState(false);
  const ask = what => { setOpen(false); setFailed(false); setAsking(what); };
  const { title, id } = show.live.show;
  return <>
    <Button bare className="sr-icon-button" aria-label="Show menu" onClick={() => setOpen(true)}><IconDotsVertical size={26} aria-hidden="true" /></Button>
    <Sheet open={open} onClose={() => setOpen(false)} title={title}>
      <div className="sr-sheet">
        <Button bare className="sr-button sr-button--row" disabled={show.offline} onClick={() => ask('restart')}><IconRefresh size={22} aria-hidden="true" />Start over</Button>
        <Button bare className="sr-button sr-button--row" disabled={show.offline} onClick={() => ask('end')}><IconFlag size={22} aria-hidden="true" />End show</Button>
        {failed && <Reason>The show did not end. Tap End show to try again.</Reason>}
      </div>
    </Sheet>
    <ConfirmSheet open={asking === 'restart'} title="Start over?" confirm="Start over" message={`${title} goes back to the beginning, and every check mark is cleared.`}
      onClose={() => setAsking(null)} onConfirm={() => show.openShow(id, { restart: true })} />
    <ConfirmSheet open={asking === 'end'} title="End the show?" confirm="End show" message="Every screen goes back to its own menu, and what is on stops."
      onClose={() => setAsking(null)} onConfirm={async () => { if (!await show.endShow()) { setFailed(true); setOpen(true); } }} />
  </>;
}

function RunningShow({ show, onBrowse }) {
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

  const startState = scene && sceneStartState({ live, taps, sceneId: scene.id });
  const problems = (live.problems ?? []).filter(problem => (!problem.scene || problem.scene === scene?.id) && !problem.trigger);
  const liveScene = scenes[liveIndex];
  // What the live scene's room has to say, and a room left behind that still has something on.
  const messages = isLive ? Object.entries(live.rooms ?? {})
    .filter(([id, item]) => item.message && (scene.rooms.includes(id) || canStop(item.now))).map(([, item]) => item.message) : [];

  return <div className="sr-show-page" data-offline={offline || undefined}>
    <header className="sr-head">
      <Button bare className="sr-icon-button" aria-label="All shows" onClick={onBrowse}><IconChevronLeft size={28} aria-hidden="true" /></Button>
      {offline
        ? <p className="sr-head__offline" role="alert"><IconWifiOff size={22} aria-hidden="true" />Can&apos;t reach home. Trying again.</p>
        : <h1>{live.show.title}</h1>}
      <ShowMenu show={show} />
    </header>
    <SceneStrip live={live} viewedId={scene?.id} onLook={look} />
    <main className="sr-body" ref={bodyRef} {...touch}>
      <div className="sr-body__scene" key={scene?.id} data-type={scene?.type} data-looking={!isLive || undefined}>
        {problems.map(problem => <Reason key={problem.message}>{problem.message}</Reason>)}
        {messages.map(message => <Reason key={message}>{message}</Reason>)}
        {scene && <RoomLine key={scene.id} scene={scene} live={live} isLive={isLive} disabled={offline} onPlace={rooms => show.startScene(scene.id, rooms)} />}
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
          {startState.status === 'idle' && <span className="sr-start__where">{scene.title}{scene.rooms.length ? `, ${roomWords(live, roomsOf(live, scene))}` : ''}</span>}
        </ActionButton>
        {startState.status === 'failed' && <Reason>{startState.reason}</Reason>}
      </div>}
      {scene && isLive && <ScreenCards scene={scene} live={live} taps={taps} show={show} enabled={!offline} />}
      <NowNextBar show={show} viewed={scene} />
    </div>
  </div>;
}

function Page() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const legacy = pathname.replace(/\/$/, '') === '/showrunner';
  const requested = new URLSearchParams(search).get('tab');
  const tab = legacy ? 'shows' : tabs.find(item => item.id === requested)?.id ?? 'live';
  const show = useShow({ browsing: !legacy, tab });
  const { live, list, access, offline } = show;
  const running = live?.show && !show.choosing && !access;
  useDocumentTitle(running ? live.show.title : 'Dayside Showtime');
  useScreenOn(Boolean(running));
  if (running) return <RunningShow show={show} onBrowse={() => {
    show.choose(true);
    if (!legacy) navigate('/showtime?tab=shows', { replace: true });
  }} />;
  const frame = content => <AppChrome app="Showtime" width="compact" tabs={tabs} activeTab={tab}>{content}</AppChrome>;
  if (tab !== 'shows') return frame(<Showtime show={show} tab={tab} />);

  if (access === 'sign-in') return frame(<section className="sr-sign-in">
    <h2>Sign in to run the show</h2>
    <LoginScreen onLogin={show.signedIn} />
  </section>);
  if (access === 'not-allowed') return frame(<section className="sr-gate">
    <h2>Only an admin can run a show.</h2>
    <Button bare className="sr-button sr-button--primary" onClick={() => show.setAccess('sign-in')}>Sign in as an admin</Button>
  </section>);
  if (list || offline) return frame(<ShowList show={show} />);
  return frame(<BootSurface tone="app" />);
}

export default function ShowrunnerApp() {
  useEffect(() => {
    logger.info('showrunner.mount', {});
    return () => logger.info('showrunner.unmount', {});
  }, []);
  return <AppThemeProvider pack={PACK} forceColorScheme="dark" className="sr-app"><Page /></AppThemeProvider>;
}
