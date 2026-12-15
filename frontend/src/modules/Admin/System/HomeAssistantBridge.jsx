import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Anchor, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconArrowBack } from '@tabler/icons-react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ErrorState, LoadingState } from '../../../lib/ui/states.jsx';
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
const STATUS_TEXT = { saving: 'Saving…', saved: 'Saved' };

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

  const { exposure, change, status } = useExposureAutosave(exposureRead.data, { onSaved: previewRead.reload });
  const names = useMemo(() => memberNames(householdRead.data), [householdRead.data]);
  const candidates = candidatesRead.data;
  const gates = useMemo(() => gateGroups({ candidates, exposure, names }), [candidates, exposure, names]);
  const triggers = useMemo(() => triggerGroups({ candidates, exposure }), [candidates, exposure]);
  const pairings = pairingsRead.data;
  const connected = (pairings ?? []).filter(pairing => pairing.connected).length;

  // Learner names first: a default gate name is never built from an id.
  const namesReady = Boolean(householdRead.data) || Boolean(householdRead.error);

  /** A preview id's name as the page shows it now, else as loaded; null if neither knows it. */
  const nameOf = (uniqueId) => {
    const current = [
      ...(exposure?.gates ?? []).map(gate => [uniqueIdOf('gate', gate), gate.name]),
      ...(exposure?.triggers ?? []).map(trigger => [uniqueIdOf('trigger', trigger), trigger.name]),
    ];
    const live = current.find(([id]) => id === uniqueId);
    if (live) return live[1];
    const loaded = [...(exposureRead.data?.gates ?? []), ...(exposureRead.data?.triggers ?? [])];
    return loaded.find(entry => entry.uniqueId === uniqueId)?.name ?? null;
  };

  let body;
  if (exposureRead.error && !exposure) {
    body = <ErrorState error={exposureRead.error} label="The Home Assistant exposure" onRetry={exposureRead.reload} />;
  } else if (!exposure || (candidatesRead.loading && !candidates)) {
    body = <LoadingState label="Home Assistant exposure" />;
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
        to="/admin/system/integrations/homeassistant"
        size="sm"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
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
