import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';
import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { useSchoolResource } from '../runtime/useSchoolResource.js';
import { useSchoolSurface } from '../portal/SchoolSurface.jsx';
import { useSchoolAdminApi } from '../runtime/useSchoolFeatureApi.js';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import SchoolAdminFrame from './SchoolAdminFrame.jsx';
/**
 * SessionHistory — what a learner has actually done, per unit, as threads.
 *
 * The point of this screen is the LINEAGE. A child who failed a unit and was
 * given a fresh sheet has one story, not two rows: the console records that with
 * `remediationOf` on the retry's `created` event, and this page follows it so a
 * parent reads "Attempt 1 — needs remediation → Attempt 2 — passed" in one card.
 *
 * Every row costs one index read plus one event read per session, because the
 * index carries none of the detail (see `sessionLineage.js` for exactly why).
 * That fan-out is bounded by one learner's history and is done in parallel; a
 * single session whose log will not load is reported against that session
 * instead of blanking the page.
 *
 * READ-ONLY. Nothing on this screen writes, so nothing here is adult-gated —
 * the write surfaces are the review queue and the planner.
 *
 * @module Admin/School/SessionHistory
 */
import { useState } from 'react';
import {
  Alert, Badge, Card, Code, Divider, Group, Select, Stack, Text,
} from '@mantine/core';


import { useRoster } from "./useRoster.js";
import { deriveSession, buildThreads } from "./sessionLineage.js";

/** The session state machine, in words, with the colour an admin reads at a glance. */
const STATES = {
  created: { color: 'gray', label: 'Opened' },
  issued: { color: 'blue', label: 'Sheet printed' },
  reprinted: { color: 'blue', label: 'Sheet reprinted' },
  media_dispatched: { color: 'blue', label: 'Video sent' },
  media_completed: { color: 'blue', label: 'Video watched' },
  media_stalled: { color: 'orange', label: 'Video stalled' },
  submitted: { color: 'yellow', label: 'Handed in' },
  graded: { color: 'yellow', label: 'Graded' },
  outcome_recorded: { color: 'green', label: 'Finished' },
  rewarded: { color: 'green', label: 'Rewarded' },
  remediation_opened: { color: 'orange', label: 'Retry opened' },
  abandoned: { color: 'red', label: 'Abandoned' },
};

const OUTCOMES = {
  passed: { color: 'green', label: 'Passed' },
  needs_remediation: { color: 'red', label: 'Needs another go' },
};

const stateOf = (state) => STATES[state] ?? { color: 'gray', label: state || 'Not started' };

export default function SessionHistory() {
  const schoolAdminApi = useSchoolAdminApi();
  const { surfaceId, deviceId } = useSchoolSurface();
  const { roster, loading, error, reload, nameFor } = useRoster();
  const [selected, setSelected] = useState(null);
  const year = new Date().getFullYear();
  const child = roster.find(u => !u.birthyear || year - u.birthyear < 18);
  const learnerId = selected ?? (child ?? roster[0])?.id ?? null;
  const curriculum = useSchoolResource({
    key: [surfaceId, deviceId, 'curriculum-titles'],
    load: async () => {
      const { units = [] } = await schoolAdminApi.curriculumUnits();
      return { ok: true, data: Object.fromEntries(units.filter(u => u.title).map(u => [u.unitId, u.title])) };
    },
  });
  const history = useSchoolResource({
    key: [surfaceId, deviceId, 'session-history', learnerId],
    enabled: Boolean(learnerId),
    load: async ({ signal }) => {
      const index = await schoolAdminApi.learnerSessions(learnerId);
      if (signal.aborted) return;
      const rows = index.sessions.filter(row => !row.learnerId || row.learnerId === learnerId);
      // Lineage depends on all event logs. A missing log can break a chain,
      // so keep the last verified version of that session on refresh.
      const prior = new Map(history.data?.threads.flat().map(item => [item.sessionId, item]));
      const failures = [];
      const derived = await Promise.all(rows.map(async row => {
        try {
          const data = await schoolAdminApi.sessionEvents(row.sessionId);
          if (Array.isArray(data?.events)) return deriveSession(row, data.events);
          throw new Error('Missing session events');
        } catch {
          failures.push(row.sessionId);
          return prior.get(row.sessionId) ?? deriveSession(row, []);
        }
      }));
      return { ok: true, data: { threads: buildThreads(derived), failures } };
    },
  });
  const { threads = [], failures = [] } = history.data ?? {};

  const outcome = dataOutcome({ ...history, isEmpty: value => !value.threads.length });
  const timing = useLoadingRegion('SessionHistory', 'content',
    !learnerId ? null : failures.length ? 'failed' : outcome, 'api', false, learnerId);

  return (
    <SchoolAdminFrame section="sessions" title="Work sessions"
      description="See what a learner did, including earlier attempts and retries."
      onRefresh={learnerId ? history.retry : reload} refreshing={loading || history.refreshing || Boolean(learnerId && history.state === 'loading')}>
      <Select
        label="Learner"
        placeholder="Choose a learner"
        data={roster.map((u) => ({ value: u.id, label: u.name }))}
        value={learnerId}
        onChange={setSelected}
        allowDeselect={false}
        w="min(100%, 280px)"
      />

      <DataSlot componentId="SessionHistory" regionId="roster" name="household roster"
        outcome={dataOutcome({ data: loading || error ? null : roster, loading, error })}
        placeholder={SessionHistoryShape} onRetry={reload} empty={<Text>No learners available.</Text>} />

      {learnerId && <DataSlot key={learnerId} componentId="SessionHistory" regionId="content" name="sessions"
        outcome={outcome} timing={timing}
        placeholder={SessionHistoryShape} onRetry={history.retry} refreshing={history.refreshing}
        refreshFailed={Boolean(history.data && (history.error || failures.length) && !history.refreshing)}
        refused={failures.length && !history.error ? (
          <Alert color="orange" title="Some session logs would not load">
            {failures.map(id => <Text size="sm" key={id}><Code>{id}</Code> — details may be incomplete.</Text>)}
            <SchoolButton density="compact" variant="secondary" onClick={history.retry}>Retry</SchoolButton>
          </Alert>
        ) : null}
        empty={
          <Card withBorder padding="lg" className="school-admin__empty">
            <Stack gap={4} align="center">
              <Text fw={600}>{nameFor(learnerId)} has not started anything yet.</Text>
              <Text size="sm" c="dimmed" ta="center">
                A session opens when they scan their card at the console and a sheet prints.
              </Text>
            </Stack>
          </Card>
        }>
        <Stack gap="md" aria-label="Session history">
          {threads.map((chain) => {
            const head = chain[0];
            const last = chain[chain.length - 1];
            return (
              <Card withBorder padding="md" key={head.sessionId} data-testid="session-thread">
                <Group justify="space-between" align="flex-start" wrap="wrap">
                  <Group gap="xs" wrap="wrap">
                    <DataSlot componentId="SessionHistory" regionId="title" name="lesson title"
                      outcome={dataOutcome({ ...curriculum, isEmpty: () => false })}
                      style={{ minHeight: '2lh', justifyContent: 'center' }}
                      refused={<>
                        <Text fw={600}>{head.unitId || 'Unknown lesson'}</Text>
                        <span>Title unavailable</span>
                        <SchoolButton density="compact" variant="secondary" onClick={curriculum.retry}>Retry</SchoolButton>
                      </>}
                      placeholder={LessonTitleShape}>
                      <Text fw={600}>{curriculum.data?.[head.unitId] ?? (head.unitId || 'Unknown lesson')}</Text>
                    </DataSlot>
                    {chain.length > 1 && (
                      <Badge color="orange" variant="light">
                        {chain.length} attempts
                      </Badge>
                    )}
                    {last.outcomeResult && (
                      <Badge color={(OUTCOMES[last.outcomeResult] ?? {}).color ?? 'gray'}>
                        {(OUTCOMES[last.outcomeResult] ?? {}).label ?? last.outcomeResult}
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {last.updatedAt ? new Date(last.updatedAt).toLocaleString() : ''}
                  </Text>
                </Group>

                <Stack gap="xs" mt="sm">
                  {chain.map((session, index) => (
                    <div key={session.sessionId} className="school-admin__attempt">
                      {index > 0 && <Divider my="xs" labelPosition="left" label="then, after a retry was opened" />}
                      <Group gap="xs" wrap="wrap" align="center">
                        <Text size="sm" fw={600}>Attempt {index + 1}</Text>
                        <Badge size="sm" color={stateOf(session.state).color} variant="light">
                          {stateOf(session.state).label}
                        </Badge>
                        {session.terminal && <Badge size="sm" color="gray" variant="outline">closed</Badge>}

                      </Group>

                      <Text size="sm" fw={700} mt={4}>
                        {session.gradedPercent === null ? 'Awaiting a score' : `Score ${session.gradedPercent}%`}
                      </Text>
                      <details className="school-admin__session-details">
                        <summary>Session details</summary>
                        <Code>{session.sessionId}</Code>
                        <Group gap="sm" mt={4} wrap="wrap">
                          <Text size="sm" c="dimmed">
                            Issued:{' '}
                            {session.issuedArtifacts.length
                              ? session.issuedArtifacts.join(', ')
                              : 'nothing yet'}
                            {session.reprints > 0 && ` (reprinted ${session.reprints}×, same sheet)`}
                          </Text>
                          {session.attemptIds.length > 0 && (
                            <Text size="sm" c="dimmed">Submission records: {session.attemptIds.length}</Text>
                          )}
                          {session.transport && (
                            <Text size="sm" c="dimmed">Handed in: {session.transport}</Text>
                          )}
                        </Group>

                        {session.remediationOf && (
                          <Text size="sm" c="dimmed" mt={2}>
                            Retry of {chain.some((prior) => prior.sessionId === session.remediationOf)
                              ? `attempt ${chain.findIndex((prior) => prior.sessionId === session.remediationOf) + 1}`
                              : <Code>{session.remediationOf}</Code>}
                          </Text>
                        )}
                        {session.remediationNewSessionId
                          && !chain.some((s) => s.sessionId === session.remediationNewSessionId) && (
                          <Text size="sm" c="orange" mt={2}>
                            Opened a retry, <Code>{session.remediationNewSessionId}</Code>, which is not
                            in this learner&apos;s list.
                          </Text>
                        )}
                      </details>
                      {session.lastFailure && (
                        <Text size="sm" c="red" mt={2}>
                          Failed at {session.lastFailure.stage}: {session.lastFailure.reason}
                        </Text>
                      )}
                    </div>
                  ))}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      </DataSlot>}
    </SchoolAdminFrame>
  );
}

function LessonTitleShape() {
  return <Text fw={600} aria-hidden="true"><SkeletonText width="14ch" /></Text>;
}

function SessionHistoryShape() {
  return (
    <Stack gap="md" aria-hidden="true">
      {Array.from({ length: 5 }, (_, index) => (
        <Card withBorder padding="md" key={index}>
          <Group justify="space-between"><LessonTitleShape /><SkeletonText width="12ch" /></Group>
          <div className="school-admin__attempt">
            <Text size="sm"><SkeletonText width="16ch" /></Text>
            <Text size="sm" mt={4}><SkeletonText width="10ch" /></Text>
            <SkeletonText width="14ch" />
          </div>
        </Card>
      ))}
    </Stack>
  );
}
