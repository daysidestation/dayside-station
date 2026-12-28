import { expect, it } from 'vitest';
import { ACCESS_HOME, linkTo } from './accessLinks.js';
import { ACTIONS_PATH, mapTo, readMapLocation } from './actionMapLinks.js';

function read(address) {
  const { pathname, search, hash } = new URL(address, 'https://example.test');
  return readMapLocation({ pathname, search, hash });
}

it('uses a single canonical address with implicit defaults', () => {
  expect(ACTIONS_PATH).toBe('/admin/access/actions');
  expect(read(ACTIONS_PATH)).toEqual({
    mode: 'all', type: 'http', q: '', at: '', show: '', group: '', scope: '',
    extra: false, permission: '', operation: '', who: 'everyone', roleQuery: '',
    give: '', edit: false, targetType: '', targetId: '',
  });
  expect(mapTo(read(ACTIONS_PATH))).toBe(ACTIONS_PATH);
  expect(mapTo({})).toBe(ACTIONS_PATH);
});

it.each([
  ['permissions?q=read&at=learning%2Fschool.items', { q: 'read', at: 'learning/school.items' }],
  ['apis', { mode: 'apis', type: 'http' }],
  ['apis?q=GET&type=live&at=core&show=uncovered', { mode: 'apis', q: 'GET', type: 'live', at: 'core', show: 'uncovered' }],
  ['apis?type=job&show=open', { mode: 'apis', type: 'job', show: 'open' }],
  ['apis?type=command', { mode: 'apis', type: 'command' }],
  ['views?show=refused&q=admin&at=core%2Fadmin', { mode: 'pages', q: 'admin', show: 'refused', at: 'core/admin' }],
  ['roles?q=school+staff', { who: 'roles', q: '', roleQuery: 'school staff' }],
  ['roles/new?give=school.*', { who: 'new', give: 'school.*' }],
  ['new-role', { who: 'new' }],
  ['role/helper?edit=1', { who: 'role:helper', edit: true }],
  ['role', { who: 'roles' }],
  ['permission', { mode: 'all' }],
  ['operation', { mode: 'apis' }],
  ['permission/unknown.item', { permission: 'unknown.item' }],
  ['operation/unknown%2Fid~v2', { operation: 'unknown/id~v2' }],
  ['role/unknown%25', { who: 'role:unknown%' }],
  ['RoLe%2Ffoo', { who: 'everyone' }],
  ['RoLe/School%2FStaff%252F%25?edit=1', { who: 'role:School/Staff%2F%', edit: true }],
  ['RoLeS?q=Helper', { who: 'roles', roleQuery: 'Helper', q: '' }],
  ['ROLES/NEW?give=school.*', { who: 'new', give: 'school.*' }],
  ['New-Role', { who: 'new' }],
  ['oPeRaTiOn/Tags%2FOne%252F~wide', { mode: 'apis', operation: 'Tags/One%2F~wide' }],
  ['PeRmIsSiOn/Note.Write', { permission: 'Note.Write' }],
  ['?kind=role&q=help', { who: 'roles', roleQuery: 'help', q: '' }],
  ['?kind=permission&page=2&q=read', { mode: 'all', q: 'read' }],
  ['?kind=operation&channel=ws&q=send', { mode: 'apis', type: 'live', q: 'send' }],
  ['?kind=operation&channel=cli', { mode: 'apis', type: 'command' }],
  ['?kind=operation&channel=job&page=3', { mode: 'apis', type: 'job' }],
  ['?kind=operation&channel=http', { mode: 'apis', type: 'http' }],
  ['?kind=view&q=admin', { mode: 'pages', q: 'admin' }],
])('migrates %s and retains its state on Back', (suffix, expected) => {
  const state = read(ACCESS_HOME + (suffix.startsWith('?') ? '' : '/') + suffix);
  expect(state).toMatchObject(expected);
  expect(read(mapTo(state))).toEqual(state);
});

it('decodes each whole id once, including a literal encoded slash and a variant', () => {
  expect(read('/ADMIN/Access/RoLe/TeAcHeR').who).toBe('role:TeAcHeR');
  const id = 'media/raw%2Fv2+100%~wide';
  for (const kind of ['view', 'operation']) {
    const state = read(linkTo({ kind, id }));
    expect(state.operation).toBe(id);
    expect(read(mapTo(state)).operation).toBe(id);
  }
  expect(read(ACCESS_HOME + '/operation/%broken').operation).toBe('%broken');
});

it('round trips independent filters, open rows and the chosen caller and target', () => {
  const state = {
    mode: 'apis', type: 'live', q: 'tag + %', at: 'core/nfc', show: 'open', group: 'core',
    scope: 'tag.read', extra: true, permission: 'tag.read', operation: 'tag/send~wide',
    who: 'screen:hall:one', roleQuery: 'helper', give: 'school.*', edit: true,
    targetType: 'device', targetId: 'A/B%',
  };
  expect(mapTo(state)).toBe(ACTIONS_PATH + '?mode=apis&type=live&q=tag+%2B+%25&at=core%2Fnfc&show=open'
    + '&group=core&scope=tag.read&extra=1&permission=tag.read&operation=tag%2Fsend%7Ewide'
    + '&who=screen%3Ahall%3Aone&roleQuery=helper&give=school.*&edit=1&targetType=device&targetId=A%2FB%25');
  expect(read(mapTo(state))).toEqual(state);
});

it.each(['targetId=A', 'targetType=device', 'targetType=&targetId=', 'targetType=device&targetId=A&targetId=B'])(
  'keeps an invalid target explicit across a redirect (%s)', query => {
    const state = read(ACTIONS_PATH + '?who=person:p&' + query);
    expect(state.invalidTarget).toBe(true);
    const params = new URL(mapTo(state), 'https://example.test').searchParams;
    expect(params.has('targetType')).toBe(true);
    expect(params.has('targetId')).toBe(true);
    expect(read(mapTo(state))).toEqual(state);
  },
);

it('normalizes invalid filters without losing an explicit unknown principal', () => {
  const state = read(ACTIONS_PATH + '?type=spa&mode=missing&show=hidden&edit=0&extra=true&who=person:missing');
  expect(state).toEqual({ ...read(ACTIONS_PATH), who: 'person:missing' });
});
