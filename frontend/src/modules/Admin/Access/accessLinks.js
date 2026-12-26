// Addresses inside the Access view. Every neighbour on every page is rendered
// through linkTo, so a page and the pages around it always agree on a path.

import { CHANNEL, KIND } from './words.js';

export const ACCESS_HOME = '/admin/access';
export const ACCESS_API = 'api/v1/admin/access';

/** The kinds a page exists for. A view is an entry whose channel is `spa`. */
const PAGE_KIND = {
  operation: 'operation', view: 'operation', permission: 'permission', role: 'role',
  person: 'person', screen: 'screen', service: 'service',
};

export const KIND_WORD = Object.fromEntries(Object.entries(KIND).map(([kind, word]) => [kind, word.one]));

/** Ids are encoded whole: an operation id has dots and may have slashes. */
export function linkTo({ kind, id }) {
  const page = PAGE_KIND[kind];
  if (!page || typeof id !== 'string' || !id) return ACCESS_HOME;
  return `${ACCESS_HOME}/${page}/${encodeURIComponent(id)}`;
}

/** The projection route that answers for one entity. */
export function apiPathFor({ kind, id }) {
  const part = encodeURIComponent(id);
  if (kind === 'operation' || kind === 'view') return `${ACCESS_API}/operations/${part}`;
  if (kind === 'permission') return `${ACCESS_API}/permissions/${part}`;
  if (kind === 'role') return `${ACCESS_API}/roles/${part}`;
  return `${ACCESS_API}/principals/${kind}/${part}`;
}

export const channelWord = channel => CHANNEL[channel] ?? CHANNEL.http;
export const kindOfOperation = row => (row?.channel === 'spa' ? 'view' : 'operation');
