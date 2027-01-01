import { FormShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { lazy, Suspense, useContext, useState } from 'react';
import { LayoutEditor } from '../dashboard/editor/LayoutEditor.jsx';
import { canEditLayout, useLayoutSave } from '../dashboard/editor/useLayoutSave.js';
import { useNavigate } from 'react-router-dom';
import { Button, Text } from '@mantine/core';
import { IconChartBar, IconLayoutDashboard, IconPhoto, IconTarget, IconZoomCheck } from '@tabler/icons-react';
import './HealthSettings.scss';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { Sheet, SectionCard, LoadingState, ErrorState, useRetryRegion } from "../../../../../frontend/src/lib/ui/index.js";
import { useCleanup, CleanupQuestions } from "./CleanupQuestions.jsx";
import { formatUsd, formatWhen, spentToday } from "../auditor/auditorFormat.js";
import { useAuditorSpend } from "../auditor/useAuditorSpend.js";
import HealthDisplaySettings from "../display/HealthDisplaySettings.jsx";
import { ArtworkQueue } from "./ArtworkQueue.jsx";
import { AiUsageCard } from "../ai-usage/AiUsageCard.jsx";

const LoginScreen = lazy(() => import('@/modules/Auth/LoginScreen.jsx'));

function HealthAccount({ owner, recording }) {
  const auth = useContext(PublicAuthContext);
  const [switching, setSwitching] = useState(false);
  const canSwitch = !recording && auth?.data && !auth.data.station && !auth.data.needsSetup;
  return <header className="health-settings__header">
    <div>
      <h1>Settings</h1>
      {owner && <span>Health profile · <strong>{owner}</strong></span>}
    </div>
    {canSwitch && <Button variant="subtle" onClick={() => setSwitching(true)}>Switch account</Button>}
    <Sheet title="Switch account" open={canSwitch && switching} onClose={() => setSwitching(false)}>
      {switching && <Suspense fallback={<LoadingState componentId="HealthAccount" regionId="form"
        placeholder={HealthAccountFormShape} waitType="code" label="Sign in" />}>
        <Text size="sm">Signing in changes the account for this browser. Unsent drafts will be lost.</Text>
        <LoginScreen onLogin={() => window.location.replace('/health')} />
      </Suspense>}
    </Sheet>
  </header>;
}

function SettingRow({ icon: Icon, label, description, action, onClick }) {
  return <div className="health-settings__row">
    <Icon size={20} stroke={1.6} aria-hidden="true" />
    <div>
      <strong>{label}</strong>
      <span>{description}</span>
    </div>
    {action && <Button variant="subtle" onClick={onClick}>{action}</Button>}
  </div>;
}

function AuditorStatus({ resource }) {
  const spend = useAuditorSpend(resource);
  const navigate = useNavigate();
  const { regionProps, retry } = useRetryRegion(resource.reload, !resource.data && resource.loading);
  if (!resource.data) return <div role="group" aria-label="Nutrition cleanup" {...regionProps}>
    {resource.error ? <ErrorState error={resource.error} onRetry={retry} label="Cleanup settings" /> : <LoadingState componentId="AuditorStatus" regionId="form"
      placeholder={AuditorStatusFormShape} label="Cleanup settings" />}
  </div>;
  const { settings } = resource.data;
  const lastRun = resource.data.runs[0];
  const today = spentToday(spend.data);
  const state = !settings.enabled ? 'Off' : settings.dryRun ? 'Preview only' : 'On';
  const statusLine = [state, lastRun ? `Last run ${formatWhen(lastRun.completedAt || lastRun.createdAt)}` : 'No runs yet',
    Number.isFinite(today) ? `${formatUsd(today, 2)} today` : null].filter(Boolean).join(' · ');
  return <div role="group" aria-label="Nutrition cleanup" {...regionProps}>
    <SettingRow icon={IconZoomCheck} label="Nutrition cleanup" description={statusLine}
      action="Open auditor" onClick={() => navigate('/health/auditor')} />
    <CleanupQuestions resource={resource} />
  </div>;
}

export function CleanupSettings() {
  const resource = useCleanup();
  const [report, setReport] = useState(null);
  return <section aria-label="Cleanup settings">
    <h2>Food log tools</h2>
    <AuditorStatus resource={resource} />
    <SettingRow icon={IconChartBar} label="AI usage" description="Calls and costs over the last 30 days"
      action="View usage" onClick={() => setReport('usage')} />
    <SettingRow icon={IconPhoto} label="Artwork queue" description="Missing food images and recent fixes"
      action="View queue" onClick={() => setReport('artwork')} />
    <Sheet open={!!report} hideTitle title={report === 'usage' ? 'AI usage' : 'Artwork queue'} onClose={() => setReport(null)}>
      {report === 'usage' && <AiUsageCard compact />}
      {report === 'artwork' && <ArtworkQueue />}
    </Sheet>
  </section>;
}

function DashboardEditor({ owner, server, onDirtyChange, onDone }) {
  const { save, reload, error } = useLayoutSave(owner, server);
  const path = error?.body?.issues?.[0]?.path;
  const safePath = /^(?:\$|home|version|coach|tabs(?:\[\d{1,2}\](?:\.(?:label|id|tiles|(?:rows|phone)(?:\[\d{1,2}\])?))?)?)$/;
  return <>
    <LayoutEditor server={server} onDirtyChange={onDirtyChange} onDone={onDone}
      onSave={save} onReload={reload} />
    {error?.reloadFailed && <Text role="alert">Could not reload. Your changes are still here.</Text>}
    {error?.status === 401 && <Text role="alert">Sign in to save your layout.</Text>}
    {error?.status === 422 && typeof path === 'string' && safePath.test(path) &&
      <Text role="alert">Check the layout at {path}.</Text>}
  </>;
}

function AccountSettings({ owner, recording, server, onSetupGoals, onDirtyChange, onEditingChange }) {
  const [editing, setEditing] = useState(false);
  const editable = owner && canEditLayout(server);
  function toggle(open) {
    setEditing(open);
    onEditingChange?.(open);
    if (!open) onDirtyChange?.(false);
  }
  const warning = server?.status === 'invalid' ? 'The saved dashboard layout is invalid.'
    : server?.status === 'unavailable' ? 'The saved dashboard layout is unavailable.'
      : 'Dashboard editing is unavailable on this server.';
  if (editing) return <SectionCard title="Dashboard layout">
    <DashboardEditor owner={owner} server={server}
      onDirtyChange={onDirtyChange} onDone={() => toggle(false)} />
  </SectionCard>;
  return <div className="health-settings">
    <HealthAccount owner={owner} recording={recording} />
    <div className="health-settings__groups">
      <section aria-label="Preferences">
        <h2>Preferences</h2>
        {onSetupGoals && <SettingRow icon={IconTarget} label="Goals" description="Weight, weekly rate and calorie limits"
          action="Edit goals" onClick={onSetupGoals} />}
        <SettingRow icon={IconLayoutDashboard} label="Dashboard layout"
          description={editable ? (server.status === 'custom' ? 'Custom tabs and tiles' : 'Default tabs and tiles') : warning + ' The default layout is read-only.'}
          action={editable && 'Edit dashboard'} onClick={() => toggle(true)} />
        <HealthDisplaySettings />
      </section>
      <CleanupSettings />
    </div>
  </div>;
}

export function HealthSettings(props) {
  return <AccountSettings key={props.owner} {...props} />;
}

export default HealthSettings;

function HealthAccountFormShape() {
  return <FormShape count={2} />;
}

function AuditorStatusFormShape() {
  return <FormShape count={2} inline />;
}
