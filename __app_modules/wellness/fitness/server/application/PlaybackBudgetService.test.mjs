import { describe, it, expect } from 'vitest';
import { PlaybackBudgetService } from './PlaybackBudgetService.mjs';
const configuration={governance:{superusers:['parent'],playback_budgets:[{id:'unattended',match:'governed',when:'unattended',limit_minutes:15}]},governedLabels:['Movement']};
function harness(config=configuration) {
 const records=new Map(); let time=Date.UTC(2026,9,18,12); let fail=false;
 const store={load:async key=>structuredClone(records.get(JSON.stringify(key))??null),save:async ({value,...key})=>{if(fail)throw Error('write failed');records.set(JSON.stringify(key),structuredClone(value));}};
 const service=new PlaybackBudgetService({store,policyConfig:()=>config,contentCatalog:{getItem:async id=>({metadata:{labels:id==='video'?['Movement']:['Other']}})},clock:{now:()=>time},calendar:now=>({localDate:new Date(now).toISOString().slice(0,10),nextResetAt:Date.parse(new Date(now).toISOString().slice(0,10)+'T00:00:00Z')+86400000}),deviceDirectory:()=>({'test-tv':{fleet:true}}),logger:{info(){},warn(){}}});
 const req={householdId:'test',deviceId:'test-tv',streamId:'browser',participantIds:['child'],contentId:'video'};
 return {service,records,req,advance:ms=>{time+=ms;},fail:()=>{fail=true;}};
}
describe('durable playback budget service',()=>{
 it('a Sunday-only zero-minute policy blocks unattended play on Sunday and is absent on Monday',async()=>{
  const sundayOff={...configuration,governance:{...configuration.governance,playback_budgets:[...configuration.governance.playback_budgets,{id:'sunday-no-unattended',match:'governed',when:'unattended',limit_minutes:0,days:['sunday']}]}};
  const h=harness(sundayOff); // the harness clock starts on Sunday 2026-10-18
  const sunday=await h.service.observe({...h.req,sequence:1});
  expect(sunday.policies.map(p=>p.id)).toEqual(['unattended','sunday-no-unattended']);
  expect(sunday.policies[1]).toMatchObject({expired:true,remainingMs:0,grant:null});
  const parent=await h.service.observe({...h.req,sequence:2,participantIds:['child','parent']});
  expect(parent.supervised).toBe(true);
  h.advance(86400000);
  const monday=await h.service.observe({...h.req,streamId:'monday',sequence:1});
  expect(monday.policies.map(p=>p.id)).toEqual(['unattended']);
  expect(monday.policies[0].grant).toMatchObject({ms:5000});
 });
 it('issues a valid durable reservation and returns the same grant on duplicate requests',async()=>{
  const h=harness(); const first=await h.service.observe({...h.req,sequence:1});
  expect(first.policies[0]).toMatchObject({remainingMs:895000,grant:{ms:5000}});
  expect(await h.service.observe({...h.req,sequence:1})).toEqual(first);
  expect((await h.service.status(h.req)).policies[0].spentMs).toBe(5000);
 });
 it('keeps a spent balance across new sessions and never issues an extra grant',async()=>{
  const h=harness(); let previous=null;
  for(let i=1;i<=181;i++){
   const view=await h.service.observe({...h.req,sequence:i,previousGrantId:previous?.id,previousGrantDate:previous?.localDate,playedMs:previous?.ms??0});
   previous=view.policies[0].grant;
  }
  expect(previous).toBeNull();
  expect((await h.service.observe({...h.req,streamId:'reloaded',sequence:1})).policies[0]).toMatchObject({expired:true,remainingMs:0,grant:null});
 });
 it('resets on supervisor join without a Player and does not repeatedly reset on heartbeats',async()=>{
  const h=harness(); await h.service.observe({...h.req,sequence:1});
  const joined=await h.service.observe({...h.req,sequence:2,contentId:null,participantIds:['child','parent']});
  expect(joined.supervised).toBe(true);expect(joined.policies[0].spentMs).toBe(0);
  const next=await h.service.observe({...h.req,sequence:3,contentId:null,participantIds:['parent']});
  expect(next.generation).toBe(joined.generation);
  expect((await h.service.observe({...h.req,sequence:4})).policies[0].grant.ms).toBe(5000);
 });
 it('does not spend unmatched content and resets at the next local day',async()=>{
  const h=harness(); expect((await h.service.observe({...h.req,sequence:1,contentId:'other'})).policies[0].grant).toBeNull();
  await h.service.observe({...h.req,sequence:2});h.advance(86400000);
  expect((await h.service.status(h.req)).policies[0].spentMs).toBe(0);
 });
 it('refuses unknown devices, cross-stream settlements, and invalid sequence numbers',async()=>{
  const h=harness();await expect(h.service.observe({...h.req,deviceId:'unknown',sequence:1})).rejects.toThrow();
  await expect(h.service.observe({...h.req,sequence:0})).rejects.toThrow();
  const first=await h.service.observe({...h.req,sequence:1});
  await expect(h.service.observe({...h.req,streamId:'intruder',sequence:1,previousGrantId:first.policies[0].grant.id,playedMs:0})).rejects.toThrow();
 });
 it('cannot grant time when the durable write fails',async()=>{
  const h=harness();h.fail();await expect(h.service.observe({...h.req,sequence:1})).rejects.toThrow('write failed');
 });
 it('serializes concurrent reservations at the end of the allowance',async()=>{
  const h=harness();await h.service.observe({...h.req,sequence:1});
  const [key,value]=[...h.records.entries()][0];value.policies.unattended.spentMs=899000;h.records.set(key,value);
  const results=await Promise.all(['a','b'].map(streamId=>h.service.observe({...h.req,streamId,sequence:1})));
  expect(results.reduce((sum,r)=>sum+(r.policies[0].grant?.ms??0),0)).toBe(1000);
 });
});

it('obsolete browser streams cannot remove supervision and trigger a second join reset', async () => {
 const h=harness();await h.service.observe({...h.req,sequence:1});
 const adult={...h.req,streamId:'reloaded',participantIds:['parent'],requestGrant:false};
 const joined=await h.service.observe({...adult,sequence:1});
 const old=await h.service.observe({...h.req,sequence:2});
 expect(old.policies[0].grant).toBeNull();expect(old.supervised).toBe(true);
 const next=await h.service.observe({...adult,sequence:2});
 expect(next.generation).toBe(joined.generation);expect(next.policies[0].spentMs).toBe(0);
});

it('rejects incomplete exhausted buckets instead of treating them as a new day', async () => {
 const h=harness();await h.service.observe({...h.req,sequence:1});
 const [key,value]=[...h.records.entries()][0];delete value.policies.unattended.localDate;value.policies.unattended.spentMs=900000;h.records.set(key,value);
 await expect(h.service.observe({...h.req,sequence:2})).rejects.toThrow('Corrupt');
});

describe('one governed-child rule: not supervisor, not exempt, not guest',()=>{
 it('meters a member rider who has no household profile',async()=>{
  const h=harness();
  const view=await h.service.observe({...h.req,sequence:1,participantIds:['member-rider']});
  expect(view.policies[0].grant.ms).toBe(5000);
 });
 it('does not meter a roster of guests only',async()=>{
  const h=harness();
  const view=await h.service.observe({...h.req,sequence:1,participantIds:['visitor'],guestIds:['visitor']});
  expect(view.policies[0].grant).toBeNull();expect(view.policies[0].spentMs).toBe(0);expect(view.supervised).toBe(false);
 });
 it('a supervisor assigned as a guest neither supervises nor resets the day',async()=>{
  const h=harness();await h.service.observe({...h.req,sequence:1});
  const joined=await h.service.observe({...h.req,sequence:2,participantIds:['child','parent'],guestIds:['parent'],previousGrantId:undefined});
  expect(joined.supervised).toBe(false);
  expect(joined.generation).toBe(1);
  expect(joined.policies[0].spentMs).toBeGreaterThan(0);
  expect(joined.policies[0].grant.ms).toBe(5000);
 });
 it('rejects malformed guestIds',async()=>{
  const h=harness();
  for(const guestIds of ['visitor',[1],['x'.repeat(101)],Array.from({length:101},(_,i)=>`g${i}`)])
   await expect(h.service.observe({...h.req,sequence:1,guestIds})).rejects.toThrow(TypeError);
 });
});

describe('claimed reward episodes are never metered',()=>{
 function rewardHarness(rewardExemption){
  const records=new Map();const warnings=[];const infos=[];let exemptCalls=0;
  const store={load:async key=>structuredClone(records.get(JSON.stringify(key))??null),save:async ({value,...key})=>{records.set(JSON.stringify(key),structuredClone(value));}};
  const service=new PlaybackBudgetService({store,policyConfig:()=>configuration,
   contentCatalog:{getItem:async id=>({metadata:{labels:id.startsWith('plex:')||id==='video'?['Movement']:['Other']}})},
   clock:{now:()=>Date.UTC(2026,9,18,12)},
   calendar:now=>({localDate:new Date(now).toISOString().slice(0,10),nextResetAt:Date.parse(new Date(now).toISOString().slice(0,10)+'T00:00:00Z')+86400000}),
   deviceDirectory:()=>({'test-tv':{fleet:true}}),
   logger:{info:(event,data)=>infos.push({event,data}),warn:(event,data)=>warnings.push({event,data}),debug(){}},
   rewardExemption:async args=>{exemptCalls+=1;return rewardExemption(args);}});
  const req={householdId:'test',deviceId:'test-tv',streamId:'browser',participantIds:['child-a']};
  return {service,req,records,warnings,infos,calls:()=>exemptCalls};
 }
 it('an exempt episode gets no reservation and no spend, and says which content is exempt',async()=>{
  const seen=[];const h=rewardHarness(args=>{seen.push(args);return args.contentId==='plex:9';});
  const first=await h.service.observe({...h.req,sequence:1,contentId:'plex:9'});
  const second=await h.service.observe({...h.req,sequence:2,contentId:'plex:9',settlements:[{id:'none',localDate:'2026-10-18',playedMs:4000}]});
  const third=await h.service.observe({...h.req,sequence:3,contentId:'plex:9',settlements:[{id:'none',localDate:'2026-10-18',playedMs:4000}]});
  for(const view of [first,second,third]){
   expect(view.exemptContentId).toBe('plex:9');
   expect(view.policies.every(p=>p.grant===null)).toBe(true);
   expect(view.policies[0].spentMs).toBe(0);
  }
  expect(seen[0]).toEqual({householdId:'test',contentId:'plex:9',participantIds:['child-a'],nowMs:Date.UTC(2026,9,18,12)});
  expect((await h.service.status(h.req)).policies[0].spentMs).toBe(0);
  // A retried sequence returns the stored (exempt) receipt.
  expect((await h.service.observe({...h.req,sequence:3,contentId:'plex:9'})).exemptContentId).toBe('plex:9');
  expect(h.infos.filter(i=>i.event==='fitness.playback_budget.reward_exempt')).toEqual([{event:'fitness.playback_budget.reward_exempt',data:{deviceId:'test-tv',contentId:'plex:9'}}]);
 });
 it('other content is reserved as usual',async()=>{
  const h=rewardHarness(args=>args.contentId==='plex:9');
  const view=await h.service.observe({...h.req,sequence:1,contentId:'plex:10'});
  expect(view.exemptContentId).toBeNull();
  expect(view.policies[0].grant).toMatchObject({ms:5000});
  expect(view.policies[0].spentMs).toBe(5000);
 });
 it('a throwing exemption check meters the content and logs a warning',async()=>{
  const h=rewardHarness(()=>{throw new Error('Corrupt reward ledger');});
  const view=await h.service.observe({...h.req,sequence:1,contentId:'plex:9'});
  expect(view.exemptContentId).toBeNull();
  expect(view.policies[0].grant).toMatchObject({ms:5000});
  expect(h.warnings.map(w=>w.event)).toContain('fitness.playback_budget.reward_exemption_failed');
 });
 it('an unlabelled claimed episode is exempt too (reward media is governed regardless of labels)',async()=>{
  const h=rewardHarness(args=>args.contentId==='other');
  const view=await h.service.observe({...h.req,sequence:1,contentId:'other'});
  expect(view.exemptContentId).toBe('other');
  expect(view.policies.every(p=>p.grant===null&&p.spentMs===0)).toBe(true);
  // An unlabelled show that is not a claimed reward stays unmetered, as before.
  const plain=await h.service.observe({...h.req,sequence:2,contentId:'other-2'});
  expect(plain.exemptContentId).toBeNull();
  expect(plain.policies.every(p=>p.grant===null&&p.spentMs===0)).toBe(true);
 });
 it('never asks the ledger for traffic that would not be metered anyway',async()=>{
  const h=rewardHarness(()=>true);
  await h.service.observe({...h.req,sequence:1,contentId:null});
  await h.service.observe({...h.req,sequence:2,contentId:'plex:9',participantIds:['child-a','parent']});
  await h.service.observe({...h.req,sequence:3,contentId:'plex:9',requestGrant:false});
  await h.service.observe({...h.req,sequence:4,contentId:'plex:9',participantIds:['visitor'],guestIds:['visitor']});
  expect(h.calls()).toBe(0);
 });
 it('settles a grant issued before the claim normally',async()=>{
  let exempt=false;const h=rewardHarness(()=>exempt);
  const first=await h.service.observe({...h.req,sequence:1,contentId:'plex:9'});
  const grant=first.policies[0].grant;expect(grant.ms).toBe(5000);
  exempt=true;
  const second=await h.service.observe({...h.req,sequence:2,contentId:'plex:9',settlements:[{id:grant.id,localDate:grant.localDate,playedMs:4000}]});
  expect(second.exemptContentId).toBe('plex:9');
  expect(second.policies[0].spentMs).toBe(4000);
  expect(second.policies[0].grant).toBeNull();
 });

 it('an already used-up allowance plus a claimed episode: no grant and the balance is untouched',async()=>{
  let exempt=false;const h=rewardHarness(()=>exempt);
  await h.service.observe({...h.req,sequence:1,contentId:'plex:9'});
  const [key,value]=[...h.records.entries()][0];value.policies.unattended.spentMs=900000;value.policies.unattended.reservations={};h.records.set(key,value);
  const used=await h.service.observe({...h.req,sequence:2,contentId:'plex:9'});
  expect(used.policies[0]).toMatchObject({expired:true,grant:null,spentMs:900000});expect(used.exemptContentId).toBeNull();
  exempt=true;
  const view=await h.service.observe({...h.req,sequence:3,contentId:'plex:9'});
  expect(view.exemptContentId).toBe('plex:9');
  expect(view.policies[0]).toMatchObject({grant:null,spentMs:900000});
 });
 it('warns about a failing exemption check once per content until a check succeeds',async()=>{
  let fail=true;const h=rewardHarness(()=>{if(fail)throw new Error('Corrupt reward ledger');return false;});
  await h.service.observe({...h.req,sequence:1,contentId:'plex:9'});
  await h.service.observe({...h.req,sequence:2,contentId:'plex:9'});
  const failed=()=>h.warnings.filter(w=>w.event==='fitness.playback_budget.reward_exemption_failed').length;
  expect(failed()).toBe(1);
  await h.service.observe({...h.req,sequence:3,contentId:'plex:10'});
  expect(failed()).toBe(2);
  fail=false;await h.service.observe({...h.req,sequence:4,contentId:'plex:10'});
  fail=true;await h.service.observe({...h.req,sequence:5,contentId:'plex:10'});
  expect(failed()).toBe(3);
 });
});
