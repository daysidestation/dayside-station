// Addresses inside the Access view. Every neighbour on every page is rendered
// through linkTo, so a page and the pages around it always agree on a path.

import { CHANNEL, GROUP, KIND } from './words.js';

export const ACCESS_HOME = '/admin/access';
export const ACTIONS_PATH = ACCESS_HOME + '/actions';
export const isActionsPath = pathname => /^\/admin\/access\/(?:actions|roles?|new-role|permissions?|apis|views|operation)(?:\/|$)/i.test(pathname);
export const ACCESS_API = 'api/v1/admin/access';

/** The kinds a page exists for. A view is an entry whose channel is `spa`. */
const PAGE_KIND = {
  operation: 'operation', view: 'operation', permission: 'permission', role: 'role',
  person: 'person', screen: 'screen', service: 'service', group: 'group',
};

export const KIND_WORD = { ...Object.fromEntries(Object.entries(KIND).map(([kind, word]) => [kind, word.one])), group: GROUP.one };

/** Ids are encoded whole: an operation id has dots and may have slashes. */
export function linkTo({ kind, id }) {
  const page = PAGE_KIND[kind];
  if (!page || typeof id !== 'string' || !id) return ACCESS_HOME;
  return [ACCESS_HOME, page, encodeURIComponent(id)].join('/');
}

/** The projection route that answers for one entity. */
export function apiPathFor({ kind, id }) {
  const part = encodeURIComponent(id);
  if (kind === 'operation' || kind === 'view') return `${ACCESS_API}/operations/${part}`;
  if (kind === 'permission') return `${ACCESS_API}/permissions/${part}`;
  if (kind === 'role') return `${ACCESS_API}/roles/${part}`;
  return [ACCESS_API, 'principals', kind, part].join('/');
}

export const channelWord = channel => CHANNEL[channel] ?? CHANNEL.http;
export const kindOfOperation = row => (row?.channel === 'spa' ? 'view' : 'operation');

/** The list page of each kind, and the other places of the view. Every one is a real address. */
export const LIST_PATH = {
  person: `${ACCESS_HOME}/people`, screen: `${ACCESS_HOME}/screens`, service: `${ACCESS_HOME}/services`, role: `${ACCESS_HOME}/roles`,
  permission: `${ACCESS_HOME}/permissions`, operation: `${ACCESS_HOME}/apis`, view: `${ACCESS_HOME}/views`,
};
export const WARNINGS_PATH = `${ACCESS_HOME}/warnings`;
export const HISTORY_PATH = `${ACCESS_HOME}/history`;
export const NEW_ROLE_PATH = `${ACCESS_HOME}/roles/new`;
/** The household's groups: a part of the page of people. */
export const GROUPS_PATH = `${LIST_PATH.person}#groups`;
export const NEW_GROUP_PATH = `${ACCESS_HOME}/groups/new`;
/** What runs without a person: the services' call lists, the jobs and the roles of a test installation. */
export const SYSTEM_PATH = `${ACCESS_HOME}/system`;
/** The part of the Overview that holds the mode. */
export const MODE_PATH = `${ACCESS_HOME}#mode`;
/** What Enforce still needs, a part of the System and test page. */
export const ENFORCE_PATH = `${SYSTEM_PATH}#enforce`;

/** What the APIs page lists, as its address says it, and the channel the projection knows it by. */
export const API_TYPES = [
  { type: 'http', channel: 'http' }, { type: 'live', channel: 'ws' }, { type: 'command', channel: 'cli' }, { type: 'job', channel: 'job' },
];

/** A list page, with what is typed in its filter and, for the APIs, which type. */
export function listTo(kind, { q = '', type = null } = {}) {
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (kind === 'operation' && type && type !== 'http') query.set('type', type);
  const tail = query.toString();
  return (LIST_PATH[kind] ?? ACCESS_HOME) + (tail ? '?' + tail : '');
}

/**
 * Where an older address of the Overview leads now, or null when it is still
 * the Overview. `/admin/access?kind=person` was the list of people;
 * `#access-not-checked` was the part of the Overview that is now on Warnings.
 */
export function legacyTarget(search = '', hash = '') {
  const params = new URLSearchParams(search);
  const kind = params.get('kind');
  if (kind && LIST_PATH[kind]) {
    const type = API_TYPES.find(entry => entry.channel === params.get('channel'))?.type ?? null;
    if (['role', 'permission', 'view', 'operation'].includes(kind)) {
      const list = new URLSearchParams();
      for (const key of ['q', 'at', 'show']) if (params.get(key)) list.set(key, params.get(key));
      if (kind === 'operation' && type && type !== 'http') list.set('type', type);
      return LIST_PATH[kind] + (list.size ? '?' + list : '');
    }
    return listTo(kind, { q: params.get('q') ?? '', type });
  }
  if (hash === '#access-not-checked') return `${WARNINGS_PATH}#not-covered`;
  return null;
}
