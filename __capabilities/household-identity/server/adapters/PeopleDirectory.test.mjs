import { it, expect, describe, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PeopleDirectory } from '../application/PeopleDirectory.mjs';
import { YamlNamedGuestStore } from './YamlNamedGuestStore.mjs';

it('keeps ordered members separate from revisioned visitors and resolves archived history', async () => {
 const dir=mkdtempSync(join(tmpdir(),'people-'));
 try {
  const members=['b','a'];
  const directory=new PeopleDirectory({householdDirectory:{userIds:()=>members,userProfile:id=>({display_name:id.toUpperCase()})},guestStore:new YamlNamedGuestStore({pathForHousehold:()=>join(dir,'identity','named-guests.yml')})});
  expect((await directory.list({householdId:'h'})).map(x=>x.person.id)).toEqual(members);
  const created=await directory.createGuest({householdId:'h',input:{id:'visitor',name:'Visitor',avatar:{kind:'user-avatar',userId:'visitor'}},expectedRevision:0});
  expect(created.revision).toBe(1);
  await expect(directory.updateGuest({householdId:'h',id:'visitor',input:{name:'Renamed'},expectedRevision:0})).rejects.toThrow(/revision/i);
  await directory.updateGuest({householdId:'h',id:'visitor',input:{name:'Renamed'},expectedRevision:1});
  await directory.archiveGuest({householdId:'h',id:'visitor',expectedRevision:2});
  expect((await directory.list({householdId:'h'})).map(x=>x.person.id)).toEqual(members);
  expect(await directory.resolve({householdId:'h',person:{kind:'guest',id:'visitor'}})).toMatchObject({display:{name:'Renamed'},active:false});
  expect(await directory.resolve({householdId:'h',person:{kind:'guest',id:'missing'}})).toBeNull();
  expect(members).toEqual(['b','a']);
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
it('rejects non-string guest IDs without persisting a revision', async () => {
 const dir=mkdtempSync(join(tmpdir(),'people-'));
 try {
  const store=new YamlNamedGuestStore({pathForHousehold:()=>join(dir,'named-guests.yml')});
  const directory=new PeopleDirectory({householdDirectory:{userIds:()=>[]},guestStore:store});
  await expect(directory.createGuest({householdId:'h',input:{id:42,name:'Visitor'},expectedRevision:0})).rejects.toThrow(/invalid/i);
  expect(store.read('h')).toEqual({schema:'named-guests/v1',revision:0,guests:[]});
 } finally { rmSync(dir,{recursive:true,force:true}); }
});

it('gives each household member their portrait unless the profile names another', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'people-'));
  try {
    const profiles = { 'member-1': { group_label: 'Dad' }, 'member-2': { name: 'Two', avatar: { kind: 'user-avatar', userId: 'shared' } } };
    const directory = new PeopleDirectory({
      householdDirectory: { userIds: () => Object.keys(profiles), userProfile: (id) => profiles[id] },
      guestStore: new YamlNamedGuestStore({ pathForHousehold: () => join(dir, 'identity', 'named-guests.yml') }),
    });
    const [first, second] = await directory.list({ householdId: 'h' });
    expect(first.display).toEqual({ name: 'Dad', avatar: { kind: 'user-avatar', userId: 'member-1' } });
    expect(second.display.avatar).toEqual({ kind: 'user-avatar', userId: 'shared' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('createGuest without an id: the directory mints a slug of the name', () => {
  let dir; let store; let directory;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'people-'));
    store = new YamlNamedGuestStore({ pathForHousehold: () => join(dir, 'named-guests.yml') });
    directory = new PeopleDirectory({ householdDirectory: { userIds: () => [] }, guestStore: store });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('slugs the name: lowercase, non-alphanumerics to "-", trimmed, at most 64', async () => {
    const created = await directory.createGuest({ householdId: 'h', input: { name: '  Guest 1 (Visitor)! ' }, expectedRevision: 0 });
    expect(created).toMatchObject({ id: 'guest-1-visitor', created: true, revision: 1 });
    expect(store.read('h').guests).toEqual([{ id: 'guest-1-visitor', name: '  Guest 1 (Visitor)! ', avatar: null, active: true }]);
    const long = await directory.createGuest({ householdId: 'h', input: { name: `${'a'.repeat(63)} b` }, expectedRevision: 1 });
    expect(long.id).toBe('a'.repeat(63));
    expect(long.id.length).toBeLessThanOrEqual(64);
  });

  it('falls back to "guest" when the name has no letters or digits', async () => {
    expect((await directory.createGuest({ householdId: 'h', input: { name: '***' }, expectedRevision: 0 })).id).toBe('guest');
  });

  it('is idempotent: the same name (case and spaces aside) returns the active guest without writing, even at a stale revision', async () => {
    await directory.createGuest({ householdId: 'h', input: { name: 'Guest 1' }, expectedRevision: 0 });
    const replay = await directory.createGuest({ householdId: 'h', input: { name: ' guest 1 ' }, expectedRevision: 0 });
    expect(replay).toMatchObject({ id: 'guest-1', created: false, revision: 1 });
    expect(store.read('h').revision).toBe(1);
    expect(store.read('h').guests).toHaveLength(1);
  });

  it('suffixes -2, -3 when the slug belongs to a different name or an archived guest', async () => {
    await directory.createGuest({ householdId: 'h', input: { name: 'Guest-1' }, expectedRevision: 0 });
    const second = await directory.createGuest({ householdId: 'h', input: { name: 'Guest 1' }, expectedRevision: 1 });
    expect(second.id).toBe('guest-1-2');
    await directory.archiveGuest({ householdId: 'h', id: 'guest-1-2', expectedRevision: 2 });
    const third = await directory.createGuest({ householdId: 'h', input: { name: 'Guest 1' }, expectedRevision: 3 });
    expect(third).toMatchObject({ id: 'guest-1-3', created: true });
    const replay = await directory.createGuest({ householdId: 'h', input: { name: 'GUEST 1' }, expectedRevision: 0 });
    expect(replay).toMatchObject({ id: 'guest-1-3', created: false });
  });

  it('a new name at a stale revision is still refused', async () => {
    await directory.createGuest({ householdId: 'h', input: { name: 'Guest 1' }, expectedRevision: 0 });
    await expect(directory.createGuest({ householdId: 'h', input: { name: 'Guest 2' }, expectedRevision: 0 })).rejects.toMatchObject({ code: 'revision_conflict' });
  });

  it('refuses a missing or blank name without writing', async () => {
    await expect(directory.createGuest({ householdId: 'h', input: { name: '  ' }, expectedRevision: 0 })).rejects.toMatchObject({ code: 'invalid_guest' });
    await expect(directory.createGuest({ householdId: 'h', input: {}, expectedRevision: 0 })).rejects.toMatchObject({ code: 'invalid_guest' });
    expect(store.read('h').revision).toBe(0);
  });

  it('an explicit id behaves as before (no idempotency, exact id kept)', async () => {
    const created = await directory.createGuest({ householdId: 'h', input: { id: 'guest_abc', name: 'Guest 1' }, expectedRevision: 0 });
    expect(created).toMatchObject({ id: 'guest_abc', created: true });
    await expect(directory.createGuest({ householdId: 'h', input: { id: 'guest_abc', name: 'Guest 1' }, expectedRevision: 1 })).rejects.toMatchObject({ code: 'revision_conflict' });
  });
});
