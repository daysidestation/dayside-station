import {it,expect} from 'vitest';
import {participantSessionAttachment} from './participantSessionAttachment.js';
import { PARTY_GAMES_PARTICIPANT_KEY } from '../../portable/participantConsumer.mjs';
const itemLaunch={payload:{source:null,participants:[{ref:'guest:one',display:{name:'Guest',avatar:{kind:'user-avatar',userId:'portrait'}}},{ref:'user:parent-1',display:{name:'Parent 1',avatar:null}}],parameters:null,returnTo:null},runtimeRef:{provider:'gaming',id:'game:one'}};
const header={session_id:'game:one',artifacts:{rules_definition:{id:'charades:test'}},participants:[{id:'guest:one',identity:{kind:'guest',id:'one'},name:'Guest',avatar:{kind:'user-avatar',userId:'portrait'}},{id:'parent-1',identity:{kind:'user',id:'parent-1'},name:'Parent 1',avatar:null}],launch:{participant_launch:{schema:'participant-session-attachment/v1',launch_id:'l',snapshot_hash:'h',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer},source_ref:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'},return_to:{kind:'content',content_id:'agenda:s/plans/p',item_uid:'i'}}}};
it('validates the launch against the session it names and its people',()=>{
 expect(participantSessionAttachment({itemLaunch,explicitSession:'game:one',sessionHeader:header})).toEqual({sessionId:'game:one',definitionId:'charades:test',returnTo:header.launch.participant_launch.return_to});
 for(const bad of [{...itemLaunch,runtimeRef:{provider:'gaming',id:'other'}},{...itemLaunch,runtimeRef:{provider:'other',id:'game:one'}},{...itemLaunch,payload:{...itemLaunch.payload,participants:[itemLaunch.payload.participants[0]]}},{...itemLaunch,payload:{...itemLaunch.payload,participants:[...itemLaunch.payload.participants].reverse()}}]) expect(()=>participantSessionAttachment({itemLaunch:bad,explicitSession:'game:one',sessionHeader:header})).toThrow();
 expect(()=>participantSessionAttachment({itemLaunch,explicitSession:'game:one',sessionHeader:{...header,participants:[{...header.participants[0],name:'Other'},header.participants[1]]}})).toThrow();
 expect(()=>participantSessionAttachment({itemLaunch,explicitSession:'other',sessionHeader:header})).toThrow();
 expect(()=>participantSessionAttachment({itemLaunch,explicitSession:'game:one',sessionHeader:{...header,launch:{participant_launch:{...header.launch.participant_launch,schema:'wrong'}}}})).toThrow();
 expect(()=>participantSessionAttachment({itemLaunch,explicitSession:'game:one',sessionHeader:{...header,launch:{}}})).toThrow();
});
it('a saved session without a launch attaches as before',()=>{
 expect(participantSessionAttachment({explicitSession:'game:one',sessionHeader:header}).sessionId).toBe('game:one');
});
