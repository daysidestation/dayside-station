// @vitest-environment node
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { ShutdownService } from './ShutdownService.mjs';
import { findPushTextDefects } from '#domains/notification/push/pushText.mjs';

const config = {
  duration_seconds: 1800,
  targets: { school_screen_ids: ['portal'], piano_device_ids: ['yellow-room-tablet'] },
  home_assistant: { script: 'script.kiosk_shutdown_cue' },
};

function fakes() {
  let result = { state: null, invalid: false };
  const saved = [];
  const repo = {
    async read() { return result; },
    async save(state) { saved.push(state); result = { state, invalid: false }; },
  };
  const events = [];
  const portalCalls = [];
  const haCalls = [];
  return {
    repo, saved, events, portalCalls, haCalls,
    notifier: { publishState(payload) { events.push({ topic: 'shutdown.state', payload }); } },
    portal: { async setLockdown(value) { portalCalls.push(value); return {ok:true}; } },
    cue: { async announce(value) { haCalls.push(value); } },
    invalid() { result = { state: null, invalid: true }; },
  };
}

const policy = () => ({
  durationSeconds: config.duration_seconds,
  reconcileSeconds: config.reconcile_seconds,
  targets: ['school:portal', 'piano:yellow-room-tablet'],
});

test('activation persists the configured targets, publishes first, and resets the duration on repeat scan', async () => {
  const f = fakes();
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, cue: f.cue, portal: f.portal });
  const first = await service.activate({ readerId: 'study-omr', tagUid: '04f00000000007', now: 1_000 });
  const repeat = await service.activate({ readerId: 'study-omr', tagUid: '04f00000000007', now: 2_000 });
  assert.equal(first.lockedUntil, '1970-01-01T00:30:01.000Z');
  assert.equal(repeat.lockedUntil, '1970-01-01T00:30:02.000Z');
  assert.deepEqual(repeat.targets, ['school:portal', 'piano:yellow-room-tablet']);
  assert.equal(f.events[0].topic, 'shutdown.state');
  assert.equal(f.events[0].payload.locked, true);
  assert.deepEqual(f.portalCalls.at(-1), { locked: true, lockedUntil: repeat.lockedUntil });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.haCalls.length, 2, 'the audible cue repeats with a repeat scan');
});

test('malformed runtime YAML fails closed and sends an indefinite Portal lock', async () => {
  const f = fakes();
  f.invalid();
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: f.portal });
  await service.reconcile();
  assert.equal((await service.status('school:portal')).locked, true);
  assert.equal(f.events[0].payload.locked, true);
  assert.deepEqual(f.events[0].payload.targets, ['school:portal', 'piano:yellow-room-tablet']);
  assert.deepEqual(f.portalCalls[0], { locked: true, lockedUntil: null });
});

test('failed Portal synchronization is retried without changing the persisted lock', async () => {
  const f = fakes();
  let attempts = 0;
  const portal = { async setLockdown() { attempts += 1; if (attempts === 1) throw new Error('offline'); } };
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal, logger: { warn() {} } });
  await service.activate({ readerId: 'study-omr', tagUid: '04f00000000007', now: Date.now() });
  await service.reconcile();
  assert.equal(attempts, 2);
  assert.equal((await service.status('piano:yellow-room-tablet')).locked, true);
});

test('the lockdown cue carries a composed push in household local time', async () => {
  const f = fakes();
  const service = new ShutdownService({
    repo: f.repo, notifier: f.notifier, getPolicy: policy, cue: f.cue, portal: f.portal, timezone: 'America/Los_Angeles',
  });
  await service.activate({ readerId: 'study-omr', tagUid: '04f00000000007', now: Date.parse('2026-08-28T00:43:29.185Z') });
  await new Promise((resolve) => setImmediate(resolve));
  const { notification } = f.haCalls[0];
  assert.ok(notification.title.startsWith('🔒 Kiosks locked — 30 min, until'));
  assert.equal(notification.title, '🔒 Kiosks locked — 30 min, until 6:13 PM');
  assert.equal(notification.data.tag, 'kiosk-shutdown');
  assert.equal(notification.data.alert_once, true);
  assert.deepEqual(findPushTextDefects(notification.title), []);
  assert.deepEqual(findPushTextDefects(notification.message), []);
  assert.equal(f.haCalls[0].lockedUntil, '2026-08-28T01:13:29.185Z', 'the raw ISO stays for the script, not the text');
});

test('a bad timezone never withholds the cue: announce still runs', async () => {
  const f = fakes();
  const service = new ShutdownService({
    repo: f.repo, notifier: f.notifier, getPolicy: policy, cue: f.cue, portal: f.portal,
    timezone: 'America/LosAngeles', logger: { warn() {} },
  });
  const state = await service.activate({ readerId: 'study-omr', tagUid: '04f00000000007', now: Date.parse('2026-08-28T00:43:29.185Z') });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.haCalls.length, 1, 'the siren cue fires');
  assert.equal(f.haCalls[0].lockedUntil, state.lockedUntil);
  // formatClockTime degrades to null, so the push still composes, without the clock time.
  assert.equal(f.haCalls[0].notification.title, '🔒 Kiosks locked — 30 min');
});
test('a resolved skipped Portal command cannot advance the reconciliation signature',async()=>{
 const f=fakes();let calls=0;const portal={setLockdown:async()=>{calls++;return {ok:false,skipped:true};}};
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal,logger:{warn(){}}});
 await service.activate({readerId:'reader',tagUid:'ABCD',now:1000});await service.reconcile(1001);
 assert.equal(calls,2);
});

test('legacy status exposes unavailable Portal enforcement without extending its finite lock window',async()=>{
 const f=fakes(),observations=[];const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal:{setLockdown:async()=>({ok:false,skipped:true})},incidentReporter:{observe:async value=>observations.push(value)},logger:{warn(){}}});
 const state=await service.activate({now:1000});await service.reconcile(6000);
 const status=await service.status('school:portal',6000);
 assert.equal(status.lockedUntil,state.lockedUntil);assert.equal(status.locked,true);
 assert.equal(status.enforcement.consumers[0].acknowledged,false);assert.equal(status.enforcement.consumers[0].error,'CAPABILITY_UNAVAILABLE');
 assert.ok(observations.some(value=>value.health[0].desiredBlocked===true));
 assert.equal((await service.status('school:portal',1801001)).locked,false);
});
test('legacy refreshes current native evidence and exposes matching ACK without physical verification',async()=>{
 const f=fakes();let now=1000;const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,clock:{now:()=>now},portal:{setLockdown:async({locked})=>({ok:true,blocked:locked})}});
 await service.activate({now});now=6000;await service.reconcile(now);
 assert.equal((await service.status('school:portal',6000)).enforcement.consumers[0].lastContactAt,6000);
 assert.equal((await service.status('school:portal',6000)).enforcement.consumers[0].acknowledged,true);
});
test('legacy incident persistence failure does not prevent the Portal command',async()=>{
 const f=fakes();let stops=0;
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal:{setLockdown:async({locked})=>{stops++;return {ok:true,blocked:locked};}},incidentReporter:{observe:async()=>{throw Error('disk failure');}},logger:{warn(){}}});
 await service.activate({now:1000});assert.equal(stops,1);
 assert.equal((await service.status('school:portal',1000)).enforcement.incidentReportingError,'INCIDENT_REPORTING_UNAVAILABLE');
});

test('a delayed legacy ACK records completion time after the failure alert and is freshly presented',async()=>{
 const {EnforcementIncidentReporter}=await import('../../../../__app_modules/household/supervision/server/application/EnforcementIncidentReporter.mjs');
 const {emptySupervisionState}=await import('../../../../__app_modules/household/supervision/shared/contracts.mjs');
 const {presentEnforcement}=await import('../../../../__app_modules/household/supervision/browser/enforcementPresentation.js');
 let now=1000,finish,calls=0,state=emptySupervisionState();const alerts=[];
 const reporter=new EnforcementIncidentReporter({repository:{read:async()=>structuredClone(state),transaction:async fn=>fn(state)},monotonicNow:()=>now,notifyIncident:async event=>{alerts.push(event);return {accepted:true,delivered:null};}});
 const f=fakes(),service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,clock:{now:()=>now},incidentReporter:reporter,portal:{setLockdown:()=>{if(!calls++)return Promise.resolve({ok:false,skipped:true,code:'CAPABILITY_UNAVAILABLE'});return new Promise(resolve=>{finish=resolve;});}}});
 const activation=service.activate({now});await new Promise(resolve=>setImmediate(resolve));
 now=6000;const retry=service.reconcile(now);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(alerts[0].type,'enforcement-unverified');now=7000;finish({ok:true,blocked:true});await Promise.all([activation,retry]);
 assert.deepEqual(alerts.map(event=>event.at),[new Date(6000).toISOString(),new Date(7000).toISOString()]);
 const row=(await service.status('school:portal',now)).enforcement.consumers[0];assert.equal(row.lastContactAt,7000);assert.equal(presentEnforcement(row,now).state,'acknowledged');
});

test('a Portal failure that keeps repeating warns once, and again when it changes',async()=>{
 const f=fakes(),warns=[];let code='CAPABILITY_UNAVAILABLE';
 const portal={setLockdown:async()=>{if(code==='ok')return {ok:true,blocked:false};return {ok:false,skipped:true,code};}};
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal,logger:{warn:(event,data)=>warns.push([event,data.error])}});
 for(let i=0;i<4;i++)await service.reconcile(1000+i);
 assert.deepEqual(warns,[['shutdown.portal_sync_failed','CAPABILITY_UNAVAILABLE']]);
 code='NATIVE_ACK_MISMATCH';await service.reconcile(2000);await service.reconcile(2001);
 assert.equal(warns.length,2);assert.equal(warns[1][1],'NATIVE_ACK_MISMATCH');
 code='ok';await service.reconcile(3000);code='CAPABILITY_UNAVAILABLE';await service.reconcile(3001);
 assert.equal(warns.length,3,'a failure after a recovery is a new failure');
});

test('logs acknowledged once per state change',async()=>{
 const f=fakes(),infos=[];
 const portal={setLockdown:async({locked})=>({ok:true,blocked:locked})};
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal,logger:{info:(e,d)=>infos.push([e,d])}});
 await service.activate({now:1000});await service.reconcile(1001);await service.reconcile(1002);
 assert.equal(infos.length,1);assert.equal(infos[0][0],'shutdown.portal_sync_acknowledged');
 assert.equal(infos[0][1].blocked,true);assert.equal(typeof infos[0][1].lockedUntil,'string');assert.equal(infos[0][1].source,'nfc');
 await service.reconcile(1000+1800*1000+1);await service.reconcile(1000+1800*1000+2);
 assert.equal(infos.length,2);assert.equal(infos[1][1].blocked,false);assert.equal(infos[1][1].lockedUntil,null);assert.equal(infos[1][1].source,null);
});

test('logs acknowledged again after a failure',async()=>{
 const f=fakes(),infos=[],warns=[];let ok=false;
 const portal={setLockdown:async({locked})=>ok?{ok:true,blocked:locked}:{ok:false,skipped:true,code:'CAPABILITY_UNAVAILABLE'}};
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal,logger:{info:(e)=>infos.push(e),warn:(e)=>warns.push(e)}});
 await service.reconcile(1000);await service.reconcile(1001);ok=true;await service.reconcile(1002);await service.reconcile(1003);
 assert.equal(warns.length,1);assert.equal(infos.length,1);
});

test('portal_sync_failed carries the device detail, from a thrown error or a result',async()=>{
 const f=fakes(),warns=[];let mode='throw';
 const portal={setLockdown:async()=>{if(mode==='throw')throw Object.assign(Error('x'),{code:'NATIVE_LOCKDOWN_REJECTED',detail:'input_unavailable - accessibility_unbound'});if(mode==='result')return {ok:false,code:'NATIVE_ACK_MISMATCH',detail:'input_unavailable - other'};throw Object.assign(Error('plain'),{code:'TIMEOUT'});}};
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal,logger:{warn:(e,d)=>warns.push([e,d])}});
 await service.reconcile(1000);
 assert.equal(warns[0][1].detail,'input_unavailable - accessibility_unbound');
 mode='result';await service.reconcile(2000);assert.equal(warns[1][1].detail,'input_unavailable - other');
 mode='none';await service.reconcile(3000);assert.equal('detail' in warns[2][1],false);
});

test('a failed incident report logs the error code and message',async()=>{
 const f=fakes(),warnings=[];
 const failure=Object.assign(Error('The shutdown incident ledger is written only by writer_env=docker'),{code:'SUPERVISION_WRITER_HOST_REFUSED'});
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal:{setLockdown:async({locked})=>({ok:true,blocked:locked})},incidentReporter:{observe:async()=>{throw failure;}},logger:{warn:(event,data)=>warnings.push([event,data])}});
 await service.activate({now:1000});
 assert.deepEqual(warnings.find(([event])=>event==='shutdown.incident.reporting_failed'),['shutdown.incident.reporting_failed',{error:'INCIDENT_REPORTING_UNAVAILABLE',code:'SUPERVISION_WRITER_HOST_REFUSED',message:failure.message}]);
});

test('a backend that is not the incident writer reports not-writer instead of failing every Portal job',async()=>{
 const f=fakes(),warnings=[];
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal:{setLockdown:async({locked})=>({ok:true,blocked:locked})},incidentReporter:null,incidentReporting:'not-writer',logger:{warn:(event,data)=>warnings.push([event,data])}});
 await service.activate({now:1000});
 const {enforcement}=await service.status('school:portal',1000);
 assert.equal(enforcement.incidentReporting,'not-writer');
 assert.equal(enforcement.incidentReportingError,null);
 assert.equal((await service.diagnostics(1000)).enforcement.incidentReporting,'not-writer');
 assert.deepEqual(warnings.filter(([event])=>event==='shutdown.incident.reporting_failed'),[]);
});

test('incident reporting reads active with a reporter and unavailable without one',async()=>{
 const f=fakes();
 const withReporter=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,incidentReporter:{observe:async()=>{}},logger:{warn(){}}});
 assert.equal((await withReporter.status(null,1000)).enforcement.incidentReporting,'active');
 const without=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,logger:{warn(){}}});
 assert.equal((await without.status(null,1000)).enforcement.incidentReporting,'unavailable');
});

// ---- Friction cooldowns ----------------------------------------------------
function cooldownFake() {
  const byDevice = {};
  return {
    byDevice,
    set(deviceId, { lockedAt, lockedUntil, kind = 'mash', hold = false }) {
      byDevice[deviceId] = { lockedAt: new Date(lockedAt).toISOString(), lockedUntil: new Date(lockedUntil).toISOString(), kind, hold, source: 'friction' };
    },
    clear(deviceId) { delete byDevice[deviceId]; },
    async active(deviceId, now) {
      const c = byDevice[deviceId];
      return c && Date.parse(c.lockedUntil) > now ? { ...c } : null;
    },
  };
}
const ackPortal = (calls) => ({ async setLockdown(value) { calls.push(value); return { ok: true, blocked: value.locked }; } });

test('status merges an active cooldown', async () => {
  const f = fakes(), cooldowns = cooldownFake();
  cooldowns.set('portal', { lockedAt: 1000, lockedUntil: 601000, kind: 'mash' });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: f.portal, cooldowns, logger: { warn() {} } });
  const portal = await service.status('school:portal', 2000);
  assert.equal(portal.locked, true);
  assert.equal(portal.source, 'friction');
  assert.equal(portal.lockedUntil, new Date(601000).toISOString());
  assert.equal(portal.hold, false);
  assert.equal(portal.kind, 'mash');
  const other = await service.status('piano:x', 2000);
  assert.equal(other.locked, false);
  assert.equal(other.source, null);
  assert.equal(other.hold, false);
  assert.equal(other.kind, null);
});

test('status carries the household timezone so a kiosk can show the unlock time', async () => {
  const f = fakes(), cooldowns = cooldownFake();
  cooldowns.set('portal', { lockedAt: 1000, lockedUntil: 601000, kind: 'mash' });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, cooldowns, timezone: 'America/Los_Angeles', logger: { warn() {} } });
  assert.equal((await service.status('school:portal', 2000)).timezone, 'America/Los_Angeles');
  const bare = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, cooldowns });
  assert.equal((await bare.status('school:portal', 2000)).timezone, null);
});

test('status with no lock at all reports a null source', async () => {
  const f = fakes();
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, cooldowns: cooldownFake() });
  const s = await service.status('school:portal', 2000);
  assert.equal(s.locked, false); assert.equal(s.source, null); assert.equal(s.hold, false); assert.equal(s.kind, null);
});

test('native push carries the cooldown', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  cooldowns.set('portal', { lockedAt: 1000, lockedUntil: 601000 });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns });
  await service.reconcile(2000);
  assert.deepEqual(calls.at(-1), { locked: true, lockedUntil: new Date(601000).toISOString() });
  const consumer = (await service.status('school:portal', 2000)).enforcement.consumers[0];
  assert.equal(consumer.commandRevision, 1000);
  assert.equal(consumer.desiredBlocked, true);
  assert.equal(consumer.acknowledged, true);
});

test('overlapping nfc and friction locks', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns });
  const nfc = await service.activate({ readerId: 'r', tagUid: 'ABCD', now: 1000 }); // until 1801000
  const later = 1000 + 3600 * 1000;
  cooldowns.set('portal', { lockedAt: 2000, lockedUntil: later });
  let s = await service.status('school:portal', 3000);
  assert.equal(s.locked, true);
  assert.equal(s.source, 'nfc', 'NFC names the lock while it is active');
  assert.equal(s.lockedUntil, new Date(later).toISOString(), 'the later of the two');
  await service.reconcile(3000);
  assert.deepEqual(calls.at(-1), { locked: true, lockedUntil: new Date(later).toISOString() });
  // A cooldown that ends sooner than NFC does not shorten the lock.
  cooldowns.set('portal', { lockedAt: 2000, lockedUntil: 5000 });
  s = await service.status('school:portal', 3000);
  assert.equal(s.lockedUntil, nfc.lockedUntil);
  // Releasing the cooldown leaves the NFC lock in place.
  cooldowns.clear('portal');
  s = await service.status('school:portal', 4000);
  assert.equal(s.locked, true); assert.equal(s.source, 'nfc'); assert.equal(s.lockedUntil, nfc.lockedUntil);
  await service.reconcile(4000);
  assert.deepEqual(calls.at(-1), { locked: true, lockedUntil: nfc.lockedUntil });
  const releasedEvents = f.events.filter((e) => e.payload.type === 'released');
  assert.equal(releasedEvents.length, 0, 'the target is still NFC locked, so nothing is released');
});

test('a cooldown push during NFC never shortens an activation push', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  const later = 1000 + 3600 * 1000;
  cooldowns.set('portal', { lockedAt: 500, lockedUntil: later });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns });
  await service.activate({ readerId: 'r', tagUid: 'ABCD', now: 1000 });
  assert.deepEqual(calls.at(-1), { locked: true, lockedUntil: new Date(later).toISOString() });
});

test('expired cooldown releases the native lock', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  cooldowns.set('portal', { lockedAt: 1000, lockedUntil: 601000 });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns });
  await service.reconcile(2000);
  const before = f.events.length;
  await service.reconcile(601001);
  assert.deepEqual(calls.at(-1), { locked: false, lockedUntil: null });
  const after = f.events.slice(before).map((e) => e.payload);
  assert.deepEqual(after, [{ type: 'released', locked: false, lockedUntil: null, targets: ['school:portal'] }]);
  await service.reconcile(601002);
  assert.equal(f.events.length, before + 1, 'released once, not every tick');
});

test('cooldown start broadcasts shutdown.state for the Portal target', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  let now = 1000;
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns, clock: { now: () => now } });
  await service.reconcile();
  const nfcBoot = f.events.map((e) => e.payload);
  assert.deepEqual(nfcBoot, [{ type: 'released', locked: false, lockedUntil: null, targets: [] }], 'no cooldown: NFC behaviour unchanged');
  now = 2000;
  cooldowns.set('portal', { lockedAt: 2000, lockedUntil: 602000 });
  await service.refresh();
  const started = f.events.slice(1);
  assert.equal(started.length, 1);
  assert.equal(started[0].topic, 'shutdown.state');
  assert.deepEqual(started[0].payload, { type: 'updated', locked: true, lockedUntil: new Date(602000).toISOString(), targets: ['school:portal'] });
  await service.refresh();
  assert.equal(f.events.length, 2, 'a steady cooldown is not re-broadcast');
  cooldowns.set('portal', { lockedAt: 2000, lockedUntil: 900000 });
  await service.refresh();
  assert.equal(f.events.at(-1).payload.type, 'updated', 'a changed cooldown re-broadcasts');
  assert.equal(f.events.at(-1).payload.lockedUntil, new Date(900000).toISOString());
});

test('a cooldown that ends under an NFC lock broadcasts updated with the NFC window', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns });
  cooldowns.set('portal', { lockedAt: 500, lockedUntil: 1500 });
  await service.reconcile(1000);
  const nfc = await service.activate({ readerId: 'r', tagUid: 'ABCD', now: 1100 });
  await service.reconcile(1600);
  const last = f.events.at(-1).payload;
  assert.deepEqual(last, { type: 'updated', locked: true, lockedUntil: nfc.lockedUntil, targets: ['school:portal'] });
});

test('a throwing cooldown read is no cooldown and warns', async () => {
  const f = fakes(), calls = [], warns = [];
  const cooldowns = { active: async () => { throw new Error('disk'); } };
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns, logger: { warn: (e, d) => warns.push([e, d]), info() {} } });
  await service.reconcile(1000);
  const s = await service.status('school:portal', 1000);
  assert.equal(s.locked, false); assert.equal(s.source, null);
  assert.deepEqual(calls.at(-1), { locked: false, lockedUntil: null });
  assert.ok(warns.some(([e, d]) => e === 'shutdown.cooldowns.read_failed' && d.error === 'disk'));
});

test('invalid lockdown file still locks indefinitely under a cooldown', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  f.invalid();
  cooldowns.set('portal', { lockedAt: 500, lockedUntil: 601000 });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns });
  await service.reconcile(1000);
  assert.deepEqual(calls.at(-1), { locked: true, lockedUntil: null });
  const s = await service.status('school:portal', 1000);
  assert.equal(s.locked, true);
  assert.equal(s.lockedUntil, null);
  assert.equal(s.source, 'nfc');
  assert.equal(f.events[0].payload.locked, true);
});

test('acknowledged log names the friction source', async () => {
  const f = fakes(), cooldowns = cooldownFake(), infos = [];
  cooldowns.set('portal', { lockedAt: 1000, lockedUntil: 601000 });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal([]), cooldowns, logger: { info: (e, d) => infos.push([e, d]) } });
  await service.reconcile(2000);
  assert.deepEqual(infos[0], ['shutdown.portal_sync_acknowledged', { blocked: true, lockedUntil: new Date(601000).toISOString(), source: 'friction' }]);
  await service.reconcile(601001);
  assert.deepEqual(infos[1], ['shutdown.portal_sync_acknowledged', { blocked: false, lockedUntil: null, source: null }]);
});

test('without a cooldowns port the status shape still carries source, hold and kind', async () => {
  const f = fakes();
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: f.portal, logger: { warn() {} } });
  await service.activate({ readerId: 'r', tagUid: 'ABCD', now: 1000 });
  const s = await service.status('school:portal', 2000);
  assert.equal(s.locked, true); assert.equal(s.source, 'nfc'); assert.equal(s.hold, false); assert.equal(s.kind, null);
});

test('an overlapping refresh cannot be overtaken by a slower reconcile carrying stale cooldown state', async () => {
  const f = fakes(), calls = [], byDevice = {};
  let release; const gate = new Promise((resolve) => { release = resolve; });
  let reads = 0;
  const cooldowns = {
    async active(deviceId, now) {
      reads += 1;
      // The first (scheduled) reconcile read the store before the trip and answers late.
      if (reads === 1) { await gate; return null; }
      const c = byDevice[deviceId];
      return c && Date.parse(c.lockedUntil) > now ? { ...c } : null;
    },
  };
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), cooldowns, clock: { now: () => 2000 } });
  const scheduled = service.reconcile();
  await new Promise((resolve) => setTimeout(resolve, 0));
  byDevice.portal = { lockedAt: new Date(2000).toISOString(), lockedUntil: new Date(602000).toISOString(), kind: 'mash', hold: false, source: 'friction' };
  const refreshed = service.refresh();
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();
  await Promise.all([scheduled, refreshed]);
  assert.deepEqual(calls.at(-1), { locked: true, lockedUntil: new Date(602000).toISOString() });
  assert.deepEqual(f.events.at(-1).payload, { type: 'updated', locked: true, lockedUntil: new Date(602000).toISOString(), targets: ['school:portal'] });
});

test('a Portal unreachable for the whole lockout is unlocked on its first success after expiry', async () => {
  const f = fakes(), cooldowns = cooldownFake(), calls = [];
  let reachable = false;
  const portal = { async setLockdown(value) { calls.push(value); if (!reachable) throw Object.assign(new Error('down'), { code: 'CONSUMER_UNREACHABLE' }); return { ok: true, blocked: value.locked }; } };
  cooldowns.set('portal', { lockedAt: 1000, lockedUntil: 601000 });
  const service = new ShutdownService({ repo: f.repo, notifier: f.notifier, getPolicy: policy, portal, cooldowns, logger: { warn() {}, info() {} } });
  await service.reconcile(2000);
  await service.reconcile(300000);
  await service.reconcile(600999);
  assert.ok(calls.every((c) => c.locked === true), 'every attempt during the lockout asked for the lock');
  await service.reconcile(601001);
  reachable = true;
  await service.reconcile(606001);
  assert.deepEqual(calls.at(-1), { locked: false, lockedUntil: null });
  const s = await service.status('school:portal', 606002);
  assert.equal(s.locked, false);
});

test('a reconcile that read the file before an NFC activation cannot release the lock after it', async () => {
  const f = fakes(), calls = [];
  let release; const gate = new Promise((resolve) => { release = resolve; });
  let reads = 0;
  const repo = { ...f.repo, async read() { reads += 1; const r = await f.repo.read(); if (reads === 1) await gate; return r; } };
  const service = new ShutdownService({ repo, notifier: f.notifier, getPolicy: policy, portal: ackPortal(calls), clock: { now: () => 1000 } });
  const scheduled = service.reconcile(1000);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const activated = service.activate({ readerId: 'r', tagUid: 'ABCD', now: 1000 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();
  await Promise.all([scheduled, activated]);
  assert.equal(calls.at(-1).locked, true);
  assert.equal(f.events.at(-1).payload.locked, true);
});

// ---- A hung Portal --------------------------------------------------------
function hungRig() {
  const f = fakes(), calls = [];
  let reads = 0;
  const repo = { ...f.repo, async read() { reads += 1; return f.repo.read(); } };
  const portal = { setLockdown(value) { calls.push(value); return new Promise(() => {}); } };
  let tick = null;
  const service = new ShutdownService({
    repo, notifier: f.notifier, getPolicy: policy, cue: f.cue, portal, clock: { now: () => 1000 },
    scheduleEvery: (ms, task) => { tick = task; return () => {}; }, logger: { warn() {}, info() {} },
  });
  return { f, calls, service, tick: () => tick(), reads: () => reads };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('scheduled ticks against a hung Portal coalesce: at most one running and one pending reconcile', async () => {
  const r = hungRig();
  const returned = [r.service.reconcile()];
  await settle();
  for (let i = 0; i < 20; i += 1) { returned.push(r.service.reconcile()); returned.push(r.service.refresh()); await settle(); }
  assert.ok(new Set(returned).size <= 2, `in-flight + pending reconciles: ${new Set(returned).size}`);
  assert.equal(r.reads(), 1, 'the pending run has not started while the first is hung');
});

test('activate saves, broadcasts and sounds the cue at once while reconciles hang on the Portal', async () => {
  const r = hungRig();
  r.service.start();
  await settle();
  for (let i = 0; i < 5; i += 1) { void r.tick(); await settle(); }
  void r.service.activate({ readerId: 'r', tagUid: 'ABCD', now: 1000 });
  await settle();
  assert.equal(r.f.saved.length, 1, 'saved');
  assert.deepEqual(r.f.events.at(-1).payload, { type: 'locked', locked: true, lockedUntil: new Date(1000 + 1800 * 1000).toISOString(), targets: ['school:portal', 'piano:yellow-room-tablet'] });
  assert.equal(r.f.haCalls.length, 1, 'cue sounded');
  assert.deepEqual(r.calls.at(-1), { locked: true, lockedUntil: new Date(1000 + 1800 * 1000).toISOString() }, 'the lock push was sent, not queued');
});

test('a household that never set shutdown up gets no warning, but a failed release always warns',async()=>{
 const levels=[],logger={info:e=>levels.push(['info',e]),warn:e=>levels.push(['warn',e])},failed=()=>levels.filter(([,e])=>e==='shutdown.portal_sync_failed').map(([level])=>level);
 const none=()=>({targets:[]}),f=fakes();
 await new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:none,logger}).reconcile(1000);
 assert.deepEqual(failed(),['info']);
 levels.length=0;let ok=true;const g=fakes();
 const service=new ShutdownService({repo:g.repo,notifier:g.notifier,getPolicy:none,logger,portal:{setLockdown:async({locked})=>ok?{ok:true,blocked:locked}:{ok:false,code:'CAPABILITY_UNAVAILABLE'}}});
 await service.reconcile(1000);ok=false;await service.reconcile(2000);
 assert.deepEqual(failed(),['warn']);
});

test('repeated identical failures warn once',async()=>{
 const f=fakes(),warns=[];
 const portal={setLockdown:async()=>{throw Object.assign(Error('Dayside Station Android input lock unavailable'),{code:'UNREACHABLE'});}};
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal,logger:{warn:(event,data)=>warns.push([event,data.error])}});
 for(let i=0;i<3;i++)await service.reconcile(1000+i*5000);
 assert.deepEqual(warns.filter(([event])=>event==='shutdown.portal_sync_failed'),[['shutdown.portal_sync_failed','UNREACHABLE']]);
});

test('the transport code is preserved',async()=>{
 const f=fakes();
 const portal={setLockdown:async()=>{throw Object.assign(Error('Dayside Station Android input lock unavailable'),{code:'UNREACHABLE'});}};
 const service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,portal,logger:{warn(){}}});
 await service.reconcile(1000);
 const [row]=(await service.status(null,1000)).enforcement.consumers;
 assert.equal(row.error,'UNREACHABLE');assert.equal(row.acknowledged,false);
});

test('an unacknowledged desired lock raises an incident',async()=>{
 const {EnforcementIncidentReporter}=await import('../../../../__app_modules/household/supervision/server/application/EnforcementIncidentReporter.mjs');
 const {emptySupervisionState}=await import('../../../../__app_modules/household/supervision/shared/contracts.mjs');
 let now=1000,state=emptySupervisionState();const alerts=[];
 const reporter=new EnforcementIncidentReporter({repository:{read:async()=>structuredClone(state),transaction:async fn=>fn(state)},monotonicNow:()=>now,notifyIncident:async event=>{alerts.push(event);return {accepted:true,delivered:null};}});
 const portal={setLockdown:async()=>{throw Object.assign(Error('Dayside Station Android input lock unavailable'),{code:'UNREACHABLE'});}};
 const f=fakes(),service=new ShutdownService({repo:f.repo,notifier:f.notifier,getPolicy:policy,clock:{now:()=>now},incidentReporter:reporter,portal,logger:{warn(){}}});
 await service.activate({now});
 // Two reconcile windows (5 s each) without an acknowledgement.
 for(const at of [6000,11000]){now=at;await service.reconcile(now);}
 assert.equal(alerts.length,1);
 assert.equal(alerts[0].type,'enforcement-unverified');assert.equal(alerts[0].deviceId,'portal');assert.equal(alerts[0].capability,'input-lock');assert.equal(alerts[0].error,'UNREACHABLE');
 // A released lock raises nothing new.
 const released=fakes(),quiet=[];
 const idle=new ShutdownService({repo:released.repo,notifier:released.notifier,getPolicy:policy,clock:{now:()=>now},incidentReporter:new EnforcementIncidentReporter({repository:{read:async()=>structuredClone(emptySupervisionState()),transaction:async fn=>fn(emptySupervisionState())},monotonicNow:()=>now,notifyIncident:async event=>{quiet.push(event);return {accepted:true};}}),portal,logger:{warn(){}}});
 for(const at of [20000,25000,30000]){now=at;await idle.reconcile(now);}
 assert.deepEqual(quiet,[]);
});

test('a broken policy cannot stop reconciliation of a saved lockdown or authorize a new activation', async () => {
  const f = fakes();
  const intervals = [];
  let broken = false;
  const service = new ShutdownService({
    repo: f.repo, notifier: f.notifier, portal: f.portal, clock: { now: () => 2_000 },
    getPolicy() { if (broken) throw new Error('bad policy'); return policy(); },
    scheduleEvery(ms) { intervals.push(ms); return () => {}; }, logger: {},
  });
  await service.activate({ readerId: 'reader', tagUid: 'sample', now: 1_000 });
  broken = true;
  service.start();
  await service.reconcile();
  assert.deepEqual(intervals, [5_000]);
  assert.equal((await service.status('school:portal')).locked, true);
  await assert.rejects(service.activate({ readerId: 'reader', tagUid: 'sample' }), /bad policy/);
  assert.equal(f.saved.length, 1);
  service.dispose();
});
