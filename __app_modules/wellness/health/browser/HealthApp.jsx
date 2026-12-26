import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { lazy, Suspense, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { ActionIcon } from '@mantine/core';
import { localDateISO } from "../portable/contracts/health/isoDate.mjs";
import { useApiResource } from "../../../../frontend/src/lib/hooks/useApiResource.js";
import { AgentConversationProvider, useAgentConversation } from "../../../../__capabilities/agent-runtime/browser/chat.mjs";
import { refreshHealthResourcesWithDashboard } from "./healthResources.js";
import { claimHealthCacheOwner, healthCacheHeldByOther, HEALTH_CONTEXT_PATH, hydrateHealthCache, useHealthCacheHydrated } from "./healthCache.js";
import '@mantine/core/styles.css';
import {
  AppThemeProvider, ColorSchemeMenu, AppChrome, AppView, DismissStackProvider, LoadingState, ErrorState, useRetryRegion,
  UiIcon,
} from '@/lib/ui';
import { useViewScroll } from '@/lib/ui/useViewScroll.js';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import useDocumentTitle from "../../../../frontend/src/hooks/useDocumentTitle.js";
import CoachChat from "./CoachChat/index.jsx";
import { ChatOverlay } from "./ChatOverlay/index.jsx";
import { weekEnd } from "./today/WeekStrip.jsx";
import { historyReducer, initialHistory } from './history/historyState.js';
import { TodayView } from "./today/TodayView.jsx";
import { useLayoutShiftLog } from "./useLayoutShiftLog.js";
import { HealthDisplayPreferencesProvider } from "./display/HealthDisplayPreferences.jsx";
import "./health.scss";
import { HealthOperationsProvider } from "./operations/HealthOperationsProvider.jsx";
const ProgressView = lazy(() => import("./progress/ProgressView.jsx").then(module => ({ default: module.ProgressView })));
const MedicalView = lazy(() => import("./medical/MedicalView.jsx").then(module => ({ default: module.MedicalView })));
const HealthSettings = lazy(() => import("./cleanup/HealthSettings.jsx").then(module => ({ default: module.HealthSettings })));
const AuditorPage = lazy(() => import("./auditor/AuditorPage.jsx").then(module => ({ default: module.AuditorPage })));

const TABS = [
  { id: 'today', href: '/health', label: 'Today', icon: <UiIcon name="plus" size={20} /> },
  { id: 'progress', href: '/health/progress', label: 'Progress', icon: <UiIcon name="chart" size={20} /> },
  { id: 'health', href: '/health/medical', label: 'Medical', icon: <UiIcon name="heart" size={20} /> },
  { id: 'coach', href: '/health/coach', label: 'Coach', icon: <UiIcon name="coach" size={20} /> },
];

function tabForPath(pathname) {
  // The auditor opens from Settings, outside primary navigation.
  if (pathname.startsWith('/health/settings') || pathname.startsWith('/health/auditor')) return 'settings';
  return TABS.find(tab => pathname === tab.href || (tab.id !== 'today' && pathname.startsWith(tab.href + '/')))?.id || 'today';
}

// Start reading the disk cache while the bundle is still evaluating.
hydrateHealthCache();

// Restore before the first read, but only show snapshots after confirming
// the current account with the server.
const HealthApp = () => (useHealthCacheHydrated() ? <HealthGate />
  : <AppThemeProvider pack="health"><LoadingState label="Health" /></AppThemeProvider>);

const HealthGate = () => {
  const context = useApiResource(HEALTH_CONTEXT_PATH, { swr: true });
  const confirmedContext = !context.revalidating && !context.loading && !context.error ? context.data : null;
  const [claimedUserId, setClaimedUserId] = useState(null);
  useEffect(() => {
    if (!confirmedContext?.userId) return;
    claimHealthCacheOwner(confirmedContext);
    setClaimedUserId(confirmedContext.userId); // re-render once the cache is theirs
  }, [confirmedContext]);
  // The server named someone other than whose snapshots the cache holds: do
  // not mount their shell on the other person's data; the claim above clears it.
  const heldByOther = healthCacheHeldByOther(context.data?.userId);
  const canShowShell = Boolean(claimedUserId) && claimedUserId === context.data?.userId && !heldByOther;
  const { regionProps, retry } = useRetryRegion(context.reload, !canShowShell && (context.loading || context.revalidating));
  return (
    <section aria-label="Health" {...regionProps}>
      {canShowShell ? (
        <HealthDisplayPreferencesProvider key={context.data.userId} userId={context.data.userId}
          densityLevels={context.data.densityLevels} densityRevision={context.data.densityRevision}
          massUnit={context.data.units?.mass}>
          <HealthOperationsProvider userId={context.data.userId}>
            <div className="health-shell"><HealthShell userId={context.data.userId} /></div>
          </HealthOperationsProvider>
        </HealthDisplayPreferencesProvider>
      ) : (
        <AppThemeProvider pack="health">
          {context.error ? <ErrorState error={context.error} onRetry={retry} label="Health" /> : <LoadingState label="Health" />}
        </AppThemeProvider>
      )}
    </section>
  );
};

function RouteReady({ route, onReady }) {
  useLayoutEffect(() => { onReady(route); }, [route, onReady]);
  return null;
}

const HealthShell = ({ userId }) => {
  useDocumentTitle('Health');
  const navigate = useNavigate();
  const location = useLocation();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [coachEntry, setCoachEntry] = useState(null);
  // The follow-ups bell's slot in the header (FollowUpTray portals into it).
  const [followUpTarget, setFollowUpTarget] = useState(null);
  const openCoach = entry => { setCoachEntry(entry || null); setOverlayOpen(true); };
  const conversation = useAgentConversation({ agentId: 'health-coach', userId,
    context: { selectedDate: new URLSearchParams(location.search).get('date') || localDateISO(new Date()),
      ...(coachEntry ? { selectedEntry: { id: coachEntry.uuid || coachEntry.id, date: coachEntry.date, name: coachEntry.name || coachEntry.item } } : {}) },
    persistSession: true, onComplete: refreshHealthResourcesWithDashboard });
  useHotkey('mod+k', () => openCoach(null));

  const [historyState, dispatchHistory] = useReducer(historyReducer, initialHistory);
  const progressReturn = useRef(null);
  const openLog = iso => {
    progressReturn.current = { scroll: mainRef.current?.scrollTop ?? 0 };
    dispatchHistory({ type: 'expand', expanded: false });
    const params = new URLSearchParams(location.search);
    const currentDate = params.get('date') || localDateISO(new Date());
    if (iso !== currentDate) forgetScroll('/health');
    params.set('date', iso);
    params.set('week', weekEnd(iso));
    navigate({ pathname: '/health', search: params.toString() });
  };

  const activeTab = tabForPath(location.pathname);
  const todayActive = activeTab === 'today';
  // Unexpected page movement, per 1 s burst (ui.layout-shift).
  useLayoutShiftLog({ route: location.pathname, tab: activeTab });
  const mainRef = useRef(null);
  const [readyPath, setReadyPath] = useState(null);
  // Settings and Auditor share a navigation area but scroll independently.
  const viewPath = location.pathname.replace(/\/+$/, '');
  const routeReady = readyPath === viewPath;
  const forgetScroll = useViewScroll({ mainRef, viewKey: viewPath, owner: userId, ready: routeReady });
  const visitedToday = useRef(false);
  if (todayActive) visitedToday.current = true;
  return (
    <AppThemeProvider pack="health" className="health-theme">
      <AgentConversationProvider conversation={conversation}>
        <DismissStackProvider>
          <AppChrome title={<span className="health-wordmark">Dayside <strong>Health</strong></span>} mainRef={mainRef}
            tabs={TABS.map(tab => ({ ...tab, href: tab.href + location.search }))} activeTab={activeTab}
            headerActions={[
              <span key="follow-ups" ref={setFollowUpTarget} className="health-followups-slot" />,
              <ColorSchemeMenu key="appearance" />,
              <ActionIcon key="settings" className="ds-touch-target" aria-label="Health settings"
                variant="subtle" onClick={() => navigate('/health/settings')}>
                <UiIcon name="settings" size={20} />
              </ActionIcon>,
             ]}>
            {/* Keep the logging session (drafts, pending requests, retry bytes)
                alive between tabs; hidden views do not poll or acquire media. */}
            {visitedToday.current ? <AppView active={todayActive} suspendOverlays={overlayOpen}>
              <TodayView historyState={historyState} dispatchHistory={dispatchHistory}
                active={todayActive} followUpTarget={followUpTarget} onSetupGoals={() => navigate(`/health/progress${location.search}`)} onCoachTap={openCoach} />
            </AppView> : null}
            <Suspense fallback={<LoadingState label="Health" />}><Routes>
              <Route index element={null} />
              <Route path="progress" element={<ProgressView historyState={historyState} dispatchHistory={dispatchHistory}
                progressReturn={progressReturn} onSelectDay={openLog} />} />
              <Route path="medical" element={<MedicalView />} />
              <Route path="settings" element={<HealthSettings />} />
              <Route path="auditor" element={<AuditorPage routeReady={routeReady} />} />
              <Route path="coach" element={<div className="health-coach">
                <CoachChat userId={userId} conversation={conversation} />
              </div>} />
              {/* Unknown subpath — render Today rather than 404ing the tab shell. */}
              <Route path="*" element={<Navigate to="/health" replace />} />
            </Routes><RouteReady route={viewPath} onReady={setReadyPath} /></Suspense>
            <ChatOverlay open={overlayOpen} onClose={() => setOverlayOpen(false)} userId={userId}>
              <CoachChat userId={userId} conversation={conversation} variant="overlay" />
            </ChatOverlay>
          </AppChrome>
        </DismissStackProvider>
      </AgentConversationProvider>
    </AppThemeProvider>
  );
};

export default HealthApp;
