/**
 * The agenda's route table: every agenda URL, for the admin pages, the admin
 * client, the CLI and the content adapter's `adminUrl`. The admin pages live
 * under `/admin/content/agendas`; the API (`server/api/adminAgendas.mjs`) is
 * mounted at `/api/v1/admin/content/agendas`. A list by plan id is addressed as
 * its content id is (AgendaContentId.forPlan).
 */
import { AgendaContentId } from './AgendaContentId.mjs';

/** The admin pages' root. */
export const AGENDA_ADMIN_PAGES = '/admin/content/agendas';
/** The admin API's root. */
export const AGENDA_ADMIN_API = '/api/v1/admin/content/agendas';

const encode = (value) => encodeURIComponent(value);
const planSuffix = (seriesId, planId) => AgendaContentId.forPlan(seriesId, planId).path();

export const agendaPages = Object.freeze({
  index: () => AGENDA_ADMIN_PAGES,
  series: (seriesId) => `${AGENDA_ADMIN_PAGES}/${encode(seriesId)}`,
  /** The planner, opened at `date` when given. */
  planner: (seriesId, date) => {
    const page = `${AGENDA_ADMIN_PAGES}/${encode(seriesId)}`;
    return date ? `${page}?date=${encode(date)}` : page;
  },
  /** A plan page; throws for an id that names no list. */
  plan: (seriesId, planId) => `${AGENDA_ADMIN_PAGES}/${planSuffix(seriesId, planId)}`,
});

export const agendaApi = Object.freeze({
  index: () => AGENDA_ADMIN_API,
  series: (seriesId) => `${AGENDA_ADMIN_API}/${encode(seriesId)}`,
  /** A list by plan id; throws for an id that names no list. */
  plan: (seriesId, planId) => `${AGENDA_ADMIN_API}/${planSuffix(seriesId, planId)}`,
});
