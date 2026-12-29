import { ACTIONS_PATH, ACCESS_HOME, API_TYPES, LIST_PATH, NEW_ROLE_PATH } from './accessLinks.js';

export { ACTIONS_PATH };

const defaults = {
  mode: 'all', type: 'http', q: '', at: '', show: '', group: '', scope: '',
  extra: false, permission: '', operation: '', who: 'everyone', roleQuery: '',
  give: '', edit: false, targetType: '', targetId: '',
};

function entityId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    // Keep a malformed address available for the missing-entry view.
    return raw;
  }
}

function readTarget(params, state) {
  if (!params.has('targetType') && !params.has('targetId')) return;
  for (const key of ['targetType', 'targetId']) {
    const values = params.getAll(key);
    state[key] = values.length === 1 ? values[0] : '';
    if (!state[key].trim() || state[key].length > 512) state.invalidTarget = true;
  }
}

/** Read the raw pathname so a literal %2F inside an ID survives exactly one decode. */
export function readMapLocation({ pathname = ACTIONS_PATH, search = '' } = {}) {
  const rawPath = pathname.replace(/\/+$/, '');
  const path = rawPath.toLowerCase();
  const params = new URLSearchParams(search);
  const state = { ...defaults };
  for (const key of Object.keys(defaults)) {
    if (!params.has(key)) continue;
    state[key] = typeof defaults[key] === 'boolean' ? params.get(key) === '1' : params.get(key);
  }
  if (!['all', 'pages', 'apis'].includes(state.mode)) state.mode = defaults.mode;
  if (!API_TYPES.some(entry => entry.type === state.type)) state.type = defaults.type;
  if (!['open', 'refused', 'uncovered'].includes(state.show)) state.show = '';
  if (!state.who) state.who = defaults.who;
  readTarget(params, state);

  const overview = path === ACCESS_HOME ? params.get('kind') : '';
  const entity = rawPath.match(/^\/admin\/access\/(role|permission|operation)\/(.+)$/i);
  if (entity) {
    const kind = entity[1].toLowerCase();
    const raw = entity[2];
    const id = entityId(raw);
    if (kind === 'role') state.who = 'role:' + id;
    else {
      state[kind] = id;
      if (kind === 'operation') state.mode = 'apis';
    }
  } else if (path === NEW_ROLE_PATH || path === ACCESS_HOME + '/new-role') {
    state.who = 'new';
  } else if (path === LIST_PATH.role || path === ACCESS_HOME + '/role' || overview === 'role') {
    state.who = 'roles';
    state.roleQuery = state.q || state.roleQuery;
    state.q = '';
  } else if (path === LIST_PATH.view || overview === 'view') {
    state.mode = 'pages';
  } else if (path === LIST_PATH.operation || path === ACCESS_HOME + '/operation' || overview === 'operation') {
    state.mode = 'apis';
    if (overview) state.type = API_TYPES.find(entry => entry.channel === params.get('channel'))?.type ?? 'http';
  } else if (path === LIST_PATH.permission || path === ACCESS_HOME + '/permission' || overview === 'permission') {
    state.mode = 'all';
  }
  return state;
}

/** An invalid target must survive a redirect, even if both values were blank. */
export function mapTo(state = {}) {
  const params = new URLSearchParams();
  const targeted = state.targetType || state.targetId || state.invalidTarget;
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = state[key] ?? fallback;
    if (targeted && (key === 'targetType' || key === 'targetId')) {
      params.set(key, value);
    } else if (value && value !== fallback) {
      params.set(key, value === true ? '1' : value);
    }
  }
  const query = params.toString();
  return query ? ACTIONS_PATH + '?' + query : ACTIONS_PATH;
}
