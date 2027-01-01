import { GridShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { Link, useNavigate, useLocation, useNavigationType } from 'react-router-dom';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { IconArrowLeft } from '@tabler/icons-react';
import { ActionIcon, Avatar, Button, Group, Stack } from '@mantine/core';
import { localDateISO } from "../portable/contracts/health/isoDate.mjs";
import { useApiResource } from "../../../../frontend/src/lib/hooks/useApiResource.js";
import { AgentConversationProvider, useAgentConversation } from "../../../../__capabilities/agent-runtime/browser/chat.mjs";
import { refreshHealthResourcesWithDashboard } from "./healthResources.js";
import { claimHealthCacheOwner, healthCacheHeldByOther, HEALTH_CONTEXT_PATH, hydrateHealthCache, useHealthCacheHydrated } from "./healthCache.js";
import '@mantine/core/styles.css';
import {
  AppThemeProvider, ColorSchemeMenu, AppChrome, AppView, DismissStackProvider, LoadingState, ErrorState, useRetryRegion,
  UiIcon, Sheet,
} from '@/lib/ui';
import { useViewScroll } from '@/lib/ui/useViewScroll.js';
import useDocumentTitle from "../../../../frontend/src/hooks/useDocumentTitle.js";
import CoachChat from "./CoachChat/index.jsx";
import { CoachLauncher } from './dashboard/CoachLauncher.jsx';
import { GoalEditor } from './dashboard/ProgressTiles.jsx';
import { DashboardHost } from './dashboard/DashboardHost.jsx';
import { defaultLayout } from './dashboard/defaultLayout.js';
import { resolveDestination, tabPath, tabWith, hasCapture, diaryPath } from './dashboard/dashboardRoutes.js';
import { validateDashboard } from '../portable/contracts/health/dashboard.mjs';
import { weekEnd } from "./today/WeekStrip.jsx";
import { historyReducer, initialHistory } from './history/historyState.js';
import { useLayoutShiftLog } from "./useLayoutShiftLog.js";
import { HealthDisplayPreferencesProvider } from "./display/HealthDisplayPreferences.jsx";
import "./health.scss";
import { HealthOperationsProvider } from "./operations/HealthOperationsProvider.jsx";
import './dashboard/DashboardHost.scss';
const HealthSettings = lazy(() => import("./cleanup/HealthSettings.jsx").then(module => ({ default: module.HealthSettings })));
const AuditorPage = lazy(() => import("./auditor/AuditorPage.jsx").then(module => ({ default: module.AuditorPage })));

// Start reading the disk cache while the bundle is still evaluating.
hydrateHealthCache();

// Start the account check alongside IndexedDB restoration. The diary still
// waits for both reads and a confirmed owner before using any cached records.
const HealthApp = () => {
  const hydrated = useHealthCacheHydrated();
  const context = useApiResource(HEALTH_CONTEXT_PATH, { swr: true, dedupe: false });
  const confirmedContext = hydrated && !context.revalidating && !context.loading && !context.error ? context.data : null;
  const [claimedUserId, setClaimedUserId] = useState(null);
  useEffect(() => {
    if (!confirmedContext?.userId) return;
    claimHealthCacheOwner(confirmedContext);
    setClaimedUserId(confirmedContext.userId); // re-render once the cache is theirs
  }, [confirmedContext]);
  // Authorize this owner once per mount. After that, an acknowledged layout
  // patch for the same owner is usable while its follow-up read is pending.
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
            <div className="health-shell"><HealthShell userId={claimedUserId} dashboard={context.data.dashboard} /></div>
          </HealthOperationsProvider>
        </HealthDisplayPreferencesProvider>
      ) : (
        <AppThemeProvider pack="health">
          {context.error ? <ErrorState error={context.error} onRetry={retry} label="Health" /> : <LoadingState componentId="HealthApp" regionId="grid"
            placeholder={HealthAppGridShape} label="Health" />}
        </AppThemeProvider>
      )}
    </section>
  );
};

function RouteReady({ route, onReady }) {
  useLayoutEffect(() => { onReady(route); }, [route, onReady]);
  return null;
}

function checkedDashboard(dashboard) {
  if (dashboard?.status !== 'custom') return dashboard ?? null;
  return validateDashboard(dashboard.layout).ok ? dashboard : { status: 'invalid', layout: null, revision: null };
}

// AppChrome renders the same navigation above and below the content. Allow
// long names to wrap in the full list without crowding the header actions.
function navigation(layout, search, active) {
  const all = layout.tabs.map(({ id, label, tiles }) => ({
    id, label, href: tabPath(layout, id) + search,
    icon: <UiIcon size={20} name={id === layout.home ? 'dashboard' :
      Object.values(tiles).some(tile => tile.type === 'medicalReadings') ? 'heart' : 'chart'} />,
  }));
  const overflow = all.length > 4 || all.some(tab => [...tab.label].length > 12);
  if (!overflow) return { all, tabs: all, active };
  const tabs = all.filter(tab => [...tab.label].length <= 12).slice(0, 3);
  const selected = active && !tabs.some(tab => tab.id === active);
  tabs.push({ id: '@more', label: 'More', icon: <UiIcon name="menu" size={20} /> });
  return { all, tabs, active: selected ? '@more' : active };
}

// BrowserRouter can change the URL before the user answers. Keep the
// previous view mounted until a pending edit or recording has been resolved.
function useGuardedLocation(dirty, recording) {
  const location = useLocation();
  const action = useNavigationType();
  const navigate = useNavigate();
  const previous = useRef(location);
  const changed = location.pathname !== previous.current.pathname || location.search !== previous.current.search;
  const blocked = changed && (recording || dirty);
  const current = blocked ? previous.current : location;
  const stay = () => {
    if (action === 'PUSH') navigate(-1);
    else if (action === 'POP' && current.state?.originKey === location.key) navigate(1);
    else navigate(current, { replace: true, state: current.state });
  };
  useLayoutEffect(() => {
    if (!blocked) previous.current = location;
    else if (recording) stay();
  }, [location, blocked, recording]);
  useEffect(() => {
    if (!dirty && !recording) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, recording]);
  return { location: current, leaving: blocked && dirty, stay };
}

const HealthShell = ({ userId, dashboard }) => {
  useDocumentTitle('Health');
  const navigate = useNavigate();
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState(false);
  const [recording, setRecording] = useState(false);
  const { location, leaving, stay } = useGuardedLocation(dirty, recording);
  const server = useMemo(() => checkedDashboard(dashboard), [dashboard]);
  const layout = server?.status === 'custom' ? server.layout : defaultLayout;
  const { pathname, search, state } = location;
  // A saved layout can change which tab owns /health. Back from Settings
  // should still return to the tab from which the editor was opened.
  const settingsOrigin = useRef(null);
  const origin = settingsOrigin.current;
  const restore = origin?.originKey === location.key && layout.tabs.some(tab => tab.id === origin.tabId);
  const destination = resolveDestination(layout, restore ? tabPath(layout, origin.tabId) : pathname, search);
  const detail = destination.detail ?? (state?.dashboardDetail === 'balance' ? 'balance' : null);
  const settings = detail === 'settings';
  const auditor = detail === 'auditor';
  const fallback = ['medical', 'diary', 'progress'].includes(detail);
  const active = !settings && !auditor;
  const activeTab = active && !fallback ? destination.tabId : null;
  const viewPath = destination.path.split('?')[0];
  const nav = navigation(layout, search, activeTab);
  const [more, setMore] = useState(false);
  const goals = state?.healthSheet === 'goals';
  const openGoals = () => navigate({ pathname, search }, { state: { ...state, healthSheet: 'goals' } });
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [coachEntry, setCoachEntry] = useState(null);
  const [followUpTarget, setFollowUpTarget] = useState(null);
  const openCoach = entry => { setCoachEntry(entry || null); setOverlayOpen(true); };
  useLayoutEffect(() => {
    if (leaving || recording || destination.path === pathname + search) return;
    if (destination.coach) openCoach(null);
    const revealTool = pathname.startsWith('/health/medical') ? 'medicalReadings'
      : pathname.startsWith('/health/progress') && !detail ? 'balanceHistory' : null;
    navigate(destination.path, { replace: true, state: { dashboardDetail: detail, revealTool } });
  }, [destination.path, destination.coach, pathname, search, detail, navigate, leaving, recording]);
  useLayoutEffect(() => {
    if (settings) settingsOrigin.current = state;
    else setEditing(false);
  }, [settings, state]);
  const conversation = useAgentConversation({ agentId: 'health-coach', userId,
    context: { selectedDate: new URLSearchParams(location.search).get('date') || localDateISO(new Date()),
      ...(coachEntry ? { selectedEntry: { id: coachEntry.uuid || coachEntry.id, date: coachEntry.date, name: coachEntry.name || coachEntry.item } } : {}) },
    persistSession: true, onComplete: refreshHealthResourcesWithDashboard });

  const [historyState, dispatchHistory] = useReducer(historyReducer, initialHistory);
  const progressReturn = useRef(null);
  const mainRef = useRef(null);
  const [readyPath, setReadyPath] = useState(null);
  const routeReady = readyPath === viewPath;
  const forgetScroll = useViewScroll({ mainRef, viewKey: viewPath, owner: userId, ready: routeReady });
  useLayoutShiftLog({ route: viewPath, tab: activeTab ?? detail });
  useLayoutEffect(() => {
    const frame = mainRef.current.closest('.ds-chrome');
    const bar = frame.querySelector('.ds-chrome__nav');
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      frame.style.setProperty('--health-nav-height', bar.offsetHeight + 'px');
    });
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const openLog = iso => {
    progressReturn.current = { scroll: mainRef.current.scrollTop };
    dispatchHistory({ type: 'expand', expanded: false });
    const params = new URLSearchParams(search);
    const target = diaryPath(layout);
    if (iso !== (params.get('date') || localDateISO(new Date()))) forgetScroll(target);
    params.set('date', iso);
    params.set('week', weekEnd(iso));
    navigate({ pathname: target, search: params.toString() }, { state: { returnToOrigin: true, revealTool: 'mealLog' } });
  };
  const openSettings = () => {
    if (!settings) navigate('/health/settings' + search, { state: { tabId: activeTab, originKey: location.key } });
  };
  const previousTab = layout.tabs.find(tab => tab.id === state?.tabId) ?? layout.tabs.find(tab => tab.id === layout.home);
  const returnToDashboard = () => {
    if (state?.returnToOrigin) return navigate(-1);
    const params = new URLSearchParams(search);
    params.delete('capture');
    params.delete('mealLog');
    navigate({ pathname: tabPath(layout, previousTab.id), search: params.toString() });
  };
  const revealTool = hasCapture(search) ? 'mealLog' : state?.revealTool;

  return (
    <AppThemeProvider pack="health" className="health-theme">
      <AgentConversationProvider conversation={conversation}>
        <DismissStackProvider>
          <AppChrome app="Health" mainRef={mainRef}
            tabs={nav.tabs} activeTab={nav.active} onTabChange={() => setMore(true)}
            headerActions={[
              <span key="follow-ups" ref={setFollowUpTarget} className="health-followups-slot" />,
              <ColorSchemeMenu key="appearance" />,
              <ActionIcon key="settings" className="ds-touch-target" aria-label="Health settings"
                variant="subtle" onClick={openSettings} title={userId + ' · Health settings'}>
                <Avatar size={32} radius="xl" src={'/api/v1/static/img/users/' + encodeURIComponent(userId)} alt={userId}>
                  {userId.slice(0, 1).toUpperCase()}
                </Avatar>
                <span className="health-account-badge"><UiIcon name="settings" size={14} /></span>
              </ActionIcon>,
            ]}>
            {fallback && <Button variant="subtle" mih={44} onClick={returnToDashboard}>Return to dashboard</Button>}
            <AppView active={active} suspendOverlays={overlayOpen}>
              <DashboardHost server={server} guardedLocation={location} owner={userId} layout={layout} tabId={active ? destination.tabId : previousTab.id}
                active={active} detail={detail} revealTool={revealTool} historyState={historyState}
                dispatchHistory={dispatchHistory} onOpenDay={openLog} progressReturn={progressReturn}
                followUpTarget={followUpTarget} onSetupGoals={openGoals} onCoachTap={openCoach}
                onRecordingChange={setRecording} />
            </AppView>
            <Suspense fallback={<LoadingState componentId="HealthShell" regionId="grid"
              placeholder={HealthShellGridShape} waitType="code" label="Health" />}>
              {settings && <Stack>
                <Group>
                  <Button variant="subtle" mih={44} px={4} leftSection={<IconArrowLeft size={16} />} onClick={returnToDashboard}
                    aria-label={'Return to ' + previousTab.label}>{previousTab.label}</Button>
                  {(!tabWith(layout, 'dayInput') || !tabWith(layout, 'mealLog')) &&
                    <Button variant="light" mih={44} onClick={() => navigate('/health/diary' + search)}>Open diary</Button>}
                </Group>
                <HealthSettings recording={recording} owner={userId} server={server} onSetupGoals={openGoals}
                  onDirtyChange={setDirty} onEditingChange={setEditing} />
              </Stack>}
              {auditor && <AuditorPage routeReady={routeReady} />}
              <RouteReady route={viewPath} onReady={setReadyPath} />
            </Suspense>
            <Sheet open={more} title="More" onClose={() => setMore(false)}>
              <Stack gap="xs">
                {nav.all.map(tab => <Button key={tab.id} component={Link} to={tab.href}
                  className="health-more-tab" mih={44} justify="start"
                  aria-current={tab.id === activeTab ? 'page' : undefined}
                  variant={tab.id === activeTab ? 'light' : 'subtle'} onClick={() => setMore(false)}>
                  {tab.label}
                </Button>)}
              </Stack>
            </Sheet>
            <Sheet open={leaving && dirty !== 'saving'} title="Discard dashboard changes?" onClose={stay}>
              <Group>
                <Button mih={44} onClick={stay}>Stay</Button>
                <Button mih={44} color="red" variant="light" onClick={() => setDirty(false)}>Discard</Button>
              </Group>
            </Sheet>
            <GoalEditor open={goals} onClose={() => navigate(-1)} />
            <CoachLauncher open={overlayOpen} onOpen={openCoach} onClose={() => setOverlayOpen(false)}
              blocked={settings || recording || editing || dirty || goals || more}>
              <CoachChat userId={userId} conversation={conversation} variant="overlay" />
            </CoachLauncher>
          </AppChrome>
        </DismissStackProvider>
      </AgentConversationProvider>
    </AppThemeProvider>
  );
};

export default HealthApp;

function HealthAppGridShape() {
  return <GridShape count={4} ratio="2 / 1" />;
}

function HealthShellGridShape() {
  return <GridShape count={4} ratio="2 / 1" />;
}
