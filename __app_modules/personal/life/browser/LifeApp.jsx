import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Notifications } from '@mantine/notifications';
import { Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import "./LifeApp.scss";
import { PACKS } from '@/lib/theme/packs.mjs';
import { AppThemeProvider, AppChrome, DismissStackProvider, DataSlot, createAppLogger, useFocusRegion, useViewScroll } from '@/lib/ui';
import { configure } from "../../../../frontend/src/lib/logging/Logger.js";
import useDocumentTitle from "../../../../frontend/src/hooks/useDocumentTitle.js";
import { ChromeRegion } from '@/lib/ui/chrome/ChromeRegion.jsx';
import { LifeRouteShape } from './components/LifeRouteShape.jsx';
import { LifePageScrollRef } from './components/LifePage.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { getUser } from '@/lib/auth.js';
import { JournalDraftProvider, useJournalDraft } from './hooks/useJournalDraft.jsx';
import { LifeFeatures, useLifePreferences, lifeSections, moduleForPath, landingPages, landingNavigation } from './hooks/useLifeFeatures.js';
import { SectionLinks, ModuleIcon } from './components/SectionLinks.jsx';
import { LifeTools, HeaderControls } from './components/LifeNavigation.jsx';
import { StoryProvider, StoryView, AtlasView, useStoryDirty } from './views/story/StoryView.jsx';
import { DirectionProvider, DirectionView, useDirectionDirty } from './views/direction/DirectionView.jsx';
import { Dashboard } from './views/now/Dashboard.jsx';
import { Now } from './views/now/Now.jsx';
import { Lately } from './views/now/Lately.jsx';
import { LogBrowser, readLogVisit } from "./views/log/LogBrowser.jsx";
import { LogDayDetail } from "./views/log/LogDayDetail.jsx";
import { LogCategoryView } from "./views/log/LogCategoryView.jsx";
import { PurposeView } from "./views/plan/PurposeView.jsx";
import { GoalsView } from "./views/plan/GoalsView.jsx";
import { GoalDetail } from "./views/plan/GoalDetail.jsx";
import { BeliefsView } from "./views/plan/BeliefsView.jsx";
import { ValuesView } from "./views/plan/ValuesView.jsx";
import { QualitiesView } from "./views/plan/QualitiesView.jsx";
import { CeremonyConfig } from "./views/plan/CeremonyConfig.jsx";
import { CeremonyFlow } from "./views/ceremony/CeremonyFlow.jsx";
import CoachChat from "./views/coach/CoachChat.jsx";
import { ReviewHome } from "./views/review/ReviewHome.jsx";
import { LifeUserContext, useLifeUser } from "./hooks/useLifeUser.js";
import { useAppNotifications } from "./hooks/useAppNotifications.js";
import { LifePlanSubmissionProvider } from "./hooks/LifePlanSubmissionContext.jsx";

const logger = createAppLogger('life');
const TriageSessionView = lazy(() => import('./views/now/triage/TriageSessionView.jsx'));

const logView = name => lazy(() => import('./views/log/logModules.js').then(views => ({ default: views[name] })));
const PhotoLibrary = logView('PhotoLibrary');
const Journal = logView('Journal');
const LogMap = logView('LogMap');
const LogActivity = logView('LogActivity');
const LogTrends = logView('LogTrends');
const LogArchive = logView('LogArchive');
const accountPages = new Set(['review', 'photos', 'journal']);
const workbooks = ['portrait', 'patterns', 'vision', 'projects', 'practices', 'experiments', 'commitments'];

const LogDayRoute = () => {
  const { date } = useParams();
  return <LogDayDetail date={date} />;
};

const LogCategoryRoute = () => {
  const { category } = useParams();
  return <LogCategoryView category={category} />;
};

const GoalDetailRoute = () => {
  const { goalId } = useParams();
  return <GoalDetail key={goalId} goalId={goalId} />;
};

const CeremonyRoute = () => {
  const { type } = useParams();
  const navigate = useNavigate();
  return <CeremonyFlow type={type} onComplete={() => navigate('/life/now')} />;
};

function LifeAppShell({ identity, features }) {
  const [panel, setPanel] = useState(null);
  const storyDirty = useStoryDirty();
  const journalDirty = useJournalDraft().dirty;
  const directionDirty = useDirectionDirty();
  const { modules, home } = features;
  const location = useLocation();
  const current = moduleForPath(location.pathname);
  const hiddenCategory = /^\/life\/log\/category\/journal\/?$/i.test(location.pathname) && !features.enabled('journal');
  const active = !hiddenCategory && modules.find(item => item.id === current);
  const activeTab = active?.id === 'triage' && features.enabled('now') ? 'now' : active?.group;
  const section = lifeSections.find(group => group.id === activeTab);
  const personal = accountPages.has(current);
  const landing = landingNavigation(activeTab, location, features.enabled, identity.user?.username, getUser()?.sub);
  const siblings = landing?.items ?? modules.filter(item => item.group === activeTab && item.href);
  const showRail = activeTab !== 'tools' && siblings.length > 1;
  useDocumentTitle(active ? (landing?.current?.label ?? active.label) + ' · Life' : 'Life');
  const navigate = useNavigate();
  const { user: lifeUser, users: lifeUsers, setUsername, error: identityError, phase: identityPhase, retry: retryIdentity,
    rosterError, rosterLoading, rosterRetrying, retryRoster } = identity;

  // Render the in-app fallback channel for the notification service. Most
  // household members have no Telegram/HA push, so this WS toast is the only
  // channel they can receive; intents addressed to another member are dropped.
  useAppNotifications({ username: lifeUser?.username || null, navigate });

  // Enable session file logging — writes to media/logs/life/<timestamp>.jsonl
  useEffect(() => {
    configure({ context: { app: 'life', sessionLog: true } });
    logger.info('life.app.mounted');
    return () => {
      logger.info('life.app.unmounted');
      configure({ context: { sessionLog: false } });
    };
  }, []);

  // Log route changes
  useEffect(() => {
    logger.info('life.route.changed', { path: location.pathname });
  }, [location.pathname]);

  const mainRef = useRef(null);
  const owner = lifeUser?.username;
  // A single-member roster can arrive before the profile. Reserve the avatar
  // instead of briefly offering to switch to the member already being loaded.
  const waitingForMember = !personal && identityPhase === 'loading' && lifeUsers.length < 2 && !rosterError;
  const pathname = location.pathname;
  const logVisit = /^\/life\/log\/?$/.test(pathname) ? readLogVisit(location, owner) : null;
  const logTabState = logVisit && !location.search && !location.hash ? location.state : null;
  const pageState = page => page.id === 'lately' ? landing?.current?.state :
    page.href === pathname ? logTabState : undefined;
  const tabs = lifeSections.flatMap(group => {
    const pages = modules.filter(item => item.group === group.id && item.href);
    if (group.id === 'tools' || !pages.length) return [];
    const primary = pages[0];
    const tab = pages.length === 1 ? primary : group;
    return [{ id: group.id, label: tab.label,
      href: primary.href, icon: <ModuleIcon id={tab.id} fallback={primary.id}/>,
      state: pageState(primary) }];
  });
  // Even when a private tool is the only destination, its settings stay accessible.
  const commands = modules.filter(m => m.href).map(m => ({
    id: m.id, label: m.id === 'timeline' ? 'Log' : m.label, kind: 'page',
    enabled: accountPages.has(m.id) || Boolean(lifeUser),
    run: () => navigate(m.href, { state: pageState(m) }),
  }));
  commands.push({ id: 'settings', label: 'Customize Life', kind: 'page', enabled: true, run: () => setPanel('settings') });
  const viewKey = logVisit ? `${pathname}:${logVisit.visitKey}:${logVisit.scope}` : pathname;
  const scrollScope = useMemo(() => ({ owner, viewKey }), [owner, viewKey]);
  const [readyScope, setReadyScope] = useState(null);
  const registerPage = useCallback((node) => {
    setReadyScope(current => node ? scrollScope : current === scrollScope ? null : current);
  }, [scrollScope]);
  // Restore scroll only after the dated rows or plan content can fill the viewport.
  const managedPage = (current === 'lately' && features.enabled('timeline') &&
    ['overview', 'days'].includes(landing?.current?.id)) ||
    ['timeline', 'goals', 'beliefs', 'purpose', 'qualities', 'values', 'ceremonies'].includes(current);
  useViewScroll({ mainRef, owner, viewKey, ready: managedPage ? readyScope === scrollScope : Boolean(active) });

  const { regionProps: pageFocusRegion, focus: focusLifePage } = useFocusRegion(false);
  const retryRosterFromHeader = useCallback(() => {
    focusLifePage();
    return retryRoster();
  }, [focusLifePage, retryRoster]);
  const account = {
    currentId: owner,
    dirty: storyDirty || directionDirty || journalDirty,
    currentName: lifeUser?.displayName,
    members: lifeUsers.map(({ username, displayName }) => ({ id: username, name: displayName })),
    requestSwitch: async id => {
      if (!lifeUsers.some(member => member.username === id)) return false;
      setUsername(id);
      return true;
    },
    retry: rosterError || rosterRetrying ? retryRosterFromHeader : undefined,
    retrying: rosterLoading || rosterRetrying,
  };

  const overviewActions = { onCapture: () => setPanel('capture'), onCustomize: () => setPanel('settings') };
  const routes = (
    <Suspense fallback={<DataSlot componentId="LifeAppShell" regionId="LifeRoute" name={active?.label ?? 'Life'} outcome="loading" placeholder={LifeRouteShape} />}>
      <Routes>
        {landingPages.now.map(page =>
          <Route key={page.href} path={page.href.slice('/life/'.length)} element={page.id === 'triage'
            ? <TriageSessionView /> : <Now section={page.id} {...overviewActions} />} />)}
        {landingPages.lately.map(page =>
          <Route key={page.href} path={page.href.slice('/life/'.length)}
            element={<Lately section={page.id} {...overviewActions} />} />)}
        <Route path="log" element={<LogBrowser />} />
        <Route path="log/:date" element={<LogDayRoute />} />
        <Route path="log/category/:category" element={<LogCategoryRoute />} />
        <Route path="log/photos" element={<PhotoLibrary />} />
        <Route path="log/journal" element={<Journal />} />
        <Route path="log/map" element={<LogMap />} />
        <Route path="log/activity" element={<LogActivity />} />
        <Route path="log/trends" element={<LogTrends />} />
        <Route path="log/archive" element={<LogArchive />} />
        <Route path="atlas" element={<AtlasView />} />
        <Route path="story" element={<StoryView />} />
        {modules.filter(m => workbooks.includes(m.id)).map(m =>
          <Route key={m.id} path={m.href.slice('/life/'.length)} element={<DirectionView key={m.id} moduleId={m.id} />} />)}
        <Route path="plan/alignment" element={<Dashboard />} />
        <Route path="plan" element={<PurposeView />} />
        <Route path="plan/goals" element={<GoalsView />} />
        <Route path="plan/goals/:goalId" element={<GoalDetailRoute />} />
        <Route path="plan/beliefs" element={<BeliefsView />} />
        <Route path="plan/values" element={<ValuesView />} />
        <Route path="plan/qualities" element={<QualitiesView />} />
        <Route path="plan/ceremonies" element={<CeremonyConfig />} />
        <Route path="ceremony/:type" element={<CeremonyRoute />} />
        <Route path="coach" element={<CoachChat userId={owner} />} />
        <Route path="review" element={<ReviewHome />} />
      </Routes>
    </Suspense>
  );

  return (
    <AppChrome app="Life" navigation="tabs" appearance={Boolean(PACKS.life.light)}
      mainRef={mainRef} tabs={tabs} commands={commands} activeTab={activeTab}
      headerActions={<HeaderControls setPanel={setPanel} waitingForMember={waitingForMember} />}
      account={personal || waitingForMember ? undefined : account}
      notices={<Notifications withinPortal={false} position="top-right" autoClose={8000}
        styles={{ root: { position: 'static', width: '100%', zIndex: 'auto' } }} />}
    >
      <LifeTools panel={panel} setPanel={setPanel}/>
      <LifePageScrollRef.Provider value={managedPage ? registerPage : null}>
        <div id="life-page-content" className="life-app-root" role="region" aria-label="Life page content" {...pageFocusRegion}>
          {!active ? <Navigate to={home} replace /> :
            landing && !landing.current ? <Navigate to={landing.items[0].href} replace /> :
            <div className={showRail ? 'life-workspace life-section-layout' : 'life-workspace'} data-page={current}>
              {showRail && <SectionLinks items={siblings} current={landing?.current?.id ?? current} label={section.label}/>}
              <div className="life-content">
                {personal ? routes :
                  <ChromeRegion owner={owner ?? null} resourceKey={activeTab} phase={identityPhase}
                    placeholder={LifeRouteShape} retry={retryIdentity} error={identityError ? { message: identityError } : undefined}>
                    {lifeUser && routes}
                  </ChromeRegion>}
              </div>
            </div>}
        </div>
      </LifePageScrollRef.Provider>
    </AppChrome>
  );
}

function LifeWorkspace() {
  const identity = useLifeUser();
  const auth = useContext(PublicAuthContext);
  const account = getUser()?.sub;
  const features = useLifePreferences(account, auth?.featuresOff);
  return (
    <LifeFeatures.Provider value={features}>
      <LifePlanSubmissionProvider>
        <LifeUserContext.Provider value={identity.user}>
          <StoryProvider key={JSON.stringify([account, identity.selected])}>
            <DirectionProvider>
              <JournalDraftProvider>
                <LifeAppShell identity={identity} features={features} />
              </JournalDraftProvider>
            </DirectionProvider>
          </StoryProvider>
        </LifeUserContext.Provider>
      </LifePlanSubmissionProvider>
    </LifeFeatures.Provider>
  );
}

const LifeApp = () => (
  <AppThemeProvider pack="life">
    <DismissStackProvider>
      <LifeWorkspace />
    </DismissStackProvider>
  </AppThemeProvider>
);

export default LifeApp;
