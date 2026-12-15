import React from 'react';
import { MantineProvider } from '@mantine/core';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import AdminHeader from '../../../../../frontend/src/modules/Admin/AdminHeader.jsx';
import { BreadcrumbLabelsProvider } from '../../../../../frontend/src/modules/Admin/shared/breadcrumbLabels.jsx';
import { meetingDateLabel, usePlanBreadcrumbs, useSeriesBreadcrumb } from './agendaBreadcrumbs.js';
import { AgendaContentId } from '../../portable/AgendaContentId.mjs';

const planId = 'ap_0123456789abcdef0123456789abcdef';
const planPage = `/admin/content/agendas/${AgendaContentId.forPlan('series-a', planId).path()}`;

function SeriesPage() {
  useSeriesBreadcrumb('series-a', 'Evening');
  return null;
}

function PlanPage({ client, date }) {
  usePlanBreadcrumbs({ client, seriesId: 'series-a', planId, date });
  return null;
}

function renderAt(path, page) {
  render(
    <MantineProvider env="test">
      <MemoryRouter initialEntries={[path]}>
        <BreadcrumbLabelsProvider>
          <AdminHeader opened={false} toggle={() => {}} />
          {page}
        </BreadcrumbLabelsProvider>
      </MemoryRouter>
    </MantineProvider>,
  );
}

const crumbs = () => screen.getByLabelText('Breadcrumb').textContent;

describe('agenda breadcrumbs', () => {
  it('formats a meeting date as a short weekday, month and day', () => {
    expect(meetingDateLabel('2026-12-13')).toBe('Sun Dec 13');
    expect(meetingDateLabel('')).toBeUndefined();
  });

  it('the series page reads as its title', () => {
    renderAt('/admin/content/agendas/series-a', <SeriesPage />);
    expect(crumbs()).toBe('Admin/Content/Agendas/Evening');
  });

  it('a plan page reads series title then meeting date, with no id', async () => {
    const client = { series: async () => ({ document: { title: 'Evening' } }) };
    renderAt(planPage, <PlanPage client={client} date="2026-12-13" />);
    await waitFor(() => expect(crumbs()).toBe('Admin/Content/Agendas/Evening/Sun Dec 13'));
  });

  it('while the series title loads, its crumb shows no id', () => {
    const client = { series: () => new Promise(() => {}) };
    renderAt(planPage, <PlanPage client={client} date="2026-12-13" />);
    expect(crumbs()).toBe('Admin/Content/Agendas/…/Sun Dec 13');
  });

  it('the series page shows no id before its title arrives', () => {
    function Loading() {
      useSeriesBreadcrumb('series-a', undefined);
      return null;
    }
    renderAt('/admin/content/agendas/series-a', <Loading />);
    expect(crumbs()).toBe('Admin/Content/Agendas/…');
  });

  it('a plan page whose series cannot be read still hides the id', async () => {
    const client = { series: async () => { throw new Error('offline'); } };
    renderAt(planPage, <PlanPage client={client} date="2026-12-13" />);
    await waitFor(() => expect(crumbs()).toContain('Sun Dec 13'));
    expect(crumbs()).not.toMatch(/ap_0123|Plans|Series a/);
  });

  it('a plan page opened from its series takes the title along and reads nothing more', () => {
    const client = { series: vi.fn(() => new Promise(() => {})) };
    const entry = { pathname: planPage, state: { seriesTitle: 'Evening' } };
    renderAt(entry, <PlanPage client={client} date="2026-12-13" />);
    expect(crumbs()).toBe('Admin/Content/Agendas/Evening/Sun Dec 13');
    expect(client.series).not.toHaveBeenCalled();
  });
});
