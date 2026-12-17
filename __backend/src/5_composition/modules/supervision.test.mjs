import {it,expect} from 'vitest';
import {createEnforcementIncidentNotifier,createKioskCooldownNotifier} from './supervision.mjs';

it('sends the screen-lock alert and recovery copy',async()=>{
 const sent=[];
 const notify=createEnforcementIncidentNotifier({recipientId:'parent',notificationService:{send:async n=>{sent.push(n);return [{channel:'push',accepted:true}];}}});
 const base={incidentId:'i1',deviceId:'portal',capability:'input-lock',commandRevision:1,at:new Date(0).toISOString()};
 await notify({...base,type:'enforcement-unverified'});
 await notify({...base,type:'enforcement-restored'});
 expect(sent[0]).toMatchObject({title:"Screen didn't lock",body:"portal is off or unreachable. It will lock as soon as it's back."});
 expect(sent[1]).toMatchObject({title:'Screen locked',body:'portal is locked now.'});
});

it('sends the kiosk lockout note with the local unlock time and a per-lockout dedupeKey',async()=>{
 const sent=[];
 const notify=createKioskCooldownNotifier({recipientId:'parent',timezone:'America/Los_Angeles',notificationService:{send:async n=>{sent.push(n);return [{channel:'push',accepted:true}];}}});
 const result=await notify({deviceId:'portal',kind:'stray-press',lockedAt:'2026-12-17T17:54:00.000Z',lockedUntil:'2026-12-17T18:04:00.000Z',hold:false});
 await notify({deviceId:'portal',kind:'code-rejected',lockedAt:'2026-12-17T19:00:00.000Z',lockedUntil:'2026-12-18T08:00:00.000Z',hold:true});
 expect(sent[0]).toMatchObject({category:'system',title:'Screen taking a break',body:'portal: too much button-mashing (stray-press). Locked until 10:04 AM.',dedupeKey:'kiosk-cooldown:portal:2026-12-17T17:54:00.000Z',metadata:{username:'parent',deliveryRequired:'push'}});
 expect(sent[1]).toMatchObject({title:'Screen taking a break',body:'portal: too much button-mashing (code-rejected). Locked for the rest of the day.',dedupeKey:'kiosk-cooldown:portal:2026-12-17T19:00:00.000Z'});
 expect(result).toEqual({accepted:true,delivered:null,error:null});
});

it('the kiosk lockout note falls back to the head of household and reports an unconfigured recipient',async()=>{
 const sent=[];
 const service={send:async n=>{sent.push(n);return [{channel:'push',delivered:true}];}};
 const event={deviceId:'portal',kind:'k',lockedAt:'2026-12-17T17:54:00.000Z',lockedUntil:'2026-12-17T18:04:00.000Z',hold:false};
 await createKioskCooldownNotifier({notificationService:service,timezone:'UTC',resolveRecipient:()=>'head'})(event);
 expect(sent[0].metadata.username).toBe('head');
 expect(await createKioskCooldownNotifier({notificationService:service,timezone:'UTC'})(event)).toMatchObject({accepted:false,error:'PARENT_NOTIFICATION_UNCONFIGURED'});
});

it('says the screen refused the lock (not off) when the native lock was rejected',async()=>{
 const sent=[];
 const notify=createEnforcementIncidentNotifier({recipientId:'parent',notificationService:{send:async n=>{sent.push(n);return [{channel:'push',accepted:true}];}}});
 const base={incidentId:'i2',deviceId:'portal',capability:'input-lock',commandRevision:1,at:new Date(0).toISOString(),type:'enforcement-unverified'};
 await notify({...base,error:'NATIVE_LOCKDOWN_REJECTED'});
 await notify({...base,error:'ENFORCEMENT_UNVERIFIED'});
 expect(sent[0]).toMatchObject({title:"Screen didn't lock",body:'portal is on but refused the lock. It will keep trying.'});
 expect(sent[1].body).toBe("portal is off or unreachable. It will lock as soon as it's back.");
});
