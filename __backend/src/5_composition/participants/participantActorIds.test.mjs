/**
 * The agenda's participant ids and the gaming kernel's command actor ids agree
 * on what an id may be: a person the agenda accepts is an actor a game accepts.
 * Wiring both owners is composition's job, so the cross-check lives here
 * (moved from the agenda's application tests, 2026-12-16).
 */
import { it, expect } from 'vitest';
import { resolveParticipants } from '../../../../__app_modules/household/agenda/server/application/resolveParticipants.mjs';

it('matches Gaming command actor ID boundaries', async () => {
 const { validateCommandEnvelope } = await import('../../../../__capabilities/gaming/portable/kernel/index.mjs');
 const envelope = actor_id => ({command_id:'command',actor_id,expected_revision:0,logical_time:0,command:{type:'play'}});
 const all={resolve:async ({person})=>({person,display:{name:'x',avatar:null}})};
 for (const id of ['x'.repeat(128), 'x'.repeat(129), 'x/y']) {
  const plan={plan_id:'week',household_id:'h',participants:[{id:'entry',person:{kind:'user',id},display:{name:'x',avatar:null}}]};
  const accepted=await resolveParticipants({plan,directory:all}).then(()=>true,()=>false);
  expect(accepted).toBe(validateCommandEnvelope(envelope(id)).valid);
 }
});
