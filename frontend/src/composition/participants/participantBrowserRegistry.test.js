import {it,expect} from 'vitest';
import {createParticipantBrowserRegistry} from './participantBrowserRegistry.js';
import {PARTY_GAMES_PARTICIPANT_KEY} from '../../../../__app_modules/games/party-games/browser/participants.mjs';

// The real registration's key, as party games publishes it; the other tests use an invented consumer.
const {consumer:PARTY_CONSUMER,outputSchema:PARTY_OUTPUT,previewSchema:PARTY_PREVIEW}=PARTY_GAMES_PARTICIPANT_KEY;
// The preview schema's version before the current one: a stale summary.
const STALE_PREVIEW=PARTY_PREVIEW.replace(/\/v(\d+)$/,(_,version)=>`/v${Number(version)-1}`);
it('resolves only the exact consumer version and registered output schema',()=>{
 const adapter=()=>null;
 const registry=createParticipantBrowserRegistry([{consumer:{id:'neutral',version:1},outputSchema:'neutral/v1',mount:adapter}]);
 expect(registry.resolve({consumer:{id:'neutral',version:1},output:{schema:'neutral/v1'}})).toBe(adapter);
 expect(registry.resolve({consumer:{id:'neutral',version:2},output:{schema:'neutral/v1'}})).toBeNull();
 expect(registry.resolve({consumer:{id:'neutral',version:1},output:{schema:'other/v1'}})).toBeNull();
});
it('resolves passthrough only through the inspected consumer registration',()=>{
 const pass=()=>null;
 const registry=createParticipantBrowserRegistry([{consumer:{id:'neutral',version:1},outputSchema:'neutral/v1',mount:()=>null,passthrough:pass}]);
 expect(registry.resolvePassthrough({id:'neutral',version:1})).toBe(pass);
 expect(registry.resolvePassthrough({id:'neutral',version:2})).toBeNull();
});
it('registers the Party Games adapter for the exact production result', async()=>{
 const {participantBrowserRegistry}=await import('./participantBrowserRegistry.js');
 expect(participantBrowserRegistry.resolve({consumer:PARTY_CONSUMER,output:{schema:PARTY_OUTPUT}})).toBeTypeOf('function');
 expect(participantBrowserRegistry.resolvePassthrough(PARTY_CONSUMER)).toBeTypeOf('function');
});
it('resolves preview renderers only for the exact consumer and preview schema',()=>{
 const preview=()=>null;const registry=createParticipantBrowserRegistry([{consumer:{id:'neutral',version:1},outputSchema:'neutral/v1',mount:()=>null,previewSchema:'neutral-preview/v1',preview}]);
 expect(registry.resolvePreview({consumer:{id:'neutral',version:1},consumer_summary:{schema:'neutral-preview/v1',data:{}}})).toBe(preview);
 expect(registry.resolvePreview({consumer:{id:'neutral',version:2},consumer_summary:{schema:'neutral-preview/v1',data:{}}})).toBeNull();
 expect(registry.resolvePreview({consumer:{id:'neutral',version:1},consumer_summary:{schema:'other/v1',data:{}}})).toBeNull();
});
it('accepts only complete Party Games preview data for fresh review', async()=>{
 const {participantBrowserRegistry:registry}=await import('./participantBrowserRegistry.js');
 const options={consumer:PARTY_CONSUMER,consumer_summary:{schema:PARTY_PREVIEW,data:{participants:[{name:'Guest',avatar:null,clue_mode:'reader'}]}}};
 expect(registry.resolvePreview(options)).toBeTypeOf('function');
 expect(registry.resolvePreview({...options,consumer_summary:{...options.consumer_summary,data:{participants:[{name:'Guest'}]}}})).toBeNull();
 expect(STALE_PREVIEW).not.toBe(PARTY_PREVIEW);
 expect(registry.resolvePreview({...options,consumer_summary:{...options.consumer_summary,schema:STALE_PREVIEW}})).toBeNull();
});

it('attaches the lesson runtime and preserves the host return callback', async()=>{
 const {participantBrowserRegistry}=await import('./participantBrowserRegistry.js');
 const mount=participantBrowserRegistry.resolve({consumer:{id:'lesson',version:1},output:{schema:'lesson/v1'}});
 const RoomScreen=()=>null;
 const onExit=()=>{};
 const element=mount({RoomScreen,runtimeRef:{provider:'learning',id:'room'},onExit});
 expect(element.type).toBe(RoomScreen);
 expect(element.props).toMatchObject({roomId:'room',onExit});
});
