import {it,expect} from 'vitest';
import {AgendaLaunchRefCodec} from './AgendaLaunchRefCodec.mjs';
import {OccurrenceId} from '../domain/ids.mjs';

/** The legacy launch scope id (a v1 ref's plan id). */
const SCOPE=OccurrenceId.of('series-a','2030-01-06').legacyScopeId();
const BARE=OccurrenceId.of('series-a','2030-01-06').legacyPlanId();

/** A ref the way the v1 codec wrote it (menus still open on screens at deploy time). */
const legacyRef=(values)=>`agl_${Buffer.from(JSON.stringify(['agenda-launch-ref/v1',...values])).toString('base64url')}`;
const payload=(ref)=>JSON.parse(Buffer.from(ref.slice(4),'base64url').toString('utf8'));

it('carries the occurrence, the item and the action, and nothing else',()=>{
 const codec=new AgendaLaunchRefCodec(); const tuple={householdId:'home',occurrenceId:'series-a/2030-01-06',itemId:'item',action:'open'};
 const ref=codec.encode(tuple); expect(ref).toMatch(/^agl_/); expect(codec.decode(ref)).toEqual(tuple);
 expect(payload(ref)).toEqual(['agenda-launch-ref/v2','home','series-a/2030-01-06','item','open']);
 for (const bad of ['agl_','agl_@@@',ref+'=', 'other']) expect(()=>codec.decode(bad)).toThrow();
});

it('writes an occurrence in its canonical spelling, a further meeting of a day included',()=>{
 const codec=new AgendaLaunchRefCodec();
 const legacy=codec.encode({householdId:'home',occurrenceId:SCOPE,itemId:'item',action:'open'});
 expect(codec.decode(legacy).occurrenceId).toBe('series-a/2030-01-06');
 const second=codec.encode({householdId:'home',occurrenceId:'series-a/2030-01-06-1',itemId:'item',action:'play'});
 expect(codec.decode(second)).toEqual({householdId:'home',occurrenceId:'series-a/2030-01-06-1',itemId:'item',action:'play'});
 for (const occurrenceId of [BARE,'series-a/2030-02-30','ap_weekly','',null]) {
  expect(()=>codec.encode({householdId:'home',occurrenceId,itemId:'item',action:'open'})).toThrow(expect.objectContaining({code:'invalid_participant_launch_ref'}));
 }
 expect(()=>codec.encode({householdId:'home',occurrenceId:'series-a/2030-01-06',itemId:'item',action:'open',revision:3})).toThrow();
});

it('reads a v1 ref (plan id, revision, digest) as the same occurrence, item and action, dropping the rest',()=>{
 const codec=new AgendaLaunchRefCodec();
 const old=legacyRef(['home',SCOPE,'item',4,'open','a'.repeat(64)]);
 expect(codec.decode(old)).toEqual({householdId:'home',occurrenceId:'series-a/2030-01-06',itemId:'item',action:'open'});
 // A v1 ref read the same as the v2 ref for the same tuple.
 expect(codec.decode(old)).toEqual(codec.decode(codec.encode(codec.decode(old))));
 // A weekly plan's ref (never launchable) and malformed v1 refs are refused.
 for (const bad of [
  legacyRef(['home','ap_weekly','item',4,'open','a'.repeat(64)]),
  legacyRef(['home',SCOPE,'item',-1,'open','a'.repeat(64)]),
  legacyRef(['home',SCOPE,'item',4,'open','short']),
  legacyRef(['home',SCOPE,'item',4,'jump','a'.repeat(64)]),
  legacyRef(['home',SCOPE,'item',4,'open']),
 ]) expect(()=>codec.decode(bad)).toThrow(expect.objectContaining({code:'invalid_participant_launch_ref'}));
 expect(()=>codec.decode(old+'A')).toThrow();
});

it('bounds the largest valid tuple and rejects oversized or noncanonical provider handles',()=>{
 const codec=new AgendaLaunchRefCodec();const tuple={householdId:'h'.repeat(128),occurrenceId:`${'s'.repeat(64)}/2030-01-06-99`,itemId:'i'.repeat(128),action:'display'};
 const ref=codec.encode(tuple);expect(ref.length).toBeLessThan(600);expect(codec.decode(ref)).toEqual(tuple);
 const spaced=`agl_${Buffer.from(JSON.stringify(['agenda-launch-ref/v2','home','series-a/2030-01-06','item','open'],null,1)).toString('base64url')}`;
 for(const bad of ['agl_'+ 'A'.repeat(2045),ref+'A',spaced])expect(()=>codec.decode(bad)).toThrow(expect.objectContaining({code:'invalid_participant_launch_ref'}));
});

it('takes its actions from the item types registered: an action none launches is no ref',()=>{
  const codec=new AgendaLaunchRefCodec({actions:()=>['open']});
  const ref=codec.encode({householdId:'home',occurrenceId:'series-a/2030-01-06',itemId:'item-a',action:'open'});
  expect(codec.decode(ref).action).toBe('open');
  expect(()=>codec.encode({householdId:'home',occurrenceId:'series-a/2030-01-06',itemId:'item-a',action:'play'})).toThrow(expect.objectContaining({code:'invalid_participant_launch_ref'}));
  const played=new AgendaLaunchRefCodec().encode({householdId:'home',occurrenceId:'series-a/2030-01-06',itemId:'item-a',action:'play'});
  expect(()=>codec.decode(played)).toThrow(expect.objectContaining({code:'invalid_participant_launch_ref'}));
});
