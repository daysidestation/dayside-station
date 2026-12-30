import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Notifications } from '@mantine/notifications';
import { Routes, Route, Link, Navigate, useNavigate, useLocation, useMatch, useParams } from 'react-router-dom';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import "./LifeApp.scss";
import { PACKS } from '@/lib/theme/packs.mjs';
import { AppThemeProvider, AppChrome, DismissStackProvider, LoadingState, createAppLogger, UiIcon, useFocusRegion, useViewScroll } from '@/lib/ui';
import { configure } from "../../../../frontend/src/lib/logging/Logger.js";
import useDocumentTitle from "../../../../frontend/src/hooks/useDocumentTitle.js";
import { ChromeRegion } from '@/lib/ui/chrome/ChromeRegion.jsx';
import { LifePageScrollRef } from './components/LifePage.jsx';
import { Dashboard } from "./views/now/Dashboard.jsx";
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

// Top-level tabs. Every child that used to live under the navbar's "Plan"
// disclosure group now lives one level down, inside the Plan tab's own body —
// see PLAN_LINKS below — so the first four entries match the four things that used to be
// directly clickable from the root of the old navbar (Now / Log / Plan / Coach).
const TABS = [
  { id: 'now', href: '/life/now', label: 'Now', icon: <UiIcon name="dashboard" size={20} /> },
  { id: 'log', href: '/life/log', label: 'Log', icon: <UiIcon name="timeline" size={20} /> },
  { id: 'plan', href: '/life/plan', label: 'Plan', icon: <UiIcon name="target" size={20} /> },
  { id: 'coach', href: '/life/coach', label: 'Coach', icon: <UiIcon name="coach" size={20} /> },
  // Review shows the signed-in account's own reviews, whoever the selector shows.
  { id: 'review', href: '/life/review', label: 'Review', icon: <UiIcon name="search" size={20} /> },
];

// The old navbar's nested "Plan" NavLink group, ported to an in-view secondary
// nav rendered above the routed content whenever a /life/plan* route is active.
// `match` mirrors the old `isActive()`/exact-path checks so highlighting is
// identical: Purpose only lights up for the bare /life/plan path (every other
// child route also starts with /life/plan and would otherwise always match it).
const PLAN_LINKS = [
  { path: '/life/plan', label: 'Purpose', icon: <UiIcon name="heart" size={14} />, match: (p) => p === '/life/plan' },
  { path: '/life/plan/goals', label: 'Goals', icon: <UiIcon name="target" size={14} />, match: (p) => p.startsWith('/life/plan/goals') },
  { path: '/life/plan/beliefs', label: 'Beliefs', icon: <UiIcon name="brain" size={14} />, match: (p) => p.startsWith('/life/plan/beliefs') },
  { path: '/life/plan/values', label: 'Values', icon: <UiIcon name="diamond" size={14} />, match: (p) => p.startsWith('/life/plan/values') },
  { path: '/life/plan/qualities', label: 'Qualities', icon: <UiIcon name="shield" size={14} />, match: (p) => p.startsWith('/life/plan/qualities') },
  { path: '/life/plan/ceremonies', label: 'Ceremonies', icon: <UiIcon name="calendar" size={14} />, match: (p) => p.startsWith('/life/plan/ceremonies') },
];

function PlanSecondaryNav({ pathname }) {
  return (
    <nav className="life-plan-subnav" aria-label="Plan sections">
      {PLAN_LINKS.map((link) => (
        <Link
          key={link.path}
          to={link.path}
          className={`ds-touch-target life-plan-subnav__link${link.match(pathname) ? ' life-plan-subnav__link--active' : ''}`}
          aria-current={link.match(pathname) ? 'page' : undefined}
        >
          {link.icon}
          <span>{link.label}</span>
        </Link>
      ))}
    </nav>
  );
}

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

// Which top-level tab a path belongs to. A /life/ceremony/* path (reached
// from a priority card, not from the navbar) matches none of these — same as
// the old navbar, where none of its NavLinks lit up during a ceremony either.
function tabForPath(pathname) {
  if (pathname.startsWith('/life/now')) return 'now';
  if (pathname.startsWith('/life/log')) return 'log';
  if (pathname.startsWith('/life/plan')) return 'plan';
  if (pathname.startsWith('/life/coach')) return 'coach';
  if (pathname.startsWith('/life/review')) return 'review';
  return null;
}

function LifeAppShell() {
  useDocumentTitle('Life');
  const navigate = useNavigate();
  const location = useLocation();
  const { user: lifeUser, users: lifeUsers, setUsername, error: identityError, phase: identityPhase, retry: retryIdentity,
    rosterError, rosterLoading, rosterRetrying, retryRoster } = useLifeUser();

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

  const activeTab = tabForPath(location.pathname);
  // Review resolves its own session. A missing household selection must
  // neither block sign-in nor unmount a draft while the roster refreshes.
  const privateReview = useMatch('/life/review');
  const mainRef = useRef(null);
  const owner = lifeUser?.username;
  const pathname = location.pathname;
  const logVisit = /^\/life\/log\/?$/.test(pathname) ? readLogVisit(location, owner) : null;
  const logTabState = logVisit && !location.search && !location.hash ? location.state : null;
  const tabs = logTabState
    ? TABS.map(tab => tab.href === pathname ? { ...tab, state: logTabState } : tab)
    : TABS;
  const viewKey = logVisit ? `${pathname}:${logVisit.visitKey}:${logVisit.scope}` : pathname;
  const scrollScope = useMemo(() => ({ owner, viewKey }), [owner, viewKey]);
  const [readyScope, setReadyScope] = useState(null);
  const registerPage = useCallback((node) => {
    setReadyScope(current => node ? scrollScope : current === scrollScope ? null : current);
  }, [scrollScope]);
  // Plan and Log publish their loaded content. Coach scrolls its own thread.
  const managedPage = activeTab === 'plan' || activeTab === 'log';
  useViewScroll({ mainRef, owner, viewKey, ready: managedPage && readyScope === scrollScope });

  const { regionProps: pageFocusRegion, focus: focusLifePage } = useFocusRegion(false);
  const retryRosterFromHeader = useCallback(() => {
    focusLifePage();
    return retryRoster();
  }, [focusLifePage, retryRoster]);
  const account = {
    currentId: owner,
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

  return (
    <LifePlanSubmissionProvider>
    <LifeUserContext.Provider value={lifeUser}>
      <AppChrome
        app="Life" navigation="tabs" appearance={Boolean(PACKS.life.light)}
        mainRef={mainRef}
        tabs={tabs}
        commands={tabs.map(tab => ({
          id: tab.id, label: tab.label, kind: 'page', enabled: tab.id === 'review' || Boolean(lifeUser),
          run: () => navigate(tab.href, { state: tab.state }),
        }))}
        activeTab={activeTab}
        account={privateReview ? undefined : account}
        notices={<Notifications
          withinPortal={false}
          position="top-right"
          autoClose={8000}
          styles={{ root: { position: 'static', width: '100%', zIndex: 'auto' } }}
        />}
      >
        <LifePageScrollRef.Provider value={managedPage ? registerPage : null}>
          <div id="life-page-content" className="life-app-root" role="region" aria-label="Life page content" {...pageFocusRegion}>
            {activeTab === 'plan' && <PlanSecondaryNav pathname={location.pathname} />}
            {privateReview ? <ReviewHome /> : (
              <ChromeRegion owner={owner ?? null} resourceKey={activeTab ?? pathname} phase={identityPhase}
                minBlockSize={240} retry={retryIdentity} error={identityError ? { message: identityError } : undefined}>
                {lifeUser && <Routes>
                  <Route index element={<Navigate to="now" />} />
                  <Route path="now" element={<Dashboard />} />
                  <Route path="now/triage" element={
                    <Suspense fallback={<LoadingState label="inbox triage" />}>
                      <TriageSessionView />
                    </Suspense>
                  } />
                  <Route path="log" element={<LogBrowser />} />
                  <Route path="log/:date" element={<LogDayRoute />} />
                  <Route path="log/category/:category" element={<LogCategoryRoute />} />
                  <Route path="plan" element={<PurposeView />} />
                  <Route path="plan/goals" element={<GoalsView />} />
                  <Route path="plan/goals/:goalId" element={<GoalDetailRoute />} />
                  <Route path="plan/beliefs" element={<BeliefsView />} />
                  <Route path="plan/values" element={<ValuesView />} />
                  <Route path="plan/qualities" element={<QualitiesView />} />
                  <Route path="plan/ceremonies" element={<CeremonyConfig />} />
                  <Route path="ceremony/:type" element={<CeremonyRoute />} />
                  <Route path="coach" element={<CoachChat userId={lifeUser.username} />} />
                </Routes>}
              </ChromeRegion>
            )}
          </div>
        </LifePageScrollRef.Provider>
      </AppChrome>
    </LifeUserContext.Provider>
    </LifePlanSubmissionProvider>
  );
}

const LifeApp = () => (
  <AppThemeProvider pack="life">
    <DismissStackProvider>
      <LifeAppShell />
    </DismissStackProvider>
  </AppThemeProvider>
);

export default LifeApp;
