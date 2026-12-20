/**
 * The agenda's route table: every agenda URL, for the admin pages, the admin
 * client, the CLI and the content adapter's `adminUrl`. The admin pages live
 * under `/admin/content/agendas`; the API (`server/api/adminAgendas.mjs`) is
 * mounted at `/api/v1/admin/content/agendas`. A list by plan id is addressed as
 * its content id is (AgendaContentId.forPlan).
 */
import { AgendaContentId } from './AgendaContentId.mjs';

/** The admin app's root: it mounts the agenda's pages under it (`/admin/*`). */
const ADMIN_APP = '/admin';
/** Where the agenda's pages sit inside the admin app. */
const PAGES_IN_ADMIN = 'content/agendas';

/**
 * The agenda's admin pages as routes relative to the admin app, for the app
 * that mounts them. A list by plan id keeps its content-id address.
 */
export const AGENDA_ADMIN_APP_ROUTES = Object.freeze({
  index: PAGES_IN_ADMIN,
  series: `${PAGES_IN_ADMIN}/:seriesId`,
  week: `${PAGES_IN_ADMIN}/:seriesId/weeks/:weekOf`,
  plan: `${PAGES_IN_ADMIN}/:seriesId/plans/:planId`,
});

/** The admin pages' root. */
export const AGENDA_ADMIN_PAGES = `${ADMIN_APP}/${PAGES_IN_ADMIN}`;
/** The admin API's root. */
export const AGENDA_ADMIN_API = '/api/v1/admin/content/agendas';

const encode = (value) => encodeURIComponent(value);
const planSuffix = (seriesId, planId) => AgendaContentId.forPlan(seriesId, planId).path();
const route = (methods, path) => Object.freeze({ methods: Object.freeze(methods), path });

/**
 * The admin API's routes under its root, as the router (`server/api`) mounts
 * them: their methods and their router paths. `agendaApi` fills them in, and
 * `server/api/agendaRoutes.mounted.test.mjs` holds the two together: every
 * route here is mounted, and every mounted route is here.
 */
export const AGENDA_API_ROUTES = Object.freeze({
  index: route(['GET', 'POST'], '/'),
  environment: route(['GET'], '/_environment'),
  series: route(['GET', 'DELETE'], '/:seriesId'),
  image: route(['PUT'], '/:seriesId/image'),
  archive: route(['POST'], '/:seriesId/archive'),
  table: route(['GET'], '/:seriesId/table'),
  commands: route(['POST'], '/:seriesId/commands'),
  undo: route(['POST'], '/:seriesId/commands/:opId/undo'),
  occurrences: route(['POST'], '/:seriesId/occurrences'),
  journal: route(['GET'], '/:seriesId/journal'),
  checkRule: route(['POST'], '/:seriesId/rules/check'),
  calendar: route(['PUT'], '/:seriesId/calendar'),
});

/**
 * Weekly-plan reads the admin client still addresses. They are retired: the
 * router mounts neither this nor a list by plan id (`agendaApi.plan`), and the
 * server answers both with 404. The mounted-routes test holds them unmounted.
 */
export const AGENDA_API_RETIRED = Object.freeze({
  plans: route(['GET'], '/:seriesId/plans'),
});

/** A route's URL: its router path under the API root, each `:param` filled in and encoded. */
function apiUrl({ path }, params = {}) {
  if (path === '/') return AGENDA_ADMIN_API;
  return AGENDA_ADMIN_API + path.replace(/:(\w+)/g, (_, name) => encode(params[name]));
}

/** The admin pages' router paths, for the page routes that mount them. */
export const AGENDA_PAGE_ROUTES = Object.freeze({
  index: AGENDA_ADMIN_PAGES,
  series: `${ADMIN_APP}/${AGENDA_ADMIN_APP_ROUTES.series}`,
});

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

const R = AGENDA_API_ROUTES;

export const agendaApi = Object.freeze({
  index: () => apiUrl(R.index),
  environment: () => apiUrl(R.environment),
  series: (seriesId) => apiUrl(R.series, { seriesId }),
  /** The series' picture. */
  image: (seriesId) => apiUrl(R.image, { seriesId }),
  archive: (seriesId) => apiUrl(R.archive, { seriesId }),
  /** The planner's table over meeting dates (its `from` and `count` go in the query). */
  table: (seriesId) => apiUrl(R.table, { seriesId }),
  commands: (seriesId) => apiUrl(R.commands, { seriesId }),
  undo: (seriesId, opId) => apiUrl(R.undo, { seriesId, opId }),
  /** A bonus meeting. */
  occurrences: (seriesId) => apiUrl(R.occurrences, { seriesId }),
  journal: (seriesId) => apiUrl(R.journal, { seriesId }),
  checkRule: (seriesId) => apiUrl(R.checkRule, { seriesId }),
  /** The meeting day. */
  calendar: (seriesId) => apiUrl(R.calendar, { seriesId }),
  /** Retired (404): the series' weekly plans. */
  plans: (seriesId) => apiUrl(AGENDA_API_RETIRED.plans, { seriesId }),
  /** Retired (404): a list by plan id; throws for an id that names no list. */
  plan: (seriesId, planId) => `${AGENDA_ADMIN_API}/${planSuffix(seriesId, planId)}`,
});

/** Resolve a list row's content id to its agenda editor, if applicable. */
export function agendaEditorUrl(contentId) {
  // undefined delegates to the ordinary list editor. null disables a broken agenda link.
  if (!contentId.startsWith('agenda:')) return undefined;
  const agenda = AgendaContentId.tryParse(contentId);
  return agenda ? agendaPages.series(agenda.seriesId) : null;
}
