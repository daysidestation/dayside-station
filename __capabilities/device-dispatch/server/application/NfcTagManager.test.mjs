import { it, expect } from 'vitest';
import { build } from '../../../../tests/isolated/composition/phoneNfcFixtures.mjs';
import { mutationSubject, NfcTagManager } from './NfcTagManager.mjs';
import { createPhoneNfcTagAdmin } from '../composition/phoneNfcTaps.mjs';

const context = { householdId: 'home', canRead: true, canMap: true, canRemove: true };
function setup(files) {
  const { repo: tags } = build({ files });
  const manager = new NfcTagManager({
    tags,
    householdId: 'home',
    nfcUsage: { usageFor: (uid) => ({ lastUsedAtMs: uid === '04bb' ? 100 : null }) },
  });
  return { manager, tags, send: (command) => manager.handle(context, command) };
}
it('sameRegistryDifferentPrincipals', async () => {
  const { manager, tags, send } = setup();
  const admin = createPhoneNfcTagAdmin({ manager, tags, deviceConfigOf: () => ({ nfc_admin: true }) });
  const web = await send({ op: 'read' });
  const phone = await admin.handle({ deviceId: 'phone', op: 'read', requestId: 'read-0001' });
  expect(web.tags).toEqual(phone.tags);
  expect(web.tags.map((t) => t.uid)).toEqual(['04bb', '04aa', '04cc']);
  expect(JSON.stringify(await send({ op: 'read', uid: '04bb' }))).not.toContain('lock-up');
  await expect(manager.handle({ ...context, householdId: 'other' }, { op: 'read' })).rejects.toMatchObject({
    status: 403,
  });
});
it.each(['04ee1122', '04aa'])('staleRevisionCannotOverwrite %s', async (uid) => {
  const { send } = setup();
  const {
    admin: { revision },
  } = await send({ op: 'read', uid });
  const results = await Promise.allSettled(
    ['plex:1', 'plex:2'].map((contentId) => send({ op: 'map', uid, revision, contentId })),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected').reason.status).toBe(409);
  await expect(send({ op: 'remove', uid, revision })).rejects.toMatchObject({ status: 409 });
});
it('retains missing people and rejects partial identifiers', async () => {
  const { send } = setup({ 'triggers/bindings/nfc/cards': { '04dd': { school_learner: 'former', plex: 2 } } });
  const missingProfile = await send({ op: 'read', uid: '04dd' });
  expect(missingProfile.admin).toMatchObject({ state: 'person', title: 'Missing profile', subtitle: null, thumb: null, canMap: true });
  for (const uid of ['04', '04a', '04:', '04xx'])
    await expect(send({ op: 'read', uid })).rejects.toMatchObject({ status: 400 });
});

it('rejects invalid targets, mixed values, absent people and protected edits', async () => {
  const { send } = setup();
  const uid = '04aa';
  const {
    admin: { revision },
  } = await send({ op: 'read', uid });
  for (const value of [
    { personId: 'former' },
    { trigger: { action: 'clear', target: 'unknown' } },
    { trigger: { action: 'script', endpoint: 'unconfigured' } },
    { contentId: 'plex:3', personId: 'x' },
    { trigger: { action: 'scene', scene: 'eve', target: 'other' } },
  ]) {
    await expect(send({ op: 'map', uid, revision, ...value })).rejects.toMatchObject({ status: 400 });
  }
  const protectedTag = (await send({ op: 'read', uid: '04bb' })).admin;
  await expect(send({ op: 'remove', uid: '04bb', revision: protectedTag.revision })).rejects.toMatchObject({
    status: 403,
  });
});

it('joins roster and reader actions and excludes usage from revisions', async () => {
  const { send, manager } = setup();
  manager.userService = { getHouseholdRoster: () => [{ id: 'a', name: 'Alex', birthyear: 2010 }] };
  manager.triggerConfig = { nfc: { locations: { desk: { learner_action: 'agenda', auth_token: 'hidden' } } } };
  const { admin } = await send({ op: 'read', uid: '04:aa' });
  expect(admin.people).toEqual([{ id: 'a', name: 'Alex', thumb: '/api/v1/static/img/users/a' }]);
  expect(admin.readerActions).toEqual([{ reader: 'desk', action: 'agenda' }]);
  manager.nfcUsage = { usageFor: () => ({ lastUsedAtMs: 123 }) };
  const mapped = await send({ op: 'map', uid: admin.uid, revision: admin.revision, personId: 'a' });
  expect(mapped.admin).toMatchObject({
    lastUsedAtMs: 123,
    state: 'person',
    mapping: { personId: 'a', title: 'Alex' },
  });
  expect((await send({ op: 'remove', uid: admin.uid, revision: mapped.admin.revision })).admin.mapping).toBeNull();
});

it('requires full new UIDs for lookup and mutation, accepting exact discovered and known legacy IDs', async () => {
  const { send, tags } = setup({ 'triggers/bindings/nfc/books': { '1001': { plex: 12 } } });
  for (const uid of ['1002', 'abcdef', 'ab'.repeat(5), 'ab'.repeat(6), 'ab'.repeat(8), 'ab'.repeat(9)]) {
    await expect(send({ op: 'read', uid })).rejects.toMatchObject({ status: 400 });
    await expect(send({ op: 'map', uid, revision: tags.revisionFor(uid), contentId: 'plex:1' })).rejects.toMatchObject({ status: 400 });
  }
  await tags.recordObserved('1002', '2026-12-20');
  for (const uid of ['1001', '1002', 'ab'.repeat(4), 'ab'.repeat(7), 'ab'.repeat(10)]) {
    const { admin } = await send({ op: 'read', uid });
    expect((await send({ op: 'map', uid, revision: admin.revision, contentId: 'plex:1' })).admin.kind).toBe('content');
  }
});

it('enriches the first list, shares in-flight metadata and caches failures across polls', async () => {
  const { send, manager } = setup({ 'triggers/bindings/nfc/books': { '04aa': { plex: 1 }, '04ab': { plex: 1 }, '04ac': { plex: 2 } } });
  const calls = [];
  manager.describeContent = async id => {
    calls.push(id);
    if (id === 'plex:2') throw Error('offline');
    return { title: 'Album', thumb: '/cover', credit: 'Artist' };
  };
  const [{tags}] = await Promise.all([send({op:'read'}),send({op:'read'})]);
  expect(tags.find(row => row.uid === '04aa')).toMatchObject({ title: 'Album', thumb: '/cover', subtitle: 'Artist · plex:1' });
  expect(tags.find(row => row.uid === '04ac').title).toBe('plex:2');
  expect((await send({op:'read',uid:'04aa'})).admin.mapping.credit).toBe('Artist');
  await send({op:'read'});
  expect(calls.sort()).toEqual(['plex:1','plex:2']);
});

it('encodes roster photos and bounds cold catalog requests across concurrent lists', async () => {
  const books = Object.fromEntries(Array.from({length:80}, (_,i) => [String(i+1000), {plex:i+1}]));
  const {send,manager} = setup({
    'triggers/bindings/nfc/books': books,
    'triggers/bindings/nfc/cards': { '04dd': { school_learner: 'a b' } },
  });
  manager.userService = {getHouseholdRoster: () => [{id:'a b',name:'Alex'}]};
  const {admin} = await send({op:'read',uid:'04dd'});
  expect(admin.mapping.thumb).toBe('/api/v1/static/img/users/a%20b');
  let active = 0, peak = 0, calls = 0;
  manager.describeContent = async id => {
    ++calls;
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    --active;
    return {title:id};
  };
  await Promise.all([send({op:'read'}),send({op:'read'})]);
  expect(peak).toBeLessThanOrEqual(4);
  expect(calls).toBe(64);
  await send({op:'read'});
  await send({op:'read'});
  expect(calls).toBe(80);
});

it('validates current household room choices and retains unavailable assignments', async () => {
  const { send, manager } = setup();
  manager.targetAllowed = id => id === 'tv';
  const room = { id: 'tv', label: 'TV', levels: [{ id: 'silent', automatic: false, themes: [{ id: 'christmas', label: 'Christmas' }] }] };
  manager.ambienceOptions = async () => [room, { ...room, id: 'other' }];
  const read = { op: 'read', uid: '04aa' };
  const { admin } = await send(read);
  expect(admin.ambienceRooms).toEqual([room]);
  expect((await manager.handle({ ...context, canMap: false }, read)).admin.ambienceRooms).toBeUndefined();
  const trigger = { action: 'ambience', target: 'tv', level: 'silent', theme: 'christmas' };
  const map = { op: 'map', uid: read.uid, revision: admin.revision, trigger };
  for (const extra of [{level:'art'}, {theme:undefined}, {theme:'gone'}, {target:'other'}, {contentId:'plex:2'}, {tier:'active'}])
    await expect(send({ ...map, trigger: { ...trigger, ...extra } })).rejects.toMatchObject({status:400});
  await send(map);
  for (const canRemove of [true, false]) {
    const { admin } = await manager.handle({ ...context, canMap: false, canRemove }, read);
    expect(admin.ambienceRooms).toBeUndefined();
    expect(admin.mapping.ambienceSummary).toBe('Ambience · TV · Silent · Christmas');
  }
  manager.ambienceOptions = async () => { throw new Error('offline'); };
  const saved = (await send(read)).admin;
  expect(saved.mapping.trigger).toEqual(trigger);
  await send({ op: 'remove', uid: read.uid, revision: saved.revision });
});

it('saves Automatic without adding a theme on read', async () => {
  const { send, manager } = setup();
  manager.targetAllowed = id => id === 'tv';
  manager.ambienceOptions = async () => [{ id: 'tv', label: 'TV', levels: [{ id: 'silent', themes: [] }] }];
  const read = { op: 'read', uid: '04aa' };
  const { admin: { revision } } = await send(read);
  const trigger = { action: 'ambience', target: 'tv', level: 'silent' };
  await send({ op: 'map', uid: read.uid, revision, trigger });
  const saved = (await send(read)).admin.mapping.trigger;
  expect(saved).toStrictEqual(trigger);
  expect(saved).not.toHaveProperty('theme');
});

it('binds NFC mutations to sorted UTF-8 JSON while preserving array order', () => {
  const command = { op: 'map', uid: '04aa', revision: 'rev', trigger: { z: [2, 1], a: 'é' } };
  expect(mutationSubject('req', command)).toBe(
    'v2:map:04aa:req:rev:246c5898c1cf366fac2ef3b71c2e3bf778130f8fd0014c6536b333a4d2149ef4',
  );
});
