import { FEATURES as registered } from './generated/features.mjs';

/**
 * The apps a household can switch off, and everything each switch covers.
 *
 * This is the only list. The API gate, the scheduler, the browser and the
 * Admin page all read it, so an app is off everywhere or nowhere.
 *
 * - `api`       paths under /api/v1. A deeper path covers only that part.
 * - `pages`     browser paths; everything below them is covered too.
 * - `screenApps` IDs from the frontend app registry (menus, /app/:id).
 * - `admin`     Admin pages that only make sense while the app is on.
 * - `jobs`      scheduled job IDs. News reports name their own; see app.mjs.
 *               Reminders and digests belong here. Upkeep that protects saved
 *               data (retention, payouts) keeps running and is not listed.
 * - `services`  permission groups in the API contracts.
 * - `usedBy`    what else in the house loses something when it is off.
 * - `note`      one more thing to know before switching it off.
 *
 * Every app is on until somebody switches it off, so adding a declaration
 * changes nothing in a running household. Shared services (sign-in, playback,
 * devices, notifications, supervision) are left out on purpose.
 */
export const FEATURES = Object.freeze(registered.map(({order, ...row}) => Object.freeze({
  api: [], pages: [], screenApps: [], admin: [], jobs: [], services: [], usedBy: [], ...row,
})));
