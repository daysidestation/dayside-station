import React, { useMemo } from 'react';
import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { AppThemeProvider } from '../lib/ui/AppThemeProvider.jsx';
import { ADMIN_PACK } from '../modules/Admin/adminTheme.js';
import AdminSessionBoundary from '../modules/Admin/shared/AdminSessionBoundary.jsx';
import { AdminNavigationType, useHeldRoute } from '../modules/Admin/shared/heldRoute.js';
import { LoadingState } from '../lib/ui/states.jsx';
import { PublicAuthContext } from '../modules/Auth/PublicAuthContext.jsx';
import getLogger from '../lib/logging/Logger.js';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import AdminLayout from '../modules/Admin/AdminLayout.jsx';
import ListsIndex from "../../../__capabilities/content-catalog/browser/admin-lists.mjs";
import ListsFolder from "../../../__capabilities/content-catalog/browser/admin-folder.mjs";
import { ArtLibrary } from "../../../__app_modules/media/art/browser/admin/index.js";
import { SheetMusicLibrary, SheetMusicScore } from "../../../__app_modules/learning/piano/browser/admin/index.js";
import AppConfigEditor from '../modules/Admin/Apps/AppConfigEditor.jsx';
import ConfigIndex from '../modules/Admin/Config/ConfigIndex.jsx';
import ConfigFileEditor from '../modules/Admin/Config/ConfigFileEditor.jsx';
import Director from '../modules/Admin/Director/Director.jsx';
import VirtualDevices from '../modules/Admin/VirtualDevices/VirtualDevices.jsx';
import SchedulerIndex from '../modules/Admin/Scheduler/SchedulerIndex.jsx';
import JobDetail from '../modules/Admin/Scheduler/JobDetail.jsx';
import ApiExplorer from '../modules/Admin/Explorer/ApiExplorer.jsx';
import AccessSettings from '../modules/Admin/Household/AccessSettings.jsx';
import AccessHome from '../modules/Admin/Access/AccessHome.jsx';
import OperationPage from '../modules/Admin/Access/OperationPage.jsx';
import PermissionPage from '../modules/Admin/Access/PermissionPage.jsx';
import RolePage from '../modules/Admin/Access/RolePage.jsx';
import { NewRolePage } from '../modules/Admin/Access/RoleEditing.jsx';
import GroupPage, { NewGroupPage } from '../modules/Admin/Access/GroupPage.jsx';
import PolicyHistory from '../modules/Admin/Access/PolicyHistory.jsx';
import SystemPage from '../modules/Admin/Access/SystemPage.jsx';
import AccessNotFound from '../modules/Admin/Access/AccessNotFound.jsx';
import PrincipalPage from '../modules/Admin/Access/PrincipalPage.jsx';
import LegacyAccessRoute from '../modules/Admin/Access/LegacyAccessRoute.jsx';
import AccessLayout, { ToList } from '../modules/Admin/Access/AccessLayout.jsx';
import { CatalogPage, IndexPage } from '../modules/Admin/Access/AccessLists.jsx';
import WarningsPage from '../modules/Admin/Access/WarningsPage.jsx';
import FeaturesIndex from '../modules/Admin/Household/FeaturesIndex.jsx';
import AppSetup from '../modules/Admin/Household/AppSetup.jsx';
import StarterLibrary from '../modules/Admin/Household/StarterLibrary.jsx';
import MembersIndex from '../modules/Admin/Household/MembersIndex.jsx';
import MemberEditor from '../modules/Admin/Household/MemberEditor.jsx';
import NfcTags from "../modules/Admin/Household/NfcTags.jsx";
import DevicesIndex from '../modules/Admin/Household/DevicesIndex.jsx';
import HardwareCheck from '../modules/Admin/Household/HardwareCheck.jsx';
import SessionsIndex, { SessionRevocationProvider } from '../modules/Admin/Household/SessionsIndex.jsx';
import ScreensIndex from '../modules/Admin/Household/ScreensIndex.jsx';
import DeviceEditor from '../modules/Admin/Household/DeviceEditor.jsx';
import DeviceConsole from '../modules/Admin/Household/DeviceConsole.jsx';
import IntegrationsIndex from '../modules/Admin/System/IntegrationsIndex.jsx';
import IntegrationDetail from '../modules/Admin/System/IntegrationDetail.jsx';
import HomeAssistantBridge from '../modules/Admin/System/HomeAssistantBridge.jsx';
import NotificationsIndex from '../modules/Admin/Notifications/NotificationsIndex.jsx';
import { AgentsIndex, AgentDetail } from "../../../__capabilities/agent-runtime/browser/admin.mjs";
import { AgentDashboard, HealthCoachConfigTab } from "../../../__app_modules/wellness/health/browser/admin.mjs";
import { AgendasIndex, agendaPageForMenu, AgendaSeriesRoute, AgendaPlanRoute, AgendaWeekRoute } from "../../../__app_modules/household/agenda/browser/admin.mjs";
import { AGENDA_ADMIN_APP_ROUTES, agendaEditorUrl, agendaPages } from "../../../__app_modules/household/agenda/portable/agendaRoutes.mjs";
import { CharadesParticipantSettings, defaultParticipantSettings, parametersOf, remapParticipantKeys } from "../../../__app_modules/games/party-games/browser/participant-settings.mjs";
import { createParameterEditorRegistry } from "../composition/participants/ParameterEditor.js";
import { CharadesItemParams } from "../../../__app_modules/games/party-games/browser/item-params.mjs";
import { registerItemParams } from "../../../__capabilities/content-catalog/browser/admin.mjs";
import GamesIndex from "../../../__app_modules/games/party-games/browser/admin-games.mjs";
import ConsoleDetail from "../../../__app_modules/games/party-games/browser/admin-console.mjs";
import { ContentFilterLibrary, ContentFilterReview } from "../modules/Admin/ContentFilter/ContentFilterAdmin.jsx";
import {datedLessons} from '../composition/LessonPlanner.jsx';
import { LearningAdmin } from "../composition/learning.jsx";
import { ContentSegmentsLibrary, ContentSegmentsEditor } from "../modules/Admin/ContentSegments/ContentSegmentsAdmin.jsx";
import PlaybackHubPage from "../../../__app_modules/media/media/browser/admin/playback-hub/PlaybackHubPage.jsx";
import SchoolVirtualConsole from "../../../__app_modules/learning/school/browser/admin-console.mjs";
import SchoolReviewQueue from "../../../__app_modules/learning/school/browser/admin-review.mjs";
import SchoolSessionHistory from "../../../__app_modules/learning/school/browser/admin-history.mjs";
import SchoolCurriculumPlanner from "../../../__app_modules/learning/school/browser/admin-curriculum.mjs";
import { EconomyGems, EconomyOverview, EconomyKids, EconomyWaiting, EconomyLedger, EconomySettings, EconomyCorrections, EconomyWhy, EconomyRollout } from "../../../__app_modules/money/economy/browser/admin.mjs";
import ComboboxTestPage from '../modules/Admin/TestHarness/ComboboxTestPage.jsx';
import { Notifications } from '@mantine/notifications';
import './AdminApp.scss';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';

// Parameter editors plug in by item type (id and version); the planner names none.
const parameterEditors = createParameterEditorRegistry([
  { itemType:{id:'party-games',version:1}, Panel:CharadesParticipantSettings, defaultSettings:defaultParticipantSettings, remapParticipantKeys, parametersOf },
]);

registerItemParams({
  id: 'charades', label: 'Charades',
  matches: input => /^app:party-games\/charades:/.test(input),
  summary: p => (p.clue_modes && typeof p.clue_modes === 'object' ? `${Object.keys(p.clue_modes).length} clue modes preset` : 'not set'),
  Editor: CharadesItemParams,
});

const StudioCueReview = import.meta.env.VITE_PRIVATE_STUDIO === '1'
  ? React.lazy(() => import('../modules/DirectorPresentation/StudioCueReview.jsx'))
  : null;

/** Two pages send by themselves: the film review once its film has loaded, the segment editor to
 * autosave. They close while the next address is checked. A parent route, so that each page's own
 * route still names the page the access inventory reviewed. */
function ClosedWhileHeld() {
  return React.useContext(PublicAuthContext)?.pending ? <LoadingState label="page" /> : <Outlet />;
}

function AdminApp() {
  useDocumentTitle('Admin');
  const logger = useMemo(() => getLogger().child({ app: 'admin', sessionLog: true }), []);
  const route = useHeldRoute();

  React.useEffect(() => {
    logger.info('admin.app.mounted');
  }, [logger]);

  return (
    <AppThemeProvider pack={ADMIN_PACK} className="admin-theme" scopeId="admin-theme">
      <div id="admin-portals" inert={route.held ? '' : undefined} />
      <Notifications position="bottom-right" autoClose={3000} />
      <div className="App admin-app">
        <AdminSessionBoundary>
          <AdminNavigationType.Provider value={route.type}>
          <Routes location={route.location}>
            {/* Test routes - outside AdminLayout */}
            <Route path="test/combobox" element={<ComboboxTestPage />} />

            <Route element={<SessionRevocationProvider><AdminLayout /></SessionRevocationProvider>}>
              {import.meta.env.VITE_PRIVATE_STUDIO === '1' && <Route path="director/audio" element={
                <React.Suspense fallback={<p>Loading cue review…</p>}><StudioCueReview /></React.Suspense>
              } />}
              {/* The demo household only; see Director.jsx for every other one. */}
              <Route path="director" element={<Director />} />
              <Route path="virtual-devices" element={<VirtualDevices />} />
              <Route index element={<Navigate to="content/lists/menus" replace />} />
              <Route path="content/lists/:type" element={<ListsIndex />} />
              <Route path="content/lists/:type/:name" element={<ListsFolder resolveListEditor={agendaEditorUrl} agendasIndexUrl={agendaPages.index()} pageForMissingMenu={agendaPageForMenu} />} />
              <Route path={AGENDA_ADMIN_APP_ROUTES.index} element={<AgendasIndex />} />
              <Route path={AGENDA_ADMIN_APP_ROUTES.series} element={<AgendaSeriesRoute editors={{...parameterEditors,dated:datedLessons}} />} />
              <Route path={AGENDA_ADMIN_APP_ROUTES.week} element={<AgendaWeekRoute />} />
              <Route path={AGENDA_ADMIN_APP_ROUTES.plan} element={<AgendaPlanRoute />} />
              <Route path="content/games" element={<GamesIndex />} />
              <Route path="content/games/:consoleId" element={<ConsoleDetail />} />
              <Route path="content/art" element={<ArtLibrary />} />
              <Route path="content/sheet-music" element={<SheetMusicLibrary />} />
              <Route path="content/sheet-music/view/*" element={<SheetMusicScore />} />
              <Route path="content/filter" element={<ContentFilterLibrary />} />
              <Route element={<ClosedWhileHeld />}>
                <Route path="content/filter/:ratingKey/:rowId?" element={<ContentFilterReview />} />
              </Route>
              <Route path="content/lessons" element={<LearningAdmin />} />
              <Route path="content/segments" element={<ContentSegmentsLibrary />} />
              <Route element={<ClosedWhileHeld />}>
                <Route path="content/segments/edit" element={<ContentSegmentsEditor />} />
              </Route>
              {/* Apps */}
              <Route path="apps/:appId" element={<AppConfigEditor />} />

              {/* Household */}
              {/* Every Access page sits in one frame: the bar with the ten places, the search and the mode. */}
              <Route element={<AccessLayout />}>
                <Route path="access" element={<AccessHome />} />
                <Route path="access/people" element={<IndexPage key="person" kind="person" />} />
                <Route path="access/screens" element={<IndexPage key="screen" kind="screen" />} />
                <Route path="access/services" element={<IndexPage key="service" kind="service" />} />
                <Route path="access/roles" element={<IndexPage key="role" kind="role" />} />
                <Route path="access/roles/new" element={<NewRolePage />} />
                <Route path="access/groups" element={<ToList kind="group" />} />
                <Route path="access/groups/new" element={<NewGroupPage />} />
                <Route path="access/permissions" element={<CatalogPage key="permission" kind="permission" />} />
                <Route path="access/apis" element={<CatalogPage key="operation" kind="operation" />} />
                <Route path="access/views" element={<CatalogPage key="view" kind="view" />} />
                <Route path="access/warnings" element={<WarningsPage />} />
                <Route path="access/history" element={<PolicyHistory />} />
                <Route path="access/system" element={<SystemPage />} />
                <Route path="access/operation/:id" element={<OperationPage />} />
                <Route path="access/permission/:id" element={<PermissionPage />} />
                <Route path="access/role/:id" element={<RolePage />} />
                <Route path="access/group/:id" element={<GroupPage />} />
                <Route path="access/person/:id" element={<PrincipalPage key="person" kind="person" />} />
                <Route path="access/screen/:id" element={<PrincipalPage key="screen" kind="screen" />} />
                <Route path="access/service/:id" element={<PrincipalPage key="service" kind="service" />} />
                <Route path="access/operation" element={<ToList kind="operation" />} />
                <Route path="access/permission" element={<ToList kind="permission" />} />
                <Route path="access/role" element={<ToList kind="role" />} />
                <Route path="access/person" element={<ToList kind="person" />} />
                <Route path="access/screen" element={<ToList kind="screen" />} />
                <Route path="access/service" element={<ToList kind="service" />} />
                <Route path="access/group" element={<ToList kind="group" />} />
                <Route path="access/new-role" element={<Navigate to="/admin/access/roles/new" replace />} />
                <Route path="access/*" element={<AccessNotFound />} />
              </Route>
              <Route path="household/access" element={<LegacyAccessRoute><AccessSettings /></LegacyAccessRoute>} />
              <Route path="household/access/:section" element={<LegacyAccessRoute><AccessSettings /></LegacyAccessRoute>} />
              <Route path="household/features" element={<FeaturesIndex />} />
              <Route path="household/setup" element={<AppSetup />} />
              <Route path="household/starter-library" element={<StarterLibrary />} />
              <Route path="household/members" element={<MembersIndex />} />
              <Route path="household/members/:username" element={<MemberEditor />} />
              <Route path="household/sessions" element={<SessionsIndex />} />
              <Route path="household/screens" element={<ScreensIndex />} />
              <Route path="household/nfc" element={<NfcTags />} />
              <Route path="household/devices" element={<DevicesIndex />} />
              <Route path="household/hardware-check" element={<HardwareCheck />} />
              <Route path="household/devices/:deviceId/console" element={<DeviceConsole />} />
              <Route path="household/devices/:deviceId" element={<DeviceEditor />} />

              {/* Economy */}
              <Route path="economy" element={<EconomyOverview />} />
              <Route path="economy/kids" element={<EconomyKids />} />
              <Route path="economy/kids/:id" element={<EconomyKids />} />
              <Route path="economy/waiting" element={<EconomyWaiting />} />
              <Route path="economy/ledger" element={<EconomyLedger />} />
              <Route path="economy/gems" element={<EconomyGems />} />
              <Route path="economy/settings" element={<EconomySettings />} />
              <Route path="economy/settings/:area" element={<EconomySettings />} />
              <Route path="economy/corrections" element={<EconomyCorrections />} />
              <Route path="economy/why" element={<EconomyWhy />} />
              <Route path="economy/rollout" element={<EconomyRollout />} />

              {/* Agents */}
              <Route path="agents" element={<AgentsIndex />} />
              <Route
                path="agents/health-coach"
                element={(
                  <AgentDetail
                    agentId="health-coach"
                    ConfigView={HealthCoachConfigTab}
                    DashboardView={AgentDashboard}
                  />
                )}
              />
              <Route path="agents/:agentId" element={<AgentDetail />} />

              {/* Playback Hub */}
              <Route path="playback-hub" element={<PlaybackHubPage />} />

              {/* School — the virtual device console for the physical
                  learning console. Its API is mounted only when school.yml
                  sets virtualDevices: true, so the page reports "not wired"
                  rather than breaking on a real deployment. */}
              <Route path="school/virtual-console" element={<SchoolVirtualConsole />} />

              {/* The parent surfaces over the same lifecycle. Unlike the
                  virtual console these are for a real household: the review
                  queue is where a grown-up marks paper the machine would not
                  score, and until it existed that queue had no door. */}
              <Route path="school/review" element={<SchoolReviewQueue />} />
              <Route path="school/sessions" element={<SchoolSessionHistory />} />
              <Route path="school/planning" element={<SchoolCurriculumPlanner />} />

              <Route path="developer/api-explorer" element={<LegacyAccessRoute><ApiExplorer /></LegacyAccessRoute>} />

              {/* System */}
              <Route path="system/integrations" element={<IntegrationsIndex />} />
              <Route path="system/integrations/homeassistant/bridge" element={<HomeAssistantBridge />} />
              <Route path="system/integrations/:provider" element={<IntegrationDetail />} />
              <Route path="system/scheduler" element={<SchedulerIndex />} />
              <Route path="system/scheduler/:jobId" element={<JobDetail />} />
              <Route path="system/config" element={<ConfigIndex />} />
              <Route path="system/config/*" element={<ConfigFileEditor />} />
              <Route path="system/notifications" element={<NotificationsIndex />} />
              <Route path="*" element={<Navigate to="content/lists/menus" replace />} />
            </Route>
          </Routes>
          </AdminNavigationType.Provider>
        </AdminSessionBoundary>
      </div>
    </AppThemeProvider>
  );
}

export default AdminApp;
