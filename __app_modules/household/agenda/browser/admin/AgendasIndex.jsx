// AgendasIndex.jsx — every agenda series as a card, like the Lists index:
// its picture, title, meeting day and next meeting. "New Agenda" creates a
// series planned as one program and opens its planner. Archived series sit
// in a collapsed group below.
import { GridShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Box, Button, Group, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconPlus } from '@tabler/icons-react';
import { useRefreshableRead } from '../../../../../frontend/src/lib/hooks/useRefreshableRead.js';
import { EmptyState, ErrorState, LoadingState } from '../../../../../frontend/src/lib/ui/states.jsx';
import { IndexCard } from '../../../../../__capabilities/content-catalog/browser/admin-cards.mjs';
import { currentOccurrence } from '../../portable/occurrences.mjs';
import { occurrenceLabel } from '../../portable/labels.mjs';
import { agendaClient } from './agendaClient.js';
import { agendaPages } from '../../portable/agendaRoutes.mjs';
import NewAgendaModal from './NewAgendaModal.jsx';
import { dayLabel } from './dayLabels.js';
import { SeriesAvatar } from './SeriesPicture.jsx';

function seriesPath(document) {
  return agendaPages.series(document.series_id);
}

function isArchived({ document }) {
  return document.status === 'archived';
}

/** "Next: Sun Dec 13" (or "Tonight") from the series calendar; null when it cannot be worked out. */
function nextMeeting(document, now) {
  if (document.schema !== 'agenda-series/v2' || document.status === 'archived') {
    return null;
  }
  try {
    const label = occurrenceLabel(currentOccurrence({ now, calendar: document.calendar }));
    return label === 'Tonight' ? 'Tonight' : `Next: ${label}`;
  } catch {
    return null;
  }
}

function SeriesCard({ document, now }) {
  const program = document.schema === 'agenda-series/v2';
  const badge = program
    ? <Badge color="blue" variant="light">{dayLabel(document.calendar.meeting_day)}</Badge>
    : <Badge color="gray" variant="light">Weekly plans</Badge>;
  return (
    <IndexCard
      to={seriesPath(document)}
      testId={`agenda-card-${document.series_id}`}
      icon={<SeriesAvatar image={document.image} title={document.title} />}
      title={document.title}
      description={program ? nextMeeting(document, now) : 'Retired format: migrate to the planner'}
      badges={badge}
    />
  );
}

function SeriesGrid({ rows, now }) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }} spacing="md">
      {rows.map(({ document }) => <SeriesCard key={document.series_id} document={document} now={now} />)}
    </SimpleGrid>
  );
}

function ArchivedSeries({ rows, now }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) {
    return null;
  }
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <Box>
      <UnstyledButton
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        data-testid="agendas-archived-toggle"
        mb="xs"
      >
        <Group gap={4}>
          <Chevron size={14} />
          <Text size="sm" fw={600} c="dimmed" tt="uppercase">Archived ({rows.length})</Text>
        </Group>
      </UnstyledButton>
      {open && <SeriesGrid rows={rows} now={now} />}
    </Box>
  );
}

export default function AgendasIndex({ client = agendaClient, now = () => new Date() }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const read = useCallback(async (isCurrent, signal) => {
    try {
      const { document: { series } } = await client.seriesList({ signal });
      if (isCurrent()) {
        setRows(series);
        setError(null);
      }
    } catch (failure) {
      if (isCurrent()) {
        setError(failure);
      }
    }
  }, [client]);
  const { reload } = useRefreshableRead(read);
  useEffect(() => {
    reload();
  }, [reload]);

  const create = async (input) => {
    const { document } = await client.createSeries(input);
    setCreating(false);
    navigate(seriesPath(document));
  };

  const at = now();
  const active = (rows || []).filter((row) => !isArchived(row));
  const archived = (rows || []).filter(isArchived);
  return (
    <Stack gap="md">
      <Group justify="space-between" className="ds-page-header">
        <Text component="h1" className="ds-page-title">Agendas</Text>
        <Button leftSection={<IconPlus size={16} />} size="sm" onClick={() => setCreating(true)}>
          New Agenda
        </Button>
      </Group>
      {error && <ErrorState label="Agendas" error={error} onRetry={reload} />}
      {!rows && !error && <LoadingState componentId="AgendasIndex" regionId="grid" placeholder={AgendasIndexGridShape} label="agendas" />}
      {rows && <SeriesGrid rows={active} now={at} />}
      {rows && !active.length && (
        <EmptyState title="No agendas yet" hint="Create one to get started." />
      )}
      {rows && <ArchivedSeries rows={archived} now={at} />}
      <NewAgendaModal opened={creating} onClose={() => setCreating(false)} onCreate={create} now={now} />
    </Stack>
  );
}

function AgendasIndexGridShape() {
  return <GridShape count={6} min="17em" />;
}
