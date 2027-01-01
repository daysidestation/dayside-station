import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { TableShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
// AgendaRoutes.jsx — the agenda admin pages. A series planned in the table
// (its table reads) opens the planner; old plan and week addresses open the
// planner at that meeting's date. A series still on weekly plans, which are
// retired, shows only a note that it needs moving to the planner.
import React, { useEffect, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { Alert } from '@mantine/core';
import { addDays, meetingDatesFrom } from '../../portable/occurrences.mjs';
import { OccurrenceId } from '../../portable/OccurrenceId.mjs';
import { agendaClient } from './agendaClient.js';
import { agendaPages } from '../../portable/agendaRoutes.mjs';
import AgendaTable from './AgendaTable.jsx';

const WEEKLY = 'series_not_migrated';

const ISO_DATE = /^\d{4}-\d\d-\d\d$/;

/** The same start the planner reads with, so its first read can be handed over. */
function tableFrom(date) {
  if (!ISO_DATE.test(date || '')) {
    return {};
  }
  return { from: addDays(date, -14) };
}

/** The meeting in the week starting `weekOf`, or null for an address that is not a date. */
function meetingInWeek(calendar, weekOf) {
  if (!ISO_DATE.test(weekOf || '')) {
    return null;
  }
  return meetingDatesFrom({ calendar, from: weekOf, count: 1 })[0];
}

/**
 * Which kind of series this is: { kind: 'table', table } (the table read is
 * passed on so the planner need not read it again), { kind: 'weekly' }, or
 * { kind: 'error', message }. Null while reading.
 */
function useSeriesKind(client, seriesId, date) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let current = true;
    setResult(null);
    client.table(seriesId, tableFrom(date))
      .then(({ document }) => {
        if (current) {
          setResult({ seriesId, kind: 'table', table: document });
        }
      })
      .catch((error) => {
        if (!current) {
          return;
        }
        if (error.code === WEEKLY) {
          setResult({ seriesId, kind: 'weekly' });
        } else {
          setResult({ seriesId, kind: 'error', message: error.message || 'Could not open this agenda' });
        }
      });
    return () => {
      current = false;
    };
  }, [client, seriesId, date]);
  return result?.seriesId === seriesId ? result : null;
}

function Waiting({ result }) {
  if (result?.kind === 'error') {
    return <Alert color="red" variant="light">{result.message}</Alert>;
  }
  return <DataSlot componentId="Waiting" regionId="content" name="agenda" outcome="loading"
    placeholder={WaitingShape} role="status" aria-label="Loading agenda" />;
}

/** A weekly-plan series: its editors are retired, so there is nothing to open. */
function WeeklyRetired() {
  return (
    <Alert color="yellow" variant="light" data-testid="agenda-weekly-retired">
      This series uses weekly plans, which are retired. Migrate it to the planner.
    </Alert>
  );
}

function plannerPath(seriesId, date) {
  return agendaPages.planner(seriesId, date);
}

/** content/agendas/:seriesId */
export function AgendaSeriesRoute({ client = agendaClient, editors }) {
  const { seriesId } = useParams();
  const [searchParams] = useSearchParams();
  const result = useSeriesKind(client, seriesId, searchParams.get('date'));
  if (result?.kind === 'table') {
    return <>

      <AgendaTable key={seriesId} client={client} editors={editors} initialTable={result.table} />
    </>;
  }
  if (result?.kind === 'weekly') {
    return <WeeklyRetired />;
  }
  return <Waiting result={result} />;
}

/** The meeting date a plan address stands for: its written date, or the meeting in its week. */
async function planDate({ client, seriesId, planId, calendar }) {
  const written = OccurrenceId.tryParse(planId, { seriesId });
  if (written) {
    return written.date;
  }
  const { document } = await client.plan(seriesId, planId);
  if (document.meeting_on) {
    return document.meeting_on;
  }
  return meetingInWeek(calendar, document.week_of);
}

/** content/agendas/:seriesId/plans/:planId */
export function AgendaPlanRoute({ client = agendaClient }) {
  const { seriesId, planId } = useParams();
  const result = useSeriesKind(client, seriesId);
  const [date, setDate] = useState(null);
  const calendar = result?.kind === 'table' ? result.table.series.calendar : null;
  useEffect(() => {
    if (!calendar) {
      return undefined;
    }
    let current = true;
    planDate({ client, seriesId, planId, calendar })
      .then((found) => current && setDate(found || ''))
      .catch(() => current && setDate(''));
    return () => {
      current = false;
    };
  }, [client, seriesId, planId, calendar]);
  if (result?.kind === 'weekly') {
    return <WeeklyRetired />;
  }
  if (calendar && date !== null) {
    return <Navigate replace to={plannerPath(seriesId, date)} />;
  }
  return <Waiting result={result} />;
}

/** content/agendas/:seriesId/weeks/:weekOf */
export function AgendaWeekRoute({ client = agendaClient }) {
  const { seriesId, weekOf } = useParams();
  const result = useSeriesKind(client, seriesId);
  if (result?.kind === 'weekly') {
    return <WeeklyRetired />;
  }
  if (result?.kind === 'table') {
    const calendar = result.table.series.calendar;
    const date = meetingInWeek(calendar, weekOf);
    return <Navigate replace to={plannerPath(seriesId, date)} />;
  }
  return <Waiting result={result} />;
}

function WaitingShape() {
  return <TableShape count={5} columns={['15%', '40%', '25%', '20%']} />;
}
