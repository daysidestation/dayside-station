import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Anchor, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconArrowBack } from '@tabler/icons-react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ErrorState, LoadingState } from '../../../lib/ui/states.jsx';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import ExposureGatesTable from './ExposureGatesTable.jsx';
import ExposureTriggersTable from './ExposureTriggersTable.jsx';
import PairingsSection from './PairingsSection.jsx';
import PreviewSection from './PreviewSection.jsx';
import { useExposureAutosave } from './useExposureAutosave.js';
import {
  BRIDGE_API, CANDIDATE_PARTS, gateGroups, memberNames, triggerGroups, uniqueIdOf,
} from './haBridgeModel.js';
import './HomeAssistantBridge.scss';

const HOUSEHOLD_PATH = '/api/v1/admin/household';
const STATUS_TEXT = {
  pending: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  retrying: 'Not saved, retrying',
};
const PROVIDER_PATH = '/admin/system/integrations/homeassistant';

function connectionSummary(pairings, connected) {
  if (!pairings?.length) return 'Not paired yet.';
  const instances = pairings.length === 1 ? 'instance' : 'instances';
  return `${connected} of ${pairings.length} paired ${instances} connected.`;
}

function SectionTitle({ title, note }) {
  return (
    <div className="ha-bridge__section-title">
      <Text size="sm" fw={600}>{title}</Text>
      {note && <Text size="xs" c="dimmed">{note}</Text>}
    </div>
  );
}

/** A part of the candidates that did not load: the rest still shows. */
function CandidateNotice({ errors }) {
  if (!errors?.length) return null;
  return errors.map(({ part, code }) => (
    <div key={part} className="ha-bridge__notice" role="note">
      <IconAlertTriangle size={14} aria-hidden="true" />
      <Text size="xs" c="inherit">
        {CANDIDATE_PARTS[part] ?? part} could not be loaded ({code}).
        {' '}What is already shown to Home Assistant stays listed.
      </Text>
    </div>
  ));
}

const KIND_LABELS = { gate: ['Gate', 'Gates list'], trigger: ['Trigger', 'Triggers list'] };

/** `Trigger 2 · triggers[1].type: <reason>`; index is 0-based, null for the whole list. */
function invalidEntryText({ index, kind, field, reason }) {
  const [one, list] = KIND_LABELS[kind] ?? [kind, `${kind} list`];
  const where = Number.isInteger(index) ? `${one} ${index + 1}` : list;
  return `${where} · ${field}: ${reason}`;
}

/**
 * Entries the server skipped when it read the file (a hand edit it could not
 * use). They are not in the page's exposure, so the next save drops them; the
 * folded list says which, so the file can be fixed first.
 */
function InvalidEntriesNotice({ entries }) {
  const count = entries?.length ?? 0;
  if (!count) return null;
  const text = count === 1
    ? '1 entry in the file could not be read and is ignored; saving here will drop it.'
    : `${count} entries in the file could not be read and are ignored; saving here will drop them.`;
  return (
    <div className="ha-bridge__invalid">
      <div className="ha-bridge__notice" role="note">
        <IconAlertTriangle size={14} aria-hidden="true" />
        <Text size="xs" c="inherit">{text}</Text>
      </div>
      <details className="ha-bridge__invalid-details">
        <summary><Text size="xs" c="dimmed" span>Show the entries</Text></summary>
        <ul className="ha-bridge__invalid-list">
          {entries.map(entry => (
            <li key={`${entry.kind}|${entry.index}|${entry.field}`}>
              <Text size="xs" c="dimmed" span>{invalidEntryText(entry)}</Text>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/**
 * What Dayside Station shows Home Assistant: state gates as read-only
 * sensors, triggers HA can press or hear, the paired HA instances, and the
 * manifest HA would read. Every change saves itself.
 */
export default function HomeAssistantBridge() {
  const exposureRead = useApiResource(`${BRIDGE_API}/exposure`);
  const candidatesRead = useApiResource(`${BRIDGE_API}/candidates`);
  const previewRead = useApiResource(`${BRIDGE_API}/preview`);
  const pairingsRead = useApiResource(`${BRIDGE_API}/pairings`);
  const householdRead = useApiResource(HOUSEHOLD_PATH);

  // After a save the file holds only what the page shows: nothing is left unread.
  const [savedOnce, setSavedOnce] = useState(false);
  const onSaved = useCallback(() => {
    setSavedOnce(true);
    previewRead.reload?.();
  }, [previewRead.reload]);
  const { exposure, change, status } = useExposureAutosave(exposureRead.data, { onSaved });
  const invalidEntries = savedOnce ? null : exposureRead.data?.invalid;
  const names = useMemo(() => memberNames(householdRead.data), [householdRead.data]);
  const candidates = candidatesRead.data;
  const gates = useMemo(() => gateGroups({ candidates, exposure, names }), [candidates, exposure, names]);
  const triggers = useMemo(() => triggerGroups({ candidates, exposure }), [candidates, exposure]);
  const pairings = pairingsRead.data;
  const connected = (pairings ?? []).filter(pairing => pairing.connected).length;

  // Learner names first: a default gate name is never built from an id.
  const namesReady = Boolean(householdRead.data) || Boolean(householdRead.error);

  useBreadcrumbLabel(PROVIDER_PATH, 'Home Assistant');
  useBreadcrumbLabel(`${PROVIDER_PATH}/bridge`, 'Dayside Station');

  /** A preview id's name as the page shows it now; null once it is no longer exposed. */
  const nameOf = (uniqueId) => {
    const current = [
      ...(exposure?.gates ?? []).map(gate => [uniqueIdOf('gate', gate), gate.name]),
      ...(exposure?.triggers ?? []).map(trigger => [uniqueIdOf('trigger', trigger), trigger.name]),
    ];
    return current.find(([id]) => id === uniqueId)?.[1] ?? null;
  };

  let body;
  if (exposureRead.error && !exposure) {
    body = <ErrorState error={exposureRead.error} label="The Home Assistant exposure" onRetry={exposureRead.reload} />;
  } else if (!exposure || (candidatesRead.loading && !candidates)) {
    body = <LoadingState componentId="HomeAssistantBridge" regionId="list"
      placeholder={HomeAssistantBridgeListShape} label="Home Assistant exposure" />;
  } else {
    body = (
      <>
        {candidatesRead.error && !candidates && (
          <ErrorState
            error={candidatesRead.error}
            label="The gates and triggers to choose from"
            onRetry={candidatesRead.reload}
          />
        )}
        <InvalidEntriesNotice entries={invalidEntries} />
        <CandidateNotice errors={candidates?.errors} />
        <section aria-label="State gates">
          <SectionTitle title="State gates" note="Read-only sensors: on when the gate is satisfied" />
          <ExposureGatesTable groups={gates} change={change} ready={namesReady} />
        </section>
        <section aria-label="Triggers">
          <SectionTitle title="Triggers" />
          <ExposureTriggersTable groups={triggers} change={change} />
        </section>
      </>
    );
  }

  return (
    <Stack className="ha-bridge" gap="lg">
      <Anchor
        component={Link}
        to={PROVIDER_PATH}
        size="sm"
        className="ha-bridge__back"
      >
        <IconArrowBack size={14} aria-hidden="true" /> Home Assistant
      </Anchor>
      <div className="ha-bridge__header">
        <div>
          <Text size="lg" fw={700}>Dayside Station in Home Assistant</Text>
          <Text size="xs" c="dimmed">
            {connectionSummary(pairings, connected)} Changes save as you make them.
          </Text>
        </div>
        <Text size="xs" c="dimmed" aria-live="polite">{STATUS_TEXT[status] ?? ''}</Text>
      </div>
      {body}
      <PairingsSection pairings={pairings} reload={pairingsRead.reload} />
      <PreviewSection preview={previewRead.data} nameOf={nameOf} />
    </Stack>
  );
}

function HomeAssistantBridgeListShape() {
  return <ListShape count={5} detail trailing />;
}
