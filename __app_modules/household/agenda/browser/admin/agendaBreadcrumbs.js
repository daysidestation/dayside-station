// agendaBreadcrumbs.js — the agenda pages name their breadcrumb segments:
// the series by its title, a plan by its meeting date, never by an id.
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useBreadcrumbLabel } from '../../../../../frontend/src/modules/Admin/shared/breadcrumbLabels.jsx';
import { AgendaContentId } from '../../portable/AgendaContentId.mjs';

const AGENDAS_PATH = '/admin/content/agendas';
// Shown for the series while its title is unknown, so its id never shows.
const PENDING_LABEL = '…';

/** "2026-12-13" → "Sun Dec 13" (the date as written, no timezone shift). */
export function meetingDateLabel(isoDate) {
  const match = typeof isoDate === 'string' ? isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' });
  const month = date.toLocaleDateString('en-US', { month: 'short' });
  return `${weekday} ${month} ${date.getDate()}`;
}

function seriesPath(seriesId) {
  return `${AGENDAS_PATH}/${encodeURIComponent(seriesId)}`;
}

/** A plan page's path, or null for an address that names no list. */
function planPath(seriesId, planId) {
  try {
    return `${AGENDAS_PATH}/${AgendaContentId.forPlan(seriesId, planId).path()}`;
  } catch {
    return null;
  }
}

/** The series page: its crumb reads as the series title, "…" until it is known. */
export function useSeriesBreadcrumb(seriesId, title) {
  useBreadcrumbLabel(seriesId ? seriesPath(seriesId) : null, title || PENDING_LABEL);
}

/**
 * Navigation state for a link from the series page to one of its plans: the
 * plan page then names the series without reading it again.
 */
export function seriesLinkState(title) {
  return title ? { seriesTitle: title } : undefined;
}

/**
 * The series title for a page that does not load the series itself: the
 * title the series page passed along, else one read of the series.
 */
function useSeriesTitle(client, seriesId) {
  const passedTitle = useLocation().state?.seriesTitle || null;
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (passedTitle || !seriesId || typeof client?.series !== 'function') return undefined;
    let current = true;
    Promise.resolve()
      .then(() => client.series(seriesId))
      .then((series) => {
        if (current) setLoaded({ seriesId, title: series?.document?.title || null });
      })
      .catch(() => {});
    return () => { current = false; };
  }, [client, seriesId, passedTitle]);
  if (passedTitle) return passedTitle;
  return loaded?.seriesId === seriesId ? loaded.title : null;
}

/**
 * A plan page: series title, then the meeting date. The "plans" segment is
 * hidden, and the plan id never shows.
 */
export function usePlanBreadcrumbs({ client, seriesId, planId, date }) {
  const title = useSeriesTitle(client, seriesId);
  const base = seriesId ? seriesPath(seriesId) : null;
  useBreadcrumbLabel(base, title || PENDING_LABEL);
  useBreadcrumbLabel(base ? `${base}/plans` : null, null);
  useBreadcrumbLabel(base && planId ? planPath(seriesId, planId) : null, meetingDateLabel(date));
}
