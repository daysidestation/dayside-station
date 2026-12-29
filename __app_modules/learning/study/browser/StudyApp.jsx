import '@mantine/core/styles.css';
import '@fontsource/bitter/400.css';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { ActionIcon, Group } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { parseChrome } from '@/lib/ui/chrome/config.js';
import { useRouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
import { browserPreference } from '@/lib/browserPreference.js';
import { AppChrome, AppThemeProvider, DismissStackProvider, Sheet, UiIcon } from '@/lib/ui';
import { getUser, subscribeToken } from '@/lib/auth.js';
import { AccessSessionContext, scopedSessionKey } from '@/modules/Auth/useAccessSession.js';
import { useVisibleRefresh } from '@/lib/hooks/useVisibleRefresh.js';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { StudyPlayerWindow } from './playback/StudyPlayerWindow.jsx';
import { StudyDashboard } from './dashboard/StudyDashboard.jsx';
import { useStudyLayout } from './dashboard/useStudyLayout.js';
import { StudyPlayback } from './playback/StudyPlayback.jsx';
import { defaultLayout } from './dashboard/defaultLayout.js';
import { accessDenied, refreshStudySource } from './dashboard/useStudySource.js';
import config from './chrome.yml?raw';
import './study.scss';

const chrome = parseChrome(config, 'study', []);

function Dashboard({ scope }) {
  const preferences = useStudyLayout(scope);
  const catalog = useApiResource('/api/v1/content/study/catalog', { dedupe: false, clearDataOnError: accessDenied });
  const { poll } = catalog;
  useVisibleRefresh({ reload: poll, refreshOnFocus: true, intervalMs: 60000 });
  useEffect(() => {
    const refresh = () => poll();
    window.addEventListener('study:access-changed', refresh);
    return () => window.removeEventListener('study:access-changed', refresh);
  }, [poll]);
  return <StudyShell scope={scope} {...preferences} sources={catalog.data?.sources}
    catalogError={catalog.data ? null : catalog.error} refreshCatalog={catalog.reload} />;
}

export default function StudyApp() {
  useDocumentTitle(chrome.name);
  const session = useContext(AccessSessionContext);
  const [legacy, setLegacy] = useState(getUser);
  useEffect(() => subscribeToken(() => setLegacy(getUser())), []);
  const owner = session?.personId ?? legacy?.sub;
  const household = session?.householdId ?? legacy?.hid;
  const key = session ? scopedSessionKey(session) : JSON.stringify([owner, household, legacy?.sid]);
  const scope = useMemo(() => ({ owner, household }), [owner, household]);
  const popup = new URLSearchParams(useLocation().search).get('mode') === 'player';
  return <AppThemeProvider pack="health" className="study-theme">
    <DismissStackProvider key={key}>
      {popup ? <StudyPlayerWindow scope={scope} /> : <Dashboard scope={scope} />}
    </DismissStackProvider>
  </AppThemeProvider>;
}

export function StudyShell({ scope, sources, catalogError, refreshCatalog, server, error, save, reload }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [dirty, setDirty] = useState(false);
  const { leaving, stay } = useRouteLeaveGuard(!!dirty);
  const account = JSON.stringify([scope.household, scope.owner]);
  const previous = useMemo(() => browserPreference('study:list:' + account, null).read(), [account]);
  const defaults = defaultLayout((sources ?? []).map(item => item.name), previous);
  const layout = server?.layout ?? defaults;
  const params = new URLSearchParams(location.search);
  const tab = layout?.tabs.find(item => item.id === params.get('tab')) ?? layout?.tabs.find(item => item.id === layout.home);
  const settings = params.get('settings') === '1';
  const canEdit = defaults && server && server.status !== 'invalid';
  const refresh = useCallback(name => refreshStudySource(scope, name), [scope]);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function destination(id, edit = false) {
    const query = new URLSearchParams(location.search);
    query.set('tab', id);
    if (edit) query.set('settings', '1');
    else query.delete('settings');
    return { pathname: location.pathname, search: query.toString(), hash: location.hash };
  }
  const openSettings = () => navigate(destination(tab.id, true), { state: { studyOrigin: true } });
  const done = () => location.state?.studyOrigin ? navigate(-1) : navigate(destination(tab.id), { replace: true });
  const tabs = !settings && layout?.tabs.length > 1
    ? layout.tabs.map(({ id, label }) => ({ id, label, href: destination(id) })) : [];

  return <AppChrome app={chrome.name} {...chrome.layout} appearance={chrome.header.appearance} tabs={tabs} activeTab={tab?.id}
    headerActions={canEdit && !settings && <ActionIcon variant="subtle" aria-label="Study settings"
      title="Study settings" className="ds-touch-target" onClick={openSettings}><UiIcon name="settings" /></ActionIcon>}>
    <StudyPlayback scope={scope} onChange={refresh}>
      <StudyDashboard {...{ tab, scope, sources, server, settings, canEdit, openSettings, error,
        catalogError, refreshCatalog, defaults, save, reload, done, setDirty }} />
    </StudyPlayback>
    <Sheet open={!!leaving && dirty !== 'saving'} title="Discard dashboard changes?" onClose={stay}>
      <Group><Button onClick={stay}>Stay</Button><Button variant="secondary" onClick={() => setDirty(false)}>Discard</Button></Group>
    </Sheet>
  </AppChrome>;
}
