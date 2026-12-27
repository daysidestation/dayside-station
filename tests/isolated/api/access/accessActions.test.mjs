// @vitest-environment node
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createAccessModel } from '../../../../__capabilities/iam/server/application/AccessModel.mjs';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { isAdminPath } from '#api/middleware/sensitiveBrowserAccess.mjs';

/** The outline and the pages of the actions map, over the real contracts and an invented household. */
const manifests = readContractManifests();
const member = (personId, roles) => ({ householdId: 'home', personId, accountId: 'account-' + personId, ageClass: 'adult', active: true, revision: 1, roles });
const roster = { householdId: 'home', members: [member('ola', ['owner', 'admin']), member('ada', ['admin']), member('pat', ['member'])] };
const assignment = (id, roleId, subject, resource = null, extra = {}) => ({ id, roleId, subject, resource, ...extra });
const pat = { kind: 'person', id: 'pat' };
const policy = {
  householdId: 'home', revision: 7, groups: [],
  roles: [
    { id: 'mapper', name: 'Mapper', direct: ['nfc.tags.map'], parents: [] },
    { id: 'schooling', name: 'Schooling', direct: [], parents: [], patterns: ['school.*'] },
    { id: 'teacher', name: 'Teacher', direct: ['media.read'].filter(id => manifests.some(row => row.permissions?.some(entry => entry.id === id))), parents: ['schooling', 'mapper'] },
    { id: 'empty', name: 'Empty', direct: [], parents: [] },
  ],
  assignments: [assignment('one', 'mapper', pat, { type: 'device', id: 'A' }), assignment('two', 'teacher', pat)],
  grants: [
    { id: 'deny.pat', action: 'nfc.tags.map', scope: 'household', effect: 'deny', mandatory: false, grantee: pat },
    { id: 'allow.pat', action: 'nfc.tags.read', scope: 'household', effect: 'allow', mandatory: false, grantee: { kind: 'account', id: 'account-pat' } },
    { id: 'allow.group', action: 'nfc.tags.read', scope: 'household', effect: 'allow', mandatory: false, grantee: { kind: 'group', id: 'staff' } },
  ],
};
const model = (extra = {}) => createAccessModel({ manifests, policy, roster, screens: { paired: [] }, services: [], mode: 'warn',
  alsoNeeds: row => row.channel === 'http' && isAdminPath(row.operation.split(' ')[1].replace(/^\/api\/v1(?=\/|$)/, ''), {}) ? ['admin.enter'] : [], ...extra });
const find = (view, id) => view.permissionTree().permissions.find(row => row.id === id);

describe('the outline of the actions map', () => {
  it('gives for every permission exactly the roles its own answer gives', () => {
    const view = model();
    const outline = view.permissionTree().permissions;
    expect(outline.length).toBeGreaterThan(400);
    for (const row of outline) {
      const own = view.permission(row.id);
      expect([row.id, row.roles, row.path, row.label, row.operations]).toEqual([row.id, own.roles, own.path, own.label, own.operations.length]);
      expect([row.id, row.extra]).toEqual([row.id, own.operations.filter(entry => view.operation(entry.id).alsoNeeds.length).length]);
    }
    const roles = outline.flatMap(row => row.roles);
    expect(new Set(roles.map(row => row.how))).toEqual(new Set(['direct', 'default', 'inherited']));
    expect(roles).toContainEqual({ id: 'teacher', how: 'inherited', pattern: 'school.*', from: 'schooling' });
    // A parent that names the action itself is named too, on the outline and on the permission's own answer.
    for (const row of [find(view, 'nfc.tags.map'), view.permission('nfc.tags.map')]) expect(row.roles).toContainEqual({ id: 'teacher', how: 'inherited', from: 'mapper' });
    for (const row of roles.filter(entry => entry.how === 'inherited')) expect(row.from).toEqual(expect.any(String));
    expect(roles.some(row => row.id === 'empty')).toBe(false);
  });

  it('keeps a personal denial visible beside the role that gives the action, and counts only personal grants', () => {
    const view = model();
    const map = find(view, 'nfc.tags.map');
    expect(map.roles).toContainEqual({ id: 'mapper', how: 'direct' });
    expect(map).toMatchObject({ exceptions: { allow: 0, deny: 1 }, limited: 1 });
    expect(map.extra).toBeGreaterThan(0);
    expect(find(view, 'nfc.tags.read')).toMatchObject({ exceptions: { allow: 1, deny: 0 }, limited: 0 });
  });

  it('counts a fixed workload assignment only for the actions it was published with', () => {
    const view = model({ policy: { ...policy, assignments: [assignment('agent', 'teacher', { kind: 'service', id: 'agent' }, { type: 'device', id: 'A' },
      { workloadBinding: 'key', workloadActions: ['nfc.tags.submit'] })] } });
    expect(find(view, 'nfc.tags.map').limited).toBe(0);
  });

  it('names every permission as its contract does, and says what is checked for the opened row', () => {
    const declared = new Map(manifests.flatMap(row => row.permissions ?? []).map(row => [row.id, row.label]));
    const view = model();
    for (const row of view.permissionTree().permissions) {
      expect([row.id, row.label]).toEqual([row.id, expect.any(String)]);
      expect([row.id, row.label]).toEqual([row.id, declared.get(row.id)]);
    }
    const map = view.permission('nfc.tags.map');
    expect(map.conditions).toEqual({ callerKinds: ['device', 'account'], surfaces: ['service', 'browser'], proof: ['device', 'session'], relationship: 'device-owner', authority: null });
    expect(map.operations.some(row => row.alsoNeeds?.includes('nfc.tags.read'))).toBe(true);
    // A contract the check refused is still listed. It has no name to show.
    const unnamed = manifests.map(row => ({ ...row, permissions: row.permissions?.map(({ label: _label, ...entry }) => entry) }));
    expect(find(model({ manifests: unnamed }), 'nfc.tags.map').label).toBeNull();
  });

  it('gives no roles, not none, when the policy or a role in it cannot be read', () => {
    const broken = model({ policy: { ...policy, roles: [{ id: 'mapper', name: 'Mapper', direct: [], parents: ['gone'] }] } });
    for (const view of [model({ policy: null, reasons: { roles: 'policy_unreadable' } }), broken]) {
      const tree = view.permissionTree();
      expect(tree.permissions.every(row => row.roles === null && row.limited === null)).toBe(true);
      expect(tree.reasons.roles).toBeTruthy();
    }
  });

  it('lists every page once with its declared access, and its roles are one lookup away', () => {
    const view = model();
    const { total, items } = view.operationTree({ channel: 'spa', rows: true });
    expect([total, items.length]).toEqual([view.summary().counts.views, total]);
    const byAccess = Object.groupBy(items, row => row.access);
    expect(Object.keys(byAccess).sort()).toEqual(['protected', 'public', 'refused']);
    // Some of them name a technical action. The declared class still stands.
    expect([...byAccess.public, ...byAccess.refused].some(row => row.action)).toBe(true);
    const known = new Set(view.permissionTree().permissions.map(row => row.id));
    for (const row of byAccess.protected) expect([row.id, known.has(row.action), Boolean(row.group), Boolean(row.operation)]).toEqual([row.id, true, true, true]);
  });

  it('stays one small answer', () => {
    const size = value => { const body = JSON.stringify(value); return { bytes: body.length, gzip: gzipSync(body).length }; };
    const timed = work => { const start = performance.now(); const value = work(); return { ms: Math.round(performance.now() - start), ...size(value) }; };
    const view = model();
    const outline = timed(() => view.permissionTree());
    const { permissions, ...rest } = view.permissionTree();
    const before = size({ ...rest, permissions: permissions.map(({ label: _l, path: _p, roles: _r, exceptions: _e, extra: _x, limited: _m, ...row }) => row) });
    const measured = { outline, before, pages: timed(() => view.operationTree({ channel: 'spa', rows: true })), adminEnter: timed(() => view.permission('admin.enter')) };
    if (process.env.MEASURE) console.log(JSON.stringify(measured));
    expect(measured.outline.gzip).toBeLessThan(60_000);
    expect(measured.adminEnter.bytes).toBeLessThan(150_000);
  });
});
