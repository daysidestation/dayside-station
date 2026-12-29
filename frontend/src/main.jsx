import { RouteActivity } from '../../__capabilities/screen-host/browser/publishers.mjs';
import { takeShareEntry } from './shareEntry.js';
import React, { useEffect } from 'react';
import {SupervisionHost} from '../../__app_modules/household/supervision/browser/index.js';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Outlet, useParams, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
// Shared utility classes (.tabular-nums …) — every route needs them, so they
// load here rather than from any one app's stylesheet.
import './styles/utilities.scss';
import { installRootTokens } from './lib/theme/installRootTokens.js';
import { createAppTheme } from './lib/theme/createAppTheme.js';
import PhoneServiceAuth from './modules/Auth/PhoneServiceAuth.jsx';
import { OfficeRedirect, TVRedirect, SchoolDeepLinkRedirect, TeacherNextRedirect } from './routeRedirects.jsx';
import { WebSocketProvider } from './contexts/WebSocketContext.jsx';
import { useViewportContent } from './lib/hooks/useViewportContent.js';
import { RouteLeaveGuard } from './lib/RouteLeaveGuard.jsx';
import { PublicAuthContext, SetupCheck } from './modules/Auth/PublicAuthContext.jsx';
import { FeaturePages } from './modules/Features/FeatureOff.jsx';
import { DemoDevices } from './modules/Admin/VirtualDevices/DemoDevices.jsx';
import AuthGate from './modules/Auth/AuthGate.jsx';
import { WordmarkHost, LoadingWordmark } from './lib/ui/chrome/WordmarkHost.jsx';
import { BootSurface } from './lib/ui/BootSurface.jsx';
import { isPairedScreen, startStation } from './modules/Station/stationSession.js';
import { getLogger } from './lib/logging/Logger.js';
import { inPreviewFrame, makeReadOnly } from '../../__capabilities/screen-host/browser/preview.mjs';
import { prefetchScreenConfig, screenIdFromPath } from './composition/screens/screenConfigPrefetch.js';
// A screen being set up shows only its code. It has no session yet, so nothing
// else on this page could load.
const pairing = /^\/pair\/*$/i.test(window.location.pathname);
// A paired screen signs itself in before the page asks for anything.
// A screen preview (a room's screen seen from a desktop browser) reads and never writes.
if (inPreviewFrame(window)) {
  makeReadOnly(window, { onBlocked: detail => getLogger().info('screen.preview.blocked', detail) });
}
const station = !pairing && isPairedScreen() ? startStation({ logger: getLogger() }) : null;
// Every route is its own chunk: a page downloads the app it shows, not all
// of them (the single bundle had grown past 11 MB). A long-lived tab whose
// chunk hashes rotate under it on a deploy is recovered by chunkReload.js.
const developmentRoute = element => import.meta.env.DEV ? element : <Blank />;
const PersonalSessions = React.lazy(async () => {
  const { default: Sessions, SessionRevocationProvider } = await import('./modules/Admin/Household/SessionsIndex.jsx');
  return { default: () => <SessionRevocationProvider><Sessions /></SessionRevocationProvider> };
});
const loadHomeApp = () => import("../../__app_modules/household/home/browser/kiosk.mjs");
const HomeApp = React.lazy(loadHomeApp);
const loadFinanceApp = () => import("../../__app_modules/money/finance/browser/kiosk.mjs");
const FinanceApp = React.lazy(loadFinanceApp);
const loadHealthApp = () => import("../../__app_modules/wellness/health/browser/kiosk.mjs");
const HealthApp = React.lazy(loadHealthApp);
const loadAutoApp = () => import("../../__app_modules/household/auto/browser/kiosk.mjs");
const AutoApp = React.lazy(loadAutoApp);
const loadLifeApp = () => import("../../__app_modules/personal/life/browser/kiosk.mjs");
const LifeApp = React.lazy(loadLifeApp);
const loadNotesApp = () => import("../../__app_modules/personal/notes/browser/NotesApp.jsx");
const loadStudyApp = () => import("../../__app_modules/learning/study/browser/StudyApp.jsx");
const NotesApp = React.lazy(loadNotesApp);
const StudyApp = React.lazy(loadStudyApp);
const loadShowrunnerApp = () => import("../../__app_modules/household/showrunner/browser/ShowrunnerApp.jsx");
const ShowrunnerApp = React.lazy(loadShowrunnerApp);
const loadFitnessApp = () => import("../../__app_modules/wellness/fitness/browser/kiosk.mjs");
const FitnessApp = React.lazy(loadFitnessApp);
const loadFeedApp = () => import("../../__app_modules/media/feed/browser/kiosk.mjs");
const FeedApp = React.lazy(loadFeedApp);
// One web game, full screen, outside Fitness (phones, TVs, browsers).
const loadGamePage = () => import("../../__app_modules/games/emulator/browser/standalone.mjs");
const GamePage = React.lazy(loadGamePage);
const loadTabletKidPage = () => import('./composition/tablet/KidPage.jsx');
const TabletKidPage = React.lazy(loadTabletKidPage);
const loadLauncherApp = () => import('./Apps/LauncherApp.jsx');
const LauncherApp = React.lazy(loadLauncherApp);
const loadAdminApp = () => import('./Apps/AdminApp.jsx');
const AdminApp = React.lazy(loadAdminApp);
const loadConnectApp = () => import("../../__app_modules/household/homeline/browser/kiosk.mjs");
const ConnectApp = React.lazy(loadConnectApp);
const loadMediaApp = () => import("../../__app_modules/media/media/browser/kiosk.mjs");
const MediaApp = React.lazy(loadMediaApp);
const loadShare = () => import('./composition/share.jsx');
const SharePage = React.lazy(loadShare);
const loadScreenShare = () => import("../../__app_modules/household/homeline/browser/screen-share.mjs");
const ScreenShare = React.lazy(loadScreenShare);
const loadLiveStreamApp = () => import("../../__app_modules/media/livestream/browser/kiosk.mjs");
const LiveStreamApp = React.lazy(loadLiveStreamApp);
const loadPianoApp = () => import('../../__app_modules/learning/piano/browser/kiosk.mjs');
const PianoApp = React.lazy(loadPianoApp);
// The phone's camera as a household barcode reader (POST /api/v1/scan/phone).
const loadScanPage = () => import('./modules/Scan/PhoneScanPage.jsx');
const PhoneScanPage = React.lazy(loadScanPage);
const loadAppContainer = () => import('./modules/AppContainer/AppContainer.jsx');
const AppContainer = React.lazy(loadAppContainer);
const Blank = React.lazy(() => import('./modules/Blank/Blank.jsx'));
const NotFound = React.lazy(() => import('./modules/NotFound/NotFound.jsx'));
const FilterPoc = React.lazy(() => import('../../__app_modules/media/media/browser/debug.mjs'));
const PairPage = React.lazy(() => import('./modules/Station/PairPage.jsx'));
const SetupPage = React.lazy(() => import('./modules/Auth/SetupPage.jsx'));
const InviteAccept = React.lazy(() => import('./modules/Auth/InviteAccept.jsx'));
const LessonPhone = React.lazy(() => import('./composition/participants/learning.jsx').then(m=>({default:m.LessonPhone})));
const PartyGamesHost = React.lazy(() => import("../../__app_modules/games/party-games/browser/host.mjs"));
const PartyGamesVerifier = React.lazy(() => import("../../__app_modules/games/party-games/browser/verifier.mjs"));
const loadScreenRenderer = () => import('./composition/screens/index.js');
const ScreenRenderer = React.lazy(() => loadScreenRenderer().then(module => ({ default: module.ScreenRenderer })));
// Start this page's chunk NOW, not once SetupCheck's auth request has
// answered and <Routes> first renders: the two then load side by side.
// React.lazy's later import() of the same module reuses this download.
const ROUTE_CHUNKS = [
  [/^\/health(\/|$)/, loadHealthApp], [/^\/fitness(\/|$)/, loadFitnessApp], [/^\/piano(\/|$)/, loadPianoApp],
  [/^\/screens?\//, loadScreenRenderer], [/^\/(budget|finances)$/, loadFinanceApp], [/^\/life(\/|$)/, loadLifeApp],
  [/^\/notes\/?$/, loadNotesApp], [/^\/auto(\/|$)/, loadAutoApp], [/^\/home$/, loadHomeApp], [/^\/media$/, loadMediaApp],
  [/^\/study\/?$/, loadStudyApp],
  [/^\/media\/channels\//, loadLiveStreamApp], [/^\/feed(\/|$)/, loadFeedApp], [/^\/(?:call$|connect(?:\/|$))/, loadConnectApp],
  [/^\/$/, loadLauncherApp], [/^\/admin(\/|$)/, loadAdminApp], [/^\/app\//, loadAppContainer], [/^\/games\/play\//, loadGamePage],
  [/^\/(?:showrunner|showtime)\/?$/, loadShowrunnerApp], [/^\/scan$/, loadScanPage], [/^\/share$/, loadShare],
  [/^\/share\/screen$/, loadScreenShare],
];
ROUTE_CHUNKS.find(([pattern]) => pattern.test(window.location.pathname))?.[1]().catch(() => { /* the route's own lazy import surfaces the failure (chunkReload.js) */ });
// A screen's config fetch starts here too, in parallel with the setup and
// supervision checks; ScreenRenderer takes it (useScreenConfig.js).
if (!station) prefetchScreenConfig(window.location.pathname);
// Lazy: the teacher console is a parent's phone surface — its module and
// styles must not ride in the bundle every kiosk loads.
const TeacherConsole = React.lazy(() => import("./composition/school/teacher.jsx"));
const GamingApp = React.lazy(() => import('./Apps/GamingApp.jsx'));
const GamePresentationHarness = React.lazy(() => import('./dev/GamePresentationHarness/GamePresentationHarness.jsx'));
const DsGallery = React.lazy(() => import('./dev/DsGallery/DsGallery.jsx'));
const DecoderSwatches = React.lazy(() => import('./dev/DecoderSwatches/DecoderSwatches.jsx'));
const TeacherConsoleRoute = () => (
  <React.Suspense fallback={<div />}> <RouteActivity appId="teacher"><TeacherConsole /></RouteActivity> </React.Suspense>
);
import { configurePlaybackLogger } from "../../__capabilities/playback/browser/contracts.mjs";
import { configureDaysideLogger, getDaysideLogger } from './lib/logging/singleton.js';
import { setupGlobalErrorHandlers } from './lib/logging/errorHandlers.js';
import { interceptConsole } from './lib/logging/consoleInterceptor.js';
import { installChunkReloadHandler } from './lib/chunkReload.js';

const getWebSocketUrl = () => {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  // With Vite proxy, WebSocket connects to same origin (proxy forwards /ws to backend)
  return `${protocol}//${window.location.host}/ws`;
};

// The design-system tokens on :root, before anything renders (see
// lib/theme/installRootTokens.js).
installRootTokens();

// Bootstrap DaysideLogger and expose a shared frontend logger
configureDaysideLogger({
  websocket: true,
  wsUrl: getWebSocketUrl(),
  context: {
    app: 'frontend'
  }
});
const frontendLogger = getDaysideLogger();
if (typeof window !== 'undefined') {
  window.DaysideLogger = frontendLogger;
}
frontendLogger.info('frontend-start', { path: window.location?.pathname });

// Auto-recover from stale lazy chunks after a deploy (registered before the
// logging error handlers so the reload wins the unhandledrejection race).
// Without this, a deploy that rotates asset hashes leaves any lazy import on a
// long-lived tab DOA in a blank Suspense. See lib/chunkReload.js.
installChunkReloadHandler();

// Set up global error handlers to capture uncaught errors and promise rejections
setupGlobalErrorHandlers();

// Intercept console methods to forward all console.log/warn/error calls to backend
interceptConsole({
  interceptLog: true,
  interceptInfo: true,
  interceptWarn: true,
  interceptError: true,
  interceptDebug: false // Off by default (too noisy)
});

// Enable playback logging via WebSocket
configurePlaybackLogger({
  websocket: {
    enabled: true,
    // Force playback logger to the same backend websocket endpoint used by the Dayside Station logger
    url: getWebSocketUrl()
  },
  forwardToDayside: true,
  level: 'debug'
});

// Standalone /app/:appId route — renders a registered app directly without the TV shell.
// Used for testing and direct linking to specific apps (e.g. /app/weekly-review).
const AppDirectRoute = () => {
  const { appId, '*': appPath } = useParams();
  const navigate = useNavigate();
  return (
    <AppContainer standalone
      open={{ app: appPath ? `${appId}/${appPath}` : appId }}
      clear={() => {
        if (window.history.length > 1) navigate(-1);
        else navigate('/');
      }}
    />
  );
};

/** Screens boot on black; every other route boots on the design-system background. */
const bootTone = pathname => (screenIdFromPath(pathname) ? 'screen' : 'app');

/** The boot surface for the gates above the routes (setup check, route chunk), for this path. */
function RouteBootSurface() {
  const { pathname } = useLocation();
  return <>
    <BootSurface tone={bootTone(pathname)} />
    {!/^\/screens?(\/|$)/.test(pathname) && <LoadingWordmark />}
  </>;
}

/** One boundary covers nested app, screen, bank and native-game routes alike. */
function SupervisedRoutes({children}) {
  const {pathname}=useLocation();
  const screen=pathname.match(/^\/screens?\/[^/]+/);
  const homeHref=screen?.[0]??(pathname.startsWith('/piano/')?pathname.split('/').slice(0,3).join('/'):pathname.startsWith('/fitness')?'/fitness':'/');
  return <SupervisionHost routePath={pathname} homeHref={homeHref} bootTone={bootTone(pathname)}>{children}</SupervisionHost>;
}

function edgeToEdgeViewport(content) {
  const directives = content.split(',').map(part => part.trim()).filter(part => part && !/^viewport-fit\s*=/i.test(part));
  return [...directives, 'viewport-fit=cover'].join(', ');
}

function BrowserAppViewport() {
  useViewportContent(edgeToEdgeViewport);
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-browser-app-viewport', '');
    return () => root.removeAttribute('data-browser-app-viewport');
  }, []);
  return <Outlet />;
}

function ScreenRoute() {
  const { pathname, state } = useLocation();
  const trial = pathname === '/screen' && state?.stationTrial === true;
  return <WebSocketProvider><ScreenRenderer captureBack={!trial} /></WebSocketProvider>;
}

function StationEntry() {
  const { data, pending } = React.useContext(PublicAuthContext);
  if (!pending && data?.needsSetup && data.setupAdmin) return <Navigate to="/admin" replace />;
  return <RouteActivity appId="root"><LauncherApp /></RouteActivity>;
}

const mount = () => ReactDOM.createRoot(document.getElementById('root')).render(
  <MantineProvider theme={createAppTheme(null)} defaultColorScheme="dark">
  {pairing ? <React.Suspense fallback={null}><PairPage /></React.Suspense> : <BrowserRouter>
    <RouteLeaveGuard>
    <WordmarkHost>
    <SetupCheck fallback={<RouteBootSurface />}>
      <React.Suspense fallback={<RouteBootSurface />}>
      <SupervisedRoutes>
      <FeaturePages>
      <Routes>
        <Route element={<BrowserAppViewport />}>
          <Route path="/" element={<StationEntry />} />
          <Route path="/admin/*" element={<AuthGate app="admin"><RouteActivity appId="admin"><AdminApp /></RouteActivity></AuthGate>} />
          <Route path="/settings/sessions" element={<AuthGate app="settings" scopedOnly><RouteActivity appId="settings"><PersonalSessions /></RouteActivity></AuthGate>} />
          {/* Calls retain Home Line’s house-network/VPN boundary, including the native /call shortcut. */}
          <Route path="/connect" element={<RouteActivity appId="connect"><ConnectApp /></RouteActivity>} />
          <Route path="/connect/call" element={<RouteActivity appId="connect"><ConnectApp /></RouteActivity>} />
          <Route path="/connect/call/:dst" element={<RouteActivity appId="connect"><ConnectApp /></RouteActivity>} />
          <Route path="/call" element={<RouteActivity appId="call"><ConnectApp /></RouteActivity>} />
          <Route path="/home" element={<PhoneServiceAuth><RouteActivity appId="home"><HomeApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/health" element={<PhoneServiceAuth><RouteActivity appId="health"><HealthApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/health/*" element={<PhoneServiceAuth><RouteActivity appId="health"><HealthApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/scan" element={<PhoneServiceAuth><RouteActivity appId="scan"><PhoneScanPage /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/auto" element={<AuthGate app="auto" LegacyBoundary={React.Fragment}><RouteActivity appId="auto"><AutoApp /></RouteActivity></AuthGate>} />
          <Route path="/auto/*" element={<AuthGate app="auto" LegacyBoundary={React.Fragment}><RouteActivity appId="auto"><AutoApp /></RouteActivity></AuthGate>} />
          <Route path="/notes" element={<PhoneServiceAuth><RouteActivity appId="notes"><NotesApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/study" element={<PhoneServiceAuth><RouteActivity appId="study"><StudyApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/showrunner" element={<PhoneServiceAuth><RouteActivity appId="showrunner"><ShowrunnerApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/showtime" element={<PhoneServiceAuth><RouteActivity appId="showrunner"><ShowrunnerApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/life/*" element={<PhoneServiceAuth><RouteActivity appId="life"><LifeApp /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/feed/*" element={<RouteActivity appId="feed"><FeedApp /></RouteActivity>} />
          <Route path="/share" element={<PhoneServiceAuth><SharePage takeEntry={takeShareEntry} /></PhoneServiceAuth>} />
          <Route path="/share/screen" element={<PhoneServiceAuth><RouteActivity appId="share-screen"><ScreenShare /></RouteActivity></PhoneServiceAuth>} />
          <Route path="/media" element={<PhoneServiceAuth><MediaApp /></PhoneServiceAuth>} />
          <Route path="/budget" element={<AuthGate app="finance" LegacyBoundary={React.Fragment}><RouteActivity appId="finance"><FinanceApp /></RouteActivity></AuthGate>} />
          <Route path="/finances" element={<AuthGate app="finance" LegacyBoundary={React.Fragment}><RouteActivity appId="finance"><FinanceApp /></RouteActivity></AuthGate>} />
          <Route path="/finance" element={<Navigate to="/finances" replace />} />
        </Route>
        <Route path="/office" element={<OfficeRedirect />} />
        <Route path="/office/*" element={<OfficeRedirect />} />
        {/* /school — first-class URL for the School app; AppDirectRoute serves it.
            The splat carries School's own deep-link segments (subject/…,
            library, material/…), which SchoolApp parses itself. */}
        <Route path="/school" element={<SchoolDeepLinkRedirect />} />
        {/* The teacher console is its OWN surface, not the school app — these
            static routes outrank the /school/* splat (v6 ranking), so the
            kids' shell never parses a /school/teacher URL. */}
        <Route path="/school/teacher" element={<TeacherConsoleRoute />} />
        <Route path="/school/teacher/*" element={<TeacherConsoleRoute />} />
        {/* Retired rollout alias — redirect, don't 404 (see routeRedirects.jsx). */}
        <Route path="/school/teacher-next" element={<TeacherNextRedirect />} />
        <Route path="/school/teacher-next/*" element={<TeacherNextRedirect />} />
        <Route path="/school/*" element={<SchoolDeepLinkRedirect />} />
        <Route path="/app/:appId/*" element={<AppDirectRoute />} />
        <Route path="/app/:appId" element={<AppDirectRoute />} />
        <Route path="/tv/*" element={<TVRedirect />} />
        <Route path="/tv" element={<TVRedirect />} />
        <Route path="/media/channels/*" element={<RouteActivity appId="channels"><LiveStreamApp /></RouteActivity>} />
        <Route path="/fitness/*" element={<FitnessApp />} />
        {/* /games is reserved for browse. The page asks for sign-in itself when
            the server will not admit it (EmulatorAccessPolicy). */}
        <Route path="/games/play/:system/:game" element={<PhoneServiceAuth><RouteActivity appId="games"><GamePage /></RouteActivity></PhoneServiceAuth>} />
        <Route path="/piano/*" element={<PianoApp />} />
        <Route path="/dev/gaming/*" element={developmentRoute(<React.Suspense fallback={null}><GamingApp /></React.Suspense>)} />
        <Route path="/dev/game-presentation-harness" element={developmentRoute(<React.Suspense fallback={null}><GamePresentationHarness /></React.Suspense>)} />
        <Route path="/dev/ds-gallery" element={developmentRoute(<React.Suspense fallback={null}><DsGallery /></React.Suspense>)} />
        <Route path="/dev/decoder-swatches" element={developmentRoute(<React.Suspense fallback={null}><DecoderSwatches /></React.Suspense>)} />
        {["/screen/:screenId/*", "/screens/:screenId/*", "/screen", "/screens"].map(p => <Route key={p} path={p} element={<ScreenRoute />} />)}
        {/* Host companion talks to the singleton wsService directly (auto-connects on
            first subscription) — no WebSocketProvider needed. Commands go out via HTTP. */}
        {/* A child's page on the tablet (a tap on their photo panel): school today and chess. */}
        <Route path="/tablet/kid/:userId" element={<RouteActivity appId="tablet"><TabletKidPage /></RouteActivity>} />
        <Route path="/learning/host/:roomId" element={<RouteActivity appId="lesson"><LessonPhone /></RouteActivity>} />
        <Route path="/party-games/host/:sessionId" element={<RouteActivity appId="party-games"><PartyGamesHost /></RouteActivity>} />
        <Route path="/party-games/verify/:sessionId" element={<RouteActivity appId="party-games-verify"><PartyGamesVerifier /></RouteActivity>} />
        <Route path="/setup" element={<RouteActivity appId="setup"><SetupPage /></RouteActivity>} />
        <Route path="/invite/:token" element={<RouteActivity appId="invite"><InviteAccept /></RouteActivity>} />
        <Route path="/filter-poc" element={developmentRoute(<FilterPoc />)} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </FeaturePages>
      </SupervisedRoutes>
      </React.Suspense>
      <DemoDevices />
    </SetupCheck>
    </WordmarkHost>
    </RouteLeaveGuard>
  </BrowserRouter>}
  </MantineProvider>,
);
if (station) void station.then(mount);
else mount();
