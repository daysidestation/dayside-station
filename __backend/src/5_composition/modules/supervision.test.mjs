import {it,expect} from 'vitest';
import {createEnforcementIncidentNotifier} from './supervision.mjs';

it('sends the screen-lock alert and recovery copy',async()=>{
 const sent=[];
 const notify=createEnforcementIncidentNotifier({recipientId:'parent',notificationService:{send:async n=>{sent.push(n);return [{channel:'push',accepted:true}];}}});
 const base={incidentId:'i1',deviceId:'portal',capability:'input-lock',commandRevision:1,at:new Date(0).toISOString()};
 await notify({...base,type:'enforcement-unverified'});
 await notify({...base,type:'enforcement-restored'});
 expect(sent[0]).toMatchObject({title:"Screen didn't lock",body:"portal is off or unreachable. It will lock as soon as it's back."});
 expect(sent[1]).toMatchObject({title:'Screen locked',body:'portal is locked now.'});
});
