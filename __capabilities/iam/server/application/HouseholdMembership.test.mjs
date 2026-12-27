// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createHouseholdMembership } from './HouseholdMembership.mjs';

const year = new Date().getUTCFullYear();

function setup({ failOn = null, reshape = () => {} } = {}) {
  const files = {
    household: { household_id: 'home', head: 'adult-a', users: ['adult-a', 'adult-b', 'adult-d', 'adult-e', 'child-c'] },
    profiles: {
      'adult-a': { birthyear: 1980, type: 'owner', roles: ['sysadmin'] },
      'adult-b': { birthyear: 1982, type: 'family_member', roles: ['parent', 'member'] },
      'adult-d': { birthyear: 1985, type: 'family_member', roles: ['admin'] },
      'adult-e': { birthyear: 1990, type: 'family_member', roles: [] },
      'child-c': { birthyear: year - 9, type: 'family_member', roles: ['member'] },
    },
    passwords: new Set(['adult-a', 'adult-b', 'adult-d']),
  };
  reshape(files);
  const history = [];
  const ended = [];
  const writes = [];
  let tokens = 0;
  const failing = name => { if (failOn === name) throw new Error('disk'); };
  const api = createHouseholdMembership({
    token: () => 'digest-' + (++tokens), endSessions: id => { failing('end:' + id); ended.push(id); },
    record: entry => { failing('record'); history.push(entry); return true; },
    store: {
      readHousehold: () => {
        if (writes.includes('household')) failing('unreadable-after-write');
        return structuredClone(files.household);
      },
      writeHousehold: value => {
        failing('household');
        writes.push('household');
        files.household = structuredClone(value);
        failing('after-household');
        failing('unreadable-after-write');
      },
      readProfile: id => (files.profiles[id] ? structuredClone(files.profiles[id]) : null),
      writeProfile: (id, value) => { failing('profile:' + id + ':' + writes.filter(row => row === id).length); writes.push(id); files.profiles[id] = structuredClone(value); },
      hasPassword: id => files.passwords.has(id),
    },
  });
  const change = (actor, wanted, confirm) => {
    const preview = api.preview(actor, wanted);
    return preview.status ? preview : api.activate(actor, preview.digest, confirm);
  };
  return { api, files, history, ended, writes, change };
}

describe('household membership', () => {
  it('reads each person as owner, administrator or member, from the profiles and the household head', () => {
    const { api } = setup();
    expect(api.read('adult-a')).toEqual({ ownerId: 'adult-a', you: 'adult-a', canChange: true, people: [
      { id: 'adult-a', membership: 'owner', adult: true, signIn: true, unfit: null },
      { id: 'adult-b', membership: 'member', adult: true, signIn: true, unfit: null },
      { id: 'adult-d', membership: 'admin', adult: true, signIn: true, unfit: null },
      { id: 'adult-e', membership: 'member', adult: true, signIn: false, unfit: 'no_sign_in' },
      { id: 'child-c', membership: 'member', adult: false, signIn: false, unfit: 'not_adult' },
    ] });
    expect(api.read('adult-d').canChange).toBe(false);
  });

  it('the owner makes a member an administrator and back, keeping every other role, and signs them out', () => {
    const { files, history, ended, change } = setup();
    expect(change('adult-a', { kind: 'role', personId: 'adult-b', role: 'admin' })).toMatchObject({ done: true, summary: { from: 'member', to: 'admin' } });
    expect(files.profiles['adult-b']).toEqual({ birthyear: 1982, type: 'family_member', roles: ['parent', 'member', 'admin', 'household-admin'] });
    expect(change('adult-a', { kind: 'role', personId: 'adult-b', role: 'member' })).toMatchObject({ done: true });
    expect(files.profiles['adult-b'].roles).toEqual(['parent', 'member']);
    expect(ended).toEqual(['adult-b', 'adult-b']);
    expect(history.map(row => [row.change, row.actor, row.person, row.from, row.to])).toEqual([
      ['role', 'adult-a', 'adult-b', 'member', 'admin'], ['role', 'adult-a', 'adult-b', 'admin', 'member']]);
    expect(files.household.head).toBe('adult-a');
  });

  it('refuses an administrator who is not the owner, a member and a stranger, and writes nothing', () => {
    const { api, files, history, writes, change } = setup();
    const before = structuredClone(files);
    for (const actor of ['adult-d', 'adult-b', 'child-c', 'nobody']) {
      expect(change(actor, { kind: 'role', personId: 'adult-b', role: 'admin' })).toEqual({ status: 403, code: 'owner_only' });
      expect(change(actor, { kind: 'role', personId: actor, role: 'admin' })).toEqual({ status: 403, code: 'owner_only' });
      expect(change(actor, { kind: 'handover', personId: actor })).toEqual({ status: 403, code: 'owner_only' });
    }
    // The owner's digest is no use to somebody else.
    const { digest } = api.preview('adult-a', { kind: 'role', personId: 'adult-b', role: 'admin' });
    expect(api.activate('adult-d', digest)).toEqual({ status: 409, code: 'stale' });
    expect(files).toEqual(before);
    expect([history, writes]).toEqual([[], []]);
  });

  it('the owner cannot stop being the owner except by handing over', () => {
    const { files, writes, change } = setup();
    expect(change('adult-a', { kind: 'role', personId: 'adult-a', role: 'member' })).toEqual({ status: 409, code: 'owner_needs_handover' });
    expect(change('adult-a', { kind: 'role', personId: 'adult-a', role: 'admin' })).toEqual({ status: 409, code: 'owner_needs_handover' });
    expect(change('adult-a', { kind: 'handover', personId: 'adult-a' }, 'adult-a')).toEqual({ status: 409, code: 'no_change' });
    expect(files.household.head).toBe('adult-a');
    expect(writes).toEqual([]);
  });

  it('a child, a person who cannot sign in and a stranger cannot become an administrator or the owner', () => {
    const { files, writes, change } = setup();
    for (const [personId, code] of [['child-c', 'not_adult'], ['adult-e', 'no_sign_in']]) {
      expect(change('adult-a', { kind: 'role', personId, role: 'admin' })).toEqual({ status: 409, code });
      expect(change('adult-a', { kind: 'handover', personId }, personId)).toEqual({ status: 409, code });
    }
    expect(change('adult-a', { kind: 'handover', personId: 'stranger' }, 'stranger')).toEqual({ status: 404, code: 'no_such_member' });
    expect(change('adult-a', { kind: 'role', personId: 'adult-b', role: 'owner' })).toEqual({ status: 400, code: 'invalid_change' });
    files.profiles['child-c'].birthyear = undefined;
    expect(change('adult-a', { kind: 'role', personId: 'child-c', role: 'admin' })).toEqual({ status: 409, code: 'not_adult' });
    expect(writes).toEqual([]);
  });

  it('a household whose parents both have type owner has one owner, the head, and a change leaves the type alone', () => {
    // An older household file: both parents typed owner, only the head with roles, nobody else with a roles list at all.
    const reshape = files => {
      files.profiles['adult-b'] = { birthyear: 1982, type: 'owner' };
      files.profiles['adult-e'] = { birthyear: 1990, type: 'family_member' };
      files.profiles['child-c'] = { birthyear: year - 9, type: 'family_member' };
      files.passwords.add('adult-b');
    };
    const { api, files, writes, change } = setup({ reshape });
    const read = api.read('adult-a');
    expect(read).toMatchObject({ ownerId: 'adult-a', canChange: true });
    expect(read.people.filter(row => row.membership === 'owner').map(row => row.id)).toEqual(['adult-a']);
    expect(Object.fromEntries(read.people.map(row => [row.id, row.membership]))).toMatchObject({ 'adult-b': 'member', 'adult-e': 'member', 'child-c': 'member' });
    // Reading wrote nothing, and the other parent decides nothing.
    expect(writes).toEqual([]);
    expect(api.preview('adult-b', { kind: 'role', personId: 'adult-d', role: 'member' })).toEqual({ status: 403, code: 'owner_only' });
    // Administrator and back: the type that other features read is still there.
    expect(change('adult-a', { kind: 'role', personId: 'adult-b', role: 'admin' })).toMatchObject({ done: true });
    expect(files.profiles['adult-b']).toEqual({ birthyear: 1982, type: 'owner', roles: ['admin', 'household-admin'] });
    expect(api.read('adult-a').ownerId).toBe('adult-a');
    expect(change('adult-a', { kind: 'role', personId: 'adult-b', role: 'member' })).toMatchObject({ done: true });
    expect(files.profiles['adult-b']).toEqual({ birthyear: 1982, type: 'owner', roles: [] });
    // Handed over, there is still exactly one owner.
    expect(change('adult-a', { kind: 'handover', personId: 'adult-b' }, 'adult-b')).toMatchObject({ done: true });
    const after = api.read('adult-b');
    expect(after.people.filter(row => row.membership === 'owner').map(row => row.id)).toEqual(['adult-b']);
    expect(after.people.find(row => row.id === 'adult-a').membership).toBe('admin');
    expect(files.profiles['adult-a']).toMatchObject({ type: 'owner', roles: ['admin', 'household-admin'] });
  });

  it('a handover needs the successor named a second time, then moves the ownership and keeps the outgoing owner an administrator', () => {
    const { api, files, history, ended } = setup();
    const preview = api.preview('adult-a', { kind: 'handover', personId: 'adult-b' });
    expect(preview).toMatchObject({ needsConfirm: true, summary: { kind: 'handover', personId: 'adult-b', to: 'owner', outgoing: 'adult-a', outgoingTo: 'admin', signedOut: ['adult-a', 'adult-b'] } });
    expect(api.activate('adult-a', preview.digest)).toEqual({ status: 400, code: 'confirm_required' });
    expect(api.activate('adult-a', preview.digest, 'adult-d')).toEqual({ status: 400, code: 'confirm_required' });
    expect(files.household.head).toBe('adult-a');
    expect(history).toEqual([]);
    expect(api.activate('adult-a', preview.digest, 'adult-b')).toMatchObject({ done: true });
    expect(files.household.head).toBe('adult-b');
    expect(files.profiles['adult-b']).toMatchObject({ type: 'owner', roles: ['parent', 'member', 'sysadmin'] });
    // The type stays: other features read it (parent approval, supervision). The head is what moved.
    expect(files.profiles['adult-a']).toMatchObject({ type: 'owner', roles: ['admin', 'household-admin'] });
    expect(ended.sort()).toEqual(['adult-a', 'adult-b']);
    expect(history).toMatchObject([{ change: 'handover', actor: 'adult-a', person: 'adult-b', from: 'member', to: 'owner' }]);
    // The digest is spent, and the former owner decides nothing now.
    expect(api.activate('adult-a', preview.digest, 'adult-b')).toEqual({ status: 409, code: 'stale' });
    expect(api.preview('adult-a', { kind: 'handover', personId: 'adult-a' })).toEqual({ status: 403, code: 'owner_only' });
    expect(api.read('adult-b')).toMatchObject({ ownerId: 'adult-b', canChange: true });
  });

  it('a change that moved under the preview is refused as stale', () => {
    const { api, files } = setup();
    const preview = api.preview('adult-a', { kind: 'role', personId: 'adult-b', role: 'admin' });
    files.passwords.delete('adult-b');
    expect(api.activate('adult-a', preview.digest)).toEqual({ status: 409, code: 'no_sign_in' });
    const second = api.preview('adult-a', { kind: 'role', personId: 'adult-d', role: 'member' });
    files.profiles['adult-d'].roles = ['admin', 'parent', 'sysadmin'];
    expect(api.activate('adult-a', second.digest)).toEqual({ status: 409, code: 'stale' });
    expect(files.profiles['adult-d'].roles).toEqual(['admin', 'parent', 'sysadmin']);
  });

  it('nothing is changed when the history cannot be written', () => {
    const { files, writes, change } = setup({ failOn: 'record' });
    const before = structuredClone(files);
    expect(change('adult-a', { kind: 'handover', personId: 'adult-b' }, 'adult-b')).toMatchObject({ status: 503, code: 'history_unavailable', retryable: true });
    expect(change('adult-a', { kind: 'role', personId: 'adult-b', role: 'admin' })).toMatchObject({ status: 503, code: 'history_unavailable', retryable: true });
    expect([files, writes]).toEqual([before, []]);
  });

  it.each([['profile:adult-a:0'], ['profile:adult-b:0'], ['household']])('a handover that fails at %s leaves the owner the owner, inside Admin, and says so in the history', failOn => {
    const { files, history, change } = setup({ failOn });
    expect(() => change('adult-a', { kind: 'handover', personId: 'adult-b' }, 'adult-b')).toThrow('disk');
    expect(files.household.head).toBe('adult-a');
    expect(files.profiles['adult-a']).toMatchObject({ type: 'owner' });
    expect(files.profiles['adult-a'].roles).toContain('sysadmin');
    expect(files.profiles['adult-b']).toEqual({ birthyear: 1982, type: 'family_member', roles: ['parent', 'member'] });
    expect(history.at(-1)).toMatchObject({ change: 'handover', failed: true });
  });

  it('a handover that fails after the head moved has an owner, and the outgoing owner is still an administrator', () => {
    const { api, files, history, change } = setup({ failOn: 'profile:adult-a:1' });
    const result = change('adult-a', { kind: 'handover', personId: 'adult-b' }, 'adult-b');
    expect(result).toMatchObject({ done: true, summary: { personId: 'adult-b', warning: 'handover_incomplete' } });
    expect(result.summary.signedOut.sort()).toEqual(['adult-a', 'adult-b']);
    expect(api.read('adult-b')).toMatchObject({ ownerId: 'adult-b', canChange: true });
    expect(api.read('adult-a').people.find(row => row.id === 'adult-a').membership).toBe('admin');
    expect(files.profiles['adult-a'].roles).toEqual(expect.arrayContaining(['admin']));
    expect(history.at(-1)).toMatchObject({ incomplete: true });
    expect(history.at(-1).failed).toBeUndefined();
  });

  it.each([['adult-b', []], ['adult-a', ['adult-b']]])('only confirms the sign-outs that finished if signing out %s throws', (id, signedOut) => {
    const { files, history, change } = setup({ failOn: 'end:' + id });
    const result = change('adult-a', { kind: 'handover', personId: 'adult-b' }, 'adult-b');
    expect(files.household.head).toBe('adult-b');
    expect(result.summary).toMatchObject({ warning: 'handover_incomplete', signedOut });
    expect(history.at(-1)).toMatchObject({ incomplete: true });
    expect(history.at(-1).failed).toBeUndefined();
  });

  it('does not roll the profiles back if the new head is already on disk when the writer throws', () => {
    const { api, files, history, change } = setup({ failOn: 'after-household' });
    const result = change('adult-a', { kind: 'handover', personId: 'adult-b' }, 'adult-b');
    expect(files.household.head).toBe('adult-b');
    expect(api.read('adult-b')).toMatchObject({ ownerId: 'adult-b', canChange: true });
    expect(result.summary).toMatchObject({ warning: 'handover_incomplete', signedOut: [] });
    expect(history.at(-1).failed).toBeUndefined();
  });

  it('does not guess the owner or undo either profile if a failed write cannot be checked', () => {
    const { files, history, change, writes } = setup({ failOn: 'unreadable-after-write' });
    const result = change('adult-a', { kind: 'handover', personId: 'adult-b' }, 'adult-b');
    expect(result).toMatchObject({ status: 503, code: 'handover_unconfirmed', retryable: false });
    expect(writes).toEqual(['adult-a', 'adult-b', 'household']);
    expect(files.profiles['adult-b'].type).toBe('owner');
    expect(history.at(-1)).toMatchObject({ incomplete: true });
    expect(history.at(-1).failed).toBeUndefined();
  });

  it('a preview is kept five minutes', () => {
    let now = 1_000;
    const api = createHouseholdMembership({ clock: () => now, token: () => 'd', record: vi.fn(() => true), store: {
      readHousehold: () => ({ head: 'adult-a', users: ['adult-a', 'adult-b'] }), writeHousehold() {}, writeProfile: vi.fn(),
      readProfile: id => ({ birthyear: 1980, type: id === 'adult-a' ? 'owner' : 'family_member', roles: [] }), hasPassword: () => true } });
    const { digest } = api.preview('adult-a', { kind: 'role', personId: 'adult-b', role: 'admin' });
    now += 5 * 60_000;
    expect(api.activate('adult-a', digest)).toEqual({ status: 409, code: 'stale' });
  });
});
