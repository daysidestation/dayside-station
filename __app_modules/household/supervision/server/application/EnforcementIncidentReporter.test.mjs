import {it,expect} from 'vitest';
import {EnforcementIncidentReporter} from './EnforcementIncidentReporter.mjs';
import {emptySupervisionState,serialQueue,validateSupervisionState} from '../../shared/contracts.mjs';
function fixture(){let state=emptySupervisionState(),now=1000;const queue=serialQueue(),parentAlerts=[];
 const repository={read:async()=>structuredClone(state),transaction:fn=>queue(async()=>{const next=structuredClone(state);const value=await fn(next);validateSupervisionState(next);state=next;return structuredClone(value);})};
 const notifyIncident=async event=>{parentAlerts.push(event);return {delivered:true};};
 const options={repository,notifyIncident,monotonicNow:()=>now};
 const row={deviceId:'portal',capability:'input-lock',commandRevision:2,blocked:false,acknowledged:false,lastContactAt:null,error:'CAPABILITY_UNAVAILABLE'};
 return {repository,parentAlerts,options,row,observe:(reporter,time,health=row)=>{now=time;return reporter.observe({health:[health],desiredBlocked:true,nowMs:time});}};
}
it('one missing-ACK incident emits one alert and one later recovery',async()=>{
 const h=fixture(),reporter=new EnforcementIncidentReporter(h.options);
 await h.observe(reporter,1000);await h.observe(reporter,5999);expect(h.parentAlerts).toHaveLength(0);
 await h.observe(reporter,6000);await h.observe(reporter,7000);
 await h.observe(reporter,8000,{...h.row,blocked:true,acknowledged:true,lastContactAt:8000,error:null});
 await h.observe(reporter,9000,{...h.row,blocked:true,acknowledged:true,lastContactAt:9000,error:null});
 expect(h.parentAlerts.map(x=>x.type)).toEqual(['enforcement-unverified','enforcement-restored']);
 expect((await h.repository.read()).outbox).toEqual([]);
});
it('persists undelivered alerts and retries the same key after restart before reporting recovery',async()=>{
 const h=fixture();let delivered=false;const attempts=[];
 const options={...h.options,notifyIncident:async event=>{attempts.push(event);return {delivered};}};
 let reporter=new EnforcementIncidentReporter(options);await h.observe(reporter,1000);await h.observe(reporter,6000);
 expect(Object.values((await h.repository.read()).enforcementIncidents)[0].status).toBe('delivery-pending');
 reporter=new EnforcementIncidentReporter(options);delivered=true;await h.observe(reporter,8000,{...h.row,blocked:true,acknowledged:true,lastContactAt:8000,error:null});
 expect(attempts.map(x=>x.type)).toEqual(['enforcement-unverified','enforcement-unverified','enforcement-restored']);
 expect(attempts[0].incidentId).toBe(attempts[1].incidentId);
 expect(Object.values((await h.repository.read()).enforcementIncidents)[0].status).toBe('recovered');
});
it('does not recover from stale, released or obsolete acknowledgements',async()=>{
 const h=fixture(),reporter=new EnforcementIncidentReporter(h.options);await h.observe(reporter,1000);await h.observe(reporter,6000);
 await h.observe(reporter,8000,{...h.row,blocked:true,acknowledged:true,lastContactAt:1000});
 await h.observe(reporter,9000,{...h.row,blocked:false,acknowledged:true,lastContactAt:9000});
 await h.observe(reporter,10000,{...h.row,commandRevision:3,blocked:true,acknowledged:true,lastContactAt:10000});
 expect(h.parentAlerts.map(x=>x.type)).toEqual(['enforcement-unverified']);
});
it('upgrades old ledgers and rejects malformed incident state',()=>{
 const state=emptySupervisionState();delete state.enforcementIncidents;expect(validateSupervisionState(state).enforcementIncidents).toEqual({});
 expect(()=>validateSupervisionState({...state,enforcementIncidents:{bad:{status:'delivered'}}})).toThrow();
});

it('stops retrying transport acceptance while keeping phone delivery unknown',async()=>{
 const h=fixture(),attempts=[];const reporter=new EnforcementIncidentReporter({...h.options,notifyIncident:async event=>{attempts.push(event);return {accepted:true,delivered:null};}});
 await h.observe(reporter,1000);await h.observe(reporter,6000);await h.observe(reporter,8000);
 expect(attempts).toHaveLength(1);expect(Object.values((await h.repository.read()).enforcementIncidents)[0].alert.status).toBe('accepted');
});
it('uses the configured parent push route, retries failed delivery, and does not claim phone confirmation',async()=>{
 const {NotificationService}=await import('../../../../../__backend/src/3_applications/notification/NotificationService.mjs');
 const {PushNotificationAdapter}=await import('../../../../../__backend/src/1_adapters/notification/PushNotificationAdapter.mjs');
 const {NotificationPolicy}=await import('../../../../../__backend/src/2_domains/notification/services/NotificationPolicy.mjs');
 const {createEnforcementIncidentNotifier}=await import('../../../../../__backend/src/5_composition/modules/supervision.mjs');
 let ok=false;const calls=[],sent=[];
 const adapter=new PushNotificationAdapter({haGateway:{callService:async(...args)=>{calls.push(args);return {ok};}},resolveNotifyService:()=> 'mobile_app_parent'});
 const service=new NotificationService({adapters:[adapter],preferenceLoader:()=>({getChannelsFor:()=>['app']}),policy:new NotificationPolicy(),ledgerStore:{getLastSent:()=>null,recordSent:value=>sent.push(value)},clock:{now:()=>new Date(6000)}});
 const notify=createEnforcementIncidentNotifier({notificationService:service,recipientId:'parent'});
 const event={incidentId:'incident-1',type:'enforcement-unverified',deviceId:'portal',capability:'input-lock',commandRevision:2,at:new Date(6000).toISOString()};
 expect(await notify(event)).toMatchObject({accepted:false});expect(sent).toHaveLength(0);
 ok=true;expect(await notify(event)).toMatchObject({accepted:true,delivered:null});expect(sent).toHaveLength(1);expect(calls).toHaveLength(2);
 expect(sent[0].dedupeKey).toBe('incident-1:enforcement-unverified');
 const unavailable=createEnforcementIncidentNotifier({notificationService:service});expect(await unavailable(event)).toMatchObject({accepted:false});expect(calls).toHaveLength(2);
});
it('retains pending legacy incident metadata across disk reopen without changing the Stop window',async()=>{
 const {mkdtemp,readFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const {YamlShutdownDatastore}=await import('../../../../../__backend/src/1_adapters/persistence/yaml/YamlShutdownDatastore.mjs');
 const {ShutdownState}=await import('../../../../../__backend/src/2_domains/shutdown/ShutdownState.mjs');
 const dir=await mkdtemp(join(tmpdir(),'enforcement-incidents-'));const datastore=new YamlShutdownDatastore({configService:{getHouseholdPath:()=>dir}});
 let repository;
 try{
  await datastore.save(new ShutdownState({locked_at:new Date(1000).toISOString(),locked_until:new Date(1801000).toISOString(),targets:['school:portal'],source:{}}));
  // This test is the ledger's writer; LedgerWriterGate refuses every other host.
  const asWriter={writer:{writer_env:'incident-test'},environment:'incident-test'};
  const before=await readFile(datastore.path(),'utf8');repository=datastore.incidentRepository(asWriter);
  let now=1000;const row={deviceId:'portal',capability:'input-lock',commandRevision:1000,acknowledged:false,error:'CONSUMER_UNREACHABLE',desiredBlocked:true};
  let reporter=new EnforcementIncidentReporter({repository,monotonicNow:()=>now,notifyIncident:async()=>({accepted:false,delivered:false})});
  await reporter.observe({health:[row],nowMs:now});now=6000;await reporter.observe({health:[row],nowMs:now});await repository.close();
  repository=datastore.incidentRepository(asWriter);const alerts=[];reporter=new EnforcementIncidentReporter({repository,notifyIncident:async event=>{alerts.push(event);return {accepted:true,delivered:null};}});
  await reporter.observe({health:[{...row,acknowledged:true,blocked:true,lastContactAt:7000,error:null}],nowMs:7000});
  expect(alerts.map(event=>event.type)).toEqual(['enforcement-unverified','enforcement-restored']);
  expect((await reporter.incidents())[0]).toMatchObject({status:'recovered',alert:{status:'accepted'},recovery:{status:'accepted'}});
  // A later outage/recovery keeps the same Stop revision but a new durable identity.
  await repository.close();repository=datastore.incidentRepository(asWriter);
  const later=[];let accept=false;
  const options=()=>({repository,monotonicNow:()=>now,notifyIncident:async event=>{later.push(event);return {accepted:accept,delivered:null};}});
  reporter=new EnforcementIncidentReporter(options());
  now=9000;await reporter.observe({health:[row],nowMs:now});
  now=14000;await reporter.observe({health:[row],nowMs:now});
  await repository.close();repository=datastore.incidentRepository(asWriter);
  reporter=new EnforcementIncidentReporter(options());accept=true;
  now=16000;await reporter.observe({health:[row],nowMs:now});
  expect(later).toHaveLength(2);expect(later[0].incidentId).toBe(later[1].incidentId);
  expect(later[0].incidentId).not.toBe(alerts[0].incidentId);
  expect((await reporter.incidents())[0]).toMatchObject({episode:2,status:'accepted',history:[{status:'recovered'}]});
  expect(await readFile(datastore.path(),'utf8')).toBe(before);
 }finally{await repository?.close();await rm(dir,{recursive:true,force:true});}
});
it('does not turn suppression or in-app delivery into accepted parent notification',async()=>{
 const {createEnforcementIncidentNotifier}=await import('../../../../../__backend/src/5_composition/modules/supervision.mjs');
 for(const results of [[{channel:null,suppressed:true,delivered:false}],[{channel:'app',delivered:true}],[{channel:'push',suppressed:true,delivered:true}]]){
  const notify=createEnforcementIncidentNotifier({recipientId:'parent',notificationService:{send:async()=>results}});
  expect(await notify({incidentId:'i',type:'enforcement-unverified'})).toMatchObject({accepted:false,delivered:false});
 }
});
it('uses monotonic elapsed time for the first incident deadline',async()=>{
 const h=fixture();let monotonic=0;const reporter=new EnforcementIncidentReporter({...h.options,monotonicNow:()=>monotonic});
 await h.observe(reporter,1000);monotonic=4999;await h.observe(reporter,900000);expect(h.parentAlerts).toHaveLength(0);
 monotonic=5000;await h.observe(reporter,500);expect(h.parentAlerts).toHaveLength(1);
});
it('deduplicates concurrent observation and retains failed recovery for retry',async()=>{
 const h=fixture();let recoveryAccepted=false;const attempts=[];
 const reporter=new EnforcementIncidentReporter({...h.options,notifyIncident:async event=>{attempts.push(event);return {accepted:event.type==='enforcement-unverified'||recoveryAccepted,delivered:null};}});
 await h.observe(reporter,1000);await Promise.all([h.observe(reporter,6000),h.observe(reporter,6000)]);
 expect(attempts).toHaveLength(1);const ack={...h.row,acknowledged:true,blocked:true,lastContactAt:8000,error:null};
 await h.observe(reporter,8000,ack);expect((await reporter.incidents())[0].status).toBe('recovery-pending');recoveryAccepted=true;
 await h.observe(reporter,10000,{...ack,lastContactAt:10000});expect(attempts.map(event=>event.type)).toEqual(['enforcement-unverified','enforcement-restored','enforcement-restored']);
});
it('bounds failed delivery retries to the reconciliation cadence even with repeated observations',async()=>{
 const h=fixture(),attempts=[];const reporter=new EnforcementIncidentReporter({...h.options,notifyIncident:async event=>{attempts.push(event);return {accepted:false,delivered:false};}});
 await h.observe(reporter,1000);await h.observe(reporter,6000);await h.observe(reporter,6001);await h.observe(reporter,7999);
 expect(attempts).toHaveLength(1);await h.observe(reporter,8000);expect(attempts).toHaveLength(2);
});
it('keeps one pending notification record per required push incident during retries',async()=>{
 const {NotificationService}=await import('../../../../../__backend/src/3_applications/notification/NotificationService.mjs');
 const service=new NotificationService({adapters:[{channel:'push',send:async()=>({accepted:false,delivered:false})}]});
 const intent={category:'system',urgency:'high',dedupeKey:'one',metadata:{username:'parent',deliveryRequired:'push'}};
 await service.send(intent);await service.send(intent);expect(service.getPending()).toHaveLength(1);
});
it('records the capability failure that follows an initially pending Stop',async()=>{
 const h=fixture(),reporter=new EnforcementIncidentReporter(h.options);
 await h.observe(reporter,1000,{...h.row,acknowledged:true,lastContactAt:1000,error:null});await h.observe(reporter,6000,h.row);
 expect(h.parentAlerts[0].error).toBe('CAPABILITY_UNAVAILABLE');
});

it.each([true,false])('starts a durable new outage episode after recovery accepted=%s',async accepted=>{
 const h=fixture(),attempts=[];
 const options={...h.options,notifyIncident:async event=>{attempts.push(event);return {accepted:event.type==='enforcement-unverified'||accepted,delivered:null};}};
 let reporter=new EnforcementIncidentReporter(options);
 await h.observe(reporter,1000);await h.observe(reporter,6000);
 await h.observe(reporter,8000,{...h.row,blocked:true,acknowledged:true,lastContactAt:8000,error:null});
 await h.observe(reporter,9000);
 const current=(await reporter.incidents())[0];
 expect(current).toMatchObject({status:'watching',firstMissingAt:9000,episode:2});
 expect(current.recoveredAt).toBeUndefined();
 expect(current.history).toHaveLength(1);
 expect(current.history[0]).toMatchObject({recoveredAt:new Date(8000).toISOString(),recovery:{status:accepted?'accepted':'failed'}});
 reporter=new EnforcementIncidentReporter(options);
 await h.observe(reporter,13999);expect(attempts).toHaveLength(2);
 await h.observe(reporter,18998);expect(attempts).toHaveLength(2);await h.observe(reporter,18999);await h.observe(reporter,20000);
 expect(attempts.map(x=>x.type)).toEqual(['enforcement-unverified','enforcement-restored','enforcement-unverified']);
 expect(attempts[2].incidentId).not.toBe(attempts[0].incidentId);
 expect((await reporter.incidents())[0]).toMatchObject({episode:2,status:'accepted'});
 await h.observe(reporter,22000,{...h.row,blocked:true,acknowledged:true,lastContactAt:22000,error:null});
 expect(attempts[3].incidentId).toBe(attempts[2].incidentId);
});
it('retries a later episode with the same durable notification identity across restart',async()=>{
 const h=fixture(),attempts=[];let accepted=true;
 const options={...h.options,notifyIncident:async event=>{attempts.push(event);return {accepted,delivered:null};}};
 let reporter=new EnforcementIncidentReporter(options);
 await h.observe(reporter,1000);await h.observe(reporter,6000);
 await h.observe(reporter,8000,{...h.row,blocked:true,acknowledged:true,lastContactAt:8000,error:null});
 await h.observe(reporter,9000);accepted=false;await h.observe(reporter,14000);
 reporter=new EnforcementIncidentReporter(options);accepted=true;await h.observe(reporter,16000);
 expect(attempts).toHaveLength(4);
 expect(attempts[2].incidentId).toBe(attempts[3].incidentId);
 expect(attempts[2].incidentId).not.toBe(attempts[0].incidentId);
});
it('the shutdown incident ledger refuses a backend that is not its writer, unconfigured, before any lock',async()=>{
 const {mkdtemp,rm,access}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const {YamlShutdownDatastore}=await import('../../../../../__backend/src/1_adapters/persistence/yaml/YamlShutdownDatastore.mjs');
 const dir=await mkdtemp(join(tmpdir(),'enforcement-incidents-'));
 try{
  const repository=new YamlShutdownDatastore({configService:{getHouseholdPath:()=>dir}}).incidentRepository({environment:'laptop-dev',hostId:'laptop',platform:'darwin'});
  await expect(repository.transaction(state=>state)).rejects.toMatchObject({code:'SUPERVISION_WRITER_HOST_REFUSED',message:expect.stringMatching(/shutdown incident ledger is written only by writer_env=docker on linux/)});
  await expect(access(join(dir,'enforcement-incidents.json.lock'))).rejects.toMatchObject({code:'ENOENT'});
  await repository.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

it('no incident before the first attempt in this process',async()=>{
 const h=fixture();let reporter=new EnforcementIncidentReporter(h.options);
 await h.observe(reporter,1000);
 reporter=new EnforcementIncidentReporter(h.options);
 await h.observe(reporter,61000,{...h.row,blocked:false,acknowledged:false,lastContactAt:null,error:null,requestedAt:61000});
 expect(h.parentAlerts).toHaveLength(0);
 expect(Object.values((await h.repository.read()).enforcementIncidents)[0].status).toBe('watching');
 const fresh=fixture(),r2=new EnforcementIncidentReporter(fresh.options);
 await fresh.observe(r2,1000,{...fresh.row,acknowledged:false,lastContactAt:null,error:null,requestedAt:1000});
 expect(Object.values((await fresh.repository.read()).enforcementIncidents)).toHaveLength(0);
});
it('freshness uses freshForMs',async()=>{
 const h=fixture(),reporter=new EnforcementIncidentReporter({...h.options,freshForMs:15000});
 await h.observe(reporter,20000,{...h.row,blocked:true,acknowledged:true,lastContactAt:11000,error:null});
 expect(Object.values((await h.repository.read()).enforcementIncidents)).toHaveLength(0);
 expect(h.parentAlerts).toHaveLength(0);
});
it('alert waits alertAfterMs',async()=>{
 const h=fixture(),reporter=new EnforcementIncidentReporter({...h.options,alertAfterMs:30000});
 const row={...h.row,error:'CONSUMER_UNREACHABLE'};
 await h.observe(reporter,1000,row);await h.observe(reporter,30000,row);
 expect(h.parentAlerts).toHaveLength(0);
 await h.observe(reporter,31000,row);
 expect(h.parentAlerts).toHaveLength(1);
});
it('failed delivery is retried at most once a minute',async()=>{
 const h=fixture(),calls=[];
 const reporter=new EnforcementIncidentReporter({...h.options,failedRetryMs:60000,notifyIncident:async e=>{calls.push(e);return {accepted:false};}});
 await h.observe(reporter,1000);
 for(let s=0;s<60;s+=5)await h.observe(reporter,6000+s*1000);
 expect(calls).toHaveLength(1);
 await h.observe(reporter,66000);
 expect(calls).toHaveLength(2);
});
it('incident log carries the delivery error',async()=>{
 const h=fixture(),lines=[];
 const reporter=new EnforcementIncidentReporter({...h.options,logger:{info:(e,d)=>lines.push([e,d])},notifyIncident:async()=>({accepted:false,error:'PARENT_NOTIFICATION_UNDELIVERED'})});
 await h.observe(reporter,1000);await h.observe(reporter,6000);
 expect(lines.find(l=>l[0]==='supervision.enforcement.incident')[1].deliveryError).toBe('PARENT_NOTIFICATION_UNDELIVERED');
});

it('supervision defaults: a pending row older than 5 s alerts',async()=>{
 const h=fixture(),reporter=new EnforcementIncidentReporter(h.options);
 const row={...h.row,error:null,lastContactAt:null,requestedAt:0};
 await h.observe(reporter,6000,row);await h.observe(reporter,12000,row);
 expect(h.parentAlerts.map(x=>x.type)).toEqual(['enforcement-unverified']);
});
it('legacy options: a hung first push alerts once after 31 s',async()=>{
 const h=fixture(),reporter=new EnforcementIncidentReporter({...h.options,alertAfterMs:30000});
 const row={...h.row,error:null,lastContactAt:null,requestedAt:0};
 await h.observe(reporter,10000,row);expect(h.parentAlerts).toHaveLength(0);
 await h.observe(reporter,31000,row);await h.observe(reporter,62000,row);
 expect(h.parentAlerts).toHaveLength(1);
});
it('a restarted process does not count the time before it existed',async()=>{
 const h=fixture(),opts={...h.options,alertAfterMs:30000};
 await h.observe(new EnforcementIncidentReporter(opts),1000);
 const reporter=new EnforcementIncidentReporter(opts);
 await h.observe(reporter,61000);expect(h.parentAlerts).toHaveLength(0);
 await h.observe(reporter,90000);expect(h.parentAlerts).toHaveLength(0);
 await h.observe(reporter,91000);expect(h.parentAlerts).toHaveLength(1);
});

it('gives up after maxFailedAttempts failed deliveries and logs once',async()=>{
 const h=fixture(),calls=[],lines=[];
 const reporter=new EnforcementIncidentReporter({...h.options,failedRetryMs:60000,maxFailedAttempts:3,logger:{info:(e,d)=>lines.push([e,d])},notifyIncident:async e=>{calls.push(e);return {accepted:false};}});
 await h.observe(reporter,1000);
 for(let m=1;m<=8;m++)await h.observe(reporter,6000+m*61000);
 expect(calls).toHaveLength(3);
 const gave=lines.filter(l=>l[0]==='supervision.enforcement.incident.gave_up');
 expect(gave).toHaveLength(1);
 expect(gave[0][1]).toMatchObject({kind:'alert',incidentId:calls[0].incidentId});
});
it('retries forever by default',async()=>{
 const h=fixture(),calls=[];
 const reporter=new EnforcementIncidentReporter({...h.options,failedRetryMs:60000,notifyIncident:async e=>{calls.push(e);return {accepted:false};}});
 await h.observe(reporter,1000);
 for(let m=1;m<=8;m++)await h.observe(reporter,6000+m*61000);
 expect(calls.length).toBeGreaterThan(5);
});
