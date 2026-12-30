// frontend/src/modules/Media/house/RoutineHistoryView.jsx
// Routine history (RQ-AUTO-05, AUTO.4a): recent routine starts — when, which
// screen, what, and how it went, with a failure's plain reason — and,
// ahead of time, the routines pointed at a screen that is off, unreachable,
// retired or unknown (GET /routines/history, /routines/flags; tech doc §2.6).
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Stack, Title } from '@mantine/core';
import { IconRefresh } from '@tabler/icons-react';
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { LoadingState, StateMessage } from '@/lib/ui/states.jsx';
import { useRetryRegion } from '@/lib/ui/useRetryRegion.js';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { houseApi as defaultApi } from "./houseApi.js";
import { dayLabel, ownPlays, routineRunLine, routineSummary } from "./houseCopy.js";
import houseLog from "./houseLog.js";
import { TopMoreList } from '@/lib/ui/TopMore.jsx';
import mediaLog from "../logging/mediaLog.js";
import "./House.scss";

const ROUTINE_RUNS_SHOWN = 10;

const flagsTitle = 'Before they run';

function useRoutineSection(read, section) {
  const [state, setState] = useState({ loading: true, items: [], error: null });
  const readSection = useCallback(async (isCurrent, signal) => {
    setState(current => ({ ...current, loading: true }));
    try {
      const result = await read(signal);
      if (!isCurrent()) return;
      if (!Array.isArray(result?.items)) throw new Error(`Invalid ${section} response: expected items array`);
      const items = result.items;
      setState({ loading: false, items, error: null });
      houseLog.routinesLoaded({ section, [section === 'history' ? 'runs' : 'flags']: items.length });
    } catch (error) {
      if (!isCurrent()) return;
      setState(current => ({ ...current, loading: false, error }));
      houseLog.routinesFailed({ section, [section]: error?.message ?? null });
    }
  }, [read, section]);
  const { reload } = useRefreshableRead(readSection);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

function RoutineReadError({ section, message, label, loading, onRetry }) {
  return (
    <StateMessage state="error" role="alert" title={message} data-testid={`routine-${section}-error`}>
      <Button variant="subtle" size="compact-sm" loading={loading} onClick={onRetry} aria-label={label}>
        Retry
      </Button>
    </StateMessage>
  );
}

export function RoutineHistoryView({ api = defaultApi }) {
  const readHistory = useCallback(signal => api.routineHistory({ limit: 50, signal }), [api]);
  const readFlags = useCallback(signal => api.routineFlags({ signal }), [api]);
  const history = useRoutineSection(readHistory, 'history');
  const flags = useRoutineSection(readFlags, 'flags');
  const { regionProps: historyRegion, retry: retryHistory } = useRetryRegion(history.reload, history.loading);
  const { regionProps: flagsRegion, retry: retryFlags } = useRetryRegion(flags.reload, flags.loading);
  useEffect(() => { houseLog.viewOpened({ view: 'started-by-itself' }); }, []);

  // Routines flagged for the same reason share one line: the reason once, then their names.
  const flagGroups = [];
  for (const flag of [...flags.items.filter((f) => f.severity === 'warn'), ...flags.items.filter((f) => f.severity !== 'warn')]) {
    const warn = flag.severity === 'warn';
    let group = flagGroups.find((g) => g.warn === warn && g.reason === flag.reason);
    if (!group) { group = { warn, reason: flag.reason, flags: [] }; flagGroups.push(group); }
    group.flags.push(flag);
  }
  const refresh = () => {
    history.reload();
    flags.reload();
  };

  const now = Date.now();
  const runs = ownPlays(history.items);
  // A run of starts by one routine on one screen names them once; the rows under it say what differed.
  const rows = runs.map((run, i) => {
    const line = routineRunLine(run, now);
    const before = i > 0 ? runs[i - 1] : null;
    return {
      run, line, key: `${run.at}|${run.routine?.id}|${i}`,
      firstOfDay: !before || line.day !== dayLabel(before.at, now),
      repeat: !!before && before.routine?.id === run.routine?.id && before.deviceId === run.deviceId,
    };
  });
  const summary = routineSummary(runs, now);
  const count = (kind) => rows.filter((row) => row.line.kind === kind).length;
  const tally = [
    [count('played'), 'played'], [count('unseen'), 'not seen playing'], [count('failed'), 'failed'],
  ].filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`).join(', ');

  return (
    <div className="fleet-view routines-view" data-testid="routine-history-view">
      <header className="routines-head">
        <Title order={1}>What started by itself</Title>
        <Button variant="subtle" color="gray" size="compact-sm" className="house-action routines-refresh" leftSection={<IconRefresh size={16} aria-hidden />}
          loading={history.loading || flags.loading} onClick={refresh} data-testid="routine-history-refresh">
          Refresh
        </Button>
      </header>

      <section {...flagsRegion} className="routines-flags-region" aria-label={flagsTitle}>
        {flags.items.length > 0 && (
          <div className="routines-flags" data-testid="routine-flags">
            <Title order={2}>{flagsTitle}</Title>
            <ul className="house-list">
              {flagGroups.map((group) => (
                <li key={`${group.warn}|${group.reason}`} className="house-item routines-flag" data-testid="routine-flag-group"
                  data-severity={group.warn ? 'warn' : 'info'}>
                  <span className={`routines-flag-reason ${group.warn ? 'house-tone--warn' : ''}`}>
                    {group.warn ? 'Needs attention: ' : ''}{group.reason}
                  </span>
                  <span className="routines-flag-names">
                    {group.flags.length > 1 && <span className="routines-flag-count">{group.flags.length} routines: </span>}
                    {group.flags.map((flag, i) => (
                      <React.Fragment key={`${flag.routine?.id}|${flag.deviceId}|${flag.problem}`}>
                        {i > 0 && ', '}
                        <span className="routines-flag-name" data-testid={`routine-flag-${flag.routine?.id}`}>{flag.routine?.name ?? 'A routine'}</span>
                      </React.Fragment>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {flags.error
          ? <RoutineReadError section="flags" message="Couldn't check routines against the screens right now."
              label="Retry routine flags" loading={flags.loading} onRetry={retryFlags} />
          : flags.loading && !flags.items.length && <LoadingState label="routine flags" rows={1} />}
      </section>

      <div className="routines-cols">
        <section {...historyRegion} className="routines-history" aria-labelledby="routine-history-title">
          <div className="routines-history-head">
            <Title order={2} id="routine-history-title">Recent starts</Title>
            {rows.length > 0 && <p className="routines-tally" data-testid="routine-history-tally">{tally}</p>}
          </div>
          {history.error && (
            <RoutineReadError section="history" message="Couldn't load the routine history. Check the connection and try again."
              label="Retry routine history" loading={history.loading} onRetry={retryHistory} />
          )}
          {rows.length ? (
            <ul className="house-list" data-testid="routine-history-list">
              {/* The ten most recent; older starts under More. */}
              <TopMoreList
                items={rows}
                n={ROUTINE_RUNS_SHOWN}
                getId={(row) => row.key}
                moreAs="li"
                testId="routine-history"
                onExpand={(counts) => mediaLog.listMoreExpanded({ surface: 'routine-runs', ...counts })}
                renderItem={({ run, line, key, firstOfDay, repeat }) => (
                  <li key={key} className="house-item routines-run" data-testid="routine-run" data-outcome={run.outcome}
                    data-kind={line.kind} data-first-of-day={firstOfDay || undefined} data-repeat={repeat || undefined}>
                    <span className="routines-run-when">
                      <span className="routines-run-day">{firstOfDay ? line.day : ''}</span>
                      <span className="routines-run-time">{line.time}</span>
                    </span>
                    <span className="routines-run-what">
                      <span className="routines-run-name">{line.routine}</span>
                      <span className="routines-run-where">
                        <span className="routines-run-screen">{line.screen}{line.what ? ' — ' : ''}</span>
                        {line.what && <span className="routines-run-title" data-played={Boolean(run.played) || undefined}>{line.what}</span>}
                      </span>
                    </span>
                    <span className={`routines-run-outcome house-tone--${line.tone}`} data-testid="routine-run-outcome">
                      <span className="routines-mark" data-kind={line.kind} aria-hidden />
                      {line.outcome}{line.reason ? `: ${line.reason}` : ''}
                    </span>
                  </li>
                )}
              />
            </ul>
          ) : !history.error && (history.loading ? (
            <LoadingState label="routine history">
              <Stack gap="xs">{[0, 1, 2].map((i) => <Skeleton key={i} height={44} radius="sm" />)}</Stack>
            </LoadingState>
          ) : (
            <StateMessage state="empty" data-testid="routine-history-empty" title="No routine has started anything in the last 30 days" />
          ))}
        </section>

        {summary.length > 0 && (
          <section className="routines-summary" aria-labelledby="routine-summary-title" data-testid="routine-summary">
            <Title order={2} id="routine-summary-title">By routine</Title>
            <p className="routines-summary-help">One mark for each of the last {rows.length} starts, oldest on the left.</p>
            <ul className="house-list">
              {summary.map((entry) => (
                <li key={entry.id} className="house-item routines-summary-row" data-testid="routine-summary-row">
                  <span className="routines-summary-name">{entry.name}</span>
                  <span className="routines-summary-count">{entry.starts} {entry.starts === 1 ? 'start' : 'starts'}</span>
                  <span className="routines-marks" aria-hidden>
                    {entry.marks.map((kind, i) => <span key={i} className="routines-mark" data-kind={kind} />)}
                  </span>
                  <span className="routines-summary-detail">
                    {[entry.screens.join(', '), entry.failed ? `${entry.failed} failed` : null,
                      entry.unseen ? `${entry.unseen} not seen playing` : null].filter(Boolean).join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

export default RoutineHistoryView;
