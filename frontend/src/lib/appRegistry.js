import { launches } from '../composition/generated/launches.mjs';
import { SCREEN_APP_IDS } from '../../../__capabilities/screen-host/portable/appIds.mjs';
import { DaysideAPI, DaysideMediaPath } from './api.mjs';

export const APP_REGISTRY = launches;

/**
 * Lookup an app by ID.
 * @param {string} id - App identifier (e.g., 'webcam', 'family-selector')
 * @returns {object|null} Registry entry or null if not found
 */
export function getApp(id) {
  return SCREEN_APP_IDS.includes(id) ? APP_REGISTRY[id] || null : null;
}

/**
 * Return all apps as an array with id attached.
 * @returns {Array<{id: string, label: string, param: object|null, component: Function}>}
 */
export function getAllApps() {
  return Object.entries(APP_REGISTRY).map(([id, entry]) => ({ id, ...entry }));
}

/**
 * Fuzzy-match against label and id, returns matching entries with id attached.
 * @param {string} query - Search string
 * @returns {Array<{id: string, label: string, param: object|null, component: Function}>}
 */
export function searchApps(query) {
  if (!query) return [];
  const q = query.toLowerCase();
  return Object.entries(APP_REGISTRY)
    .filter(([id, entry]) =>
      id.toLowerCase().includes(q) || entry.label.toLowerCase().includes(q)
    )
    .map(([id, entry]) => ({ id, ...entry }));
}

/**
 * Parse an app input string like "app:family-selector/user_2" into structured data.
 * @param {string} input - Raw input (e.g., "app:family-selector/user_2")
 * @returns {{ appId: string, paramValue: string|null, label: string, paramName: string|null, fullId: string }|null}
 */
export function resolveAppDisplay(input) {
  if (!input || !input.startsWith('app:')) return null;
  const rest = input.slice(4).trim(); // strip "app:" and whitespace
  const slashIdx = rest.indexOf('/');
  const appId = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const paramValue = slashIdx === -1 ? null : rest.slice(slashIdx + 1) || null;
  const entry = APP_REGISTRY[appId];
  if (!entry) return null;
  return {
    appId,
    paramValue,
    label: entry.label,
    paramName: entry.param?.name || null,
    fullId: input,
  };
}

const OPTION_RESOLVERS = {
  household: async ({ signal } = {}) => {
    const data = await DaysideAPI('/api/v1/gratitude/bootstrap', {}, 'GET', { signal });
    return (data.users || []).map(u => ({
      value: u.id,
      label: u.group_label || u.name || u.id,
      thumbnail: DaysideMediaPath(`/static/img/users/${u.id}`),
    }));
  },
};

/**
 * Resolve param options for dropdowns or return null for free-text params.
 * @param {object|null} param - The param descriptor from a registry entry
 * @returns {Promise<Array<{value: string, label: string}>|null>}
 */
export async function resolveParamOptions(param, { signal } = {}) {
  if (!param?.options) return null;
  if (param.options.includes(',')) {
    return param.options.split(',').map(v => ({ value: v.trim(), label: v.trim() }));
  }
  const resolver = OPTION_RESOLVERS[param.options];
  return resolver ? resolver({ signal }) : null;
}
