import { useState } from 'react';
import { LayoutEditor } from '../dashboard/editor/LayoutEditor.jsx';
import { canEditLayout, useLayoutSave } from '../dashboard/editor/useLayoutSave.js';
import { useNavigate } from 'react-router-dom';
import { Button, Group, Stack, Text } from '@mantine/core';
import { SectionCard, LoadingState, ErrorState, useRetryRegion } from "../../../../../frontend/src/lib/ui/index.js";
import { useCleanup, CleanupQuestions } from "./CleanupQuestions.jsx";
import { formatUsd, formatWhen, spentToday } from "../auditor/auditorFormat.js";
import { useAuditorSpend } from "../auditor/useAuditorSpend.js";
import HealthDisplaySettings from "../display/HealthDisplaySettings.jsx";
import { ArtworkQueue } from "./ArtworkQueue.jsx";
import { AiUsageCard } from "../ai-usage/AiUsageCard.jsx";

/** Settings' view of the nutrition auditor: a status line and the way into the auditor page, where its controls live. */
export function CleanupSettings() {
  const resource = useCleanup();
  const spend = useAuditorSpend(resource);
  const navigate = useNavigate();
  const { regionProps, retry } = useRetryRegion(resource.reload, !resource.data && resource.loading);
  if (!resource.data) return <Stack component="section" {...regionProps} aria-label="Cleanup settings" gap="md">
    {resource.error ? <ErrorState error={resource.error} onRetry={retry} label="Cleanup settings" /> : <LoadingState label="Cleanup settings" />}
  </Stack>;
  const { settings } = resource.data;
  const lastRun = resource.data.runs[0];
  const today = spentToday(spend.data);
  const state = !settings.enabled ? 'Off' : settings.dryRun ? 'Preview only' : 'On';
  const statusLine = [state, lastRun ? `Last run ${formatWhen(lastRun.completedAt || lastRun.createdAt)}` : 'No runs yet',
    Number.isFinite(today) ? `${formatUsd(today, 2)} today` : null].filter(Boolean).join(' · ');
  return <Stack component="section" {...regionProps} aria-label="Cleanup settings" gap="md">
    <SectionCard title="Nutrition cleanup">
      <Stack gap="md">
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Text size="sm" c="dimmed">{statusLine}</Text>
          <Button size="xs" variant="light" onClick={() => navigate('/health/auditor')}>Open auditor</Button>
        </Group>
        <Text size="sm">Scans count immediately as estimates. Cleanup can refine provisional entries for 72 hours using capture evidence and older meals as reference. It preserves your corrections and never invents consumption. Its switches, spend and every change it made are in the auditor.</Text>
      </Stack>
    </SectionCard>
    <AiUsageCard compact />
    <CleanupQuestions resource={resource} />
    <ArtworkQueue />
  </Stack>;
}

function DashboardEditor({ owner, server, onDirtyChange, onCancel }) {
  const { save, reload, pending, error } = useLayoutSave(owner, server);
  const path = error?.body?.issues?.[0]?.path;
  const safePath = /^(?:\$|home|version|coach|tabs(?:\[\d{1,2}\](?:\.(?:label|id|tiles|(?:rows|phone)(?:\[\d{1,2}\])?))?)?)$/;
  return <>
    <LayoutEditor server={server} onDirtyChange={onDirtyChange} onCancel={onCancel}
      pending={pending} error={error} onSave={save} onReload={reload} />
    {error?.reloadFailed && <Text role="alert">Could not reload. Your changes are still here.</Text>}
    {error?.status === 401 && <Text role="alert">Sign in to save your layout. Your draft is still here.</Text>}
    {error?.status === 422 && typeof path === 'string' && safePath.test(path) &&
      <Text role="alert">Check the layout at {path}.</Text>}
  </>;
}

function AccountSettings({ owner, server, onSetupGoals, onDirtyChange, onEditingChange }) {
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
  return <Stack gap="md">
    <SectionCard title="Dashboard layout">
      {!editable && <Text size="sm">{warning} The default layout is read-only.</Text>}
      {editing ? <DashboardEditor owner={owner} server={server}
        onDirtyChange={onDirtyChange} onCancel={() => toggle(false)} />
        : editable && <Button mih={44} variant="light" onClick={() => toggle(true)}>Edit dashboard</Button>}
    </SectionCard>
    {!editing && <>
      {onSetupGoals && <SectionCard title="Goals">
        <Button mih={44} variant="light" onClick={onSetupGoals}>Edit goals</Button>
      </SectionCard>}
      <HealthDisplaySettings />
      <CleanupSettings />
    </>}
  </Stack>;
}

export function HealthSettings(props) {
  return <AccountSettings key={props.owner} {...props} />;
}

export default HealthSettings;
