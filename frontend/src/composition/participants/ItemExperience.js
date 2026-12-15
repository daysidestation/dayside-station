/**
 * The browser half of the item-type contract (H2). An item type plugs in an
 * experience, looked up by its item-type id; a host surface (the TV menu, an app
 * route) mounts it with one set of props and knows nothing else about it.
 *
 * mount({payload, runtimeRef, onComplete, onExit}):
 * - `payload` is the launch payload `{source, participants [{ref, display}], parameters, returnTo}`.
 *   Until the launch context publishes the whole payload (Phase 9), `source` and
 *   `parameters` are null: the runtime already holds what the type prepared.
 * - `runtimeRef` `{provider, id}` names what the launch started (a game session, say).
 * - `onComplete(result)` reports the end once; it goes to the launch API (`CompleteLaunch`).
 * - `onExit()` gives the surface back to the host.
 *
 * Reset, history and layout are not part of this contract: they belong to the
 * item type's own manifest (H3).
 *
 * @typedef {{provider:string,id:string}} RuntimeRef
 * @typedef {{ref:string,display:{name:string,avatar:unknown}}} LaunchParticipant
 * @typedef {{kind:'content',content_id:string,item_uid?:string}} ReturnRef
 * @typedef {{source:{ref:string,label:string}|null,participants:LaunchParticipant[],parameters:object|null,returnTo:ReturnRef|null}} LaunchPayload
 * @typedef {{payload:LaunchPayload,runtimeRef:RuntimeRef,onComplete:(result:unknown)=>void,onExit:()=>void}} ItemExperienceMountProps
 * @typedef {{itemType:string,mount:(props:ItemExperienceMountProps)=>unknown}} ItemExperience
 */
import React, {useMemo, useRef} from 'react';
import {participantLaunchClient} from './participantLaunchClient.js';

const isText = (value) => typeof value === 'string' && value.length > 0;

/** Experiences by item-type id. */
export function createItemExperienceRegistry(experiences = []) {
  const byType = new Map();
  for (const experience of experiences) {
    if (!isText(experience?.itemType) || typeof experience.mount !== 'function') throw new Error('Invalid item experience');
    if (byType.has(experience.itemType)) throw new Error('Duplicate item experience');
    byType.set(experience.itemType, experience.mount);
  }
  return {
    supports(itemType) { return byType.has(itemType); },
    resolve(itemType) { return byType.get(itemType) || null; },
  };
}

function participantRef(participant) {
  const identity = participant?.identity;
  if ((identity?.kind === 'user' || identity?.kind === 'guest') && isText(identity.id)) return `${identity.kind}:${identity.id}`;
  return null;
}

/** The launch payload a ready result carries today (people and the return ref). */
export function launchPayloadOf(result) {
  const people = result?.participant_context?.participants ?? [];
  return {
    source: null,
    participants: people
      .map((participant) => ({ref: participantRef(participant), display: participant.display}))
      .filter((participant) => participant.ref),
    parameters: null,
    returnTo: result?.return_to ?? null,
  };
}

/**
 * The props a host surface mounts an experience with, from a ready launch result.
 * Throws when the result cannot start an experience.
 */
export function itemExperienceProps(result, {onExit, complete = (launchId, value) => participantLaunchClient.complete(launchId, value)} = {}) {
  if (result?.schema !== 'participant-launch-result/v1' || result.kind !== 'ready' || !isText(result.launch_id)) throw new Error('Launch result is not ready');
  const runtime = result.runtime_ref;
  if (!isText(runtime?.provider) || !isText(runtime?.id)) throw new Error('Launch result names no runtime');
  let completed = false;
  return {
    payload: launchPayloadOf(result),
    runtimeRef: {provider: runtime.provider, id: runtime.id},
    onComplete(value) {
      if (completed) return;
      completed = true;
      try {
        Promise.resolve(complete(result.launch_id, value)).catch(() => {});
      } catch { /* A completion that cannot be sent never stops the experience. */ }
    },
    onExit() { onExit?.(); },
  };
}

/**
 * Where a host returns to: the item when it is still on the list, else the
 * occurrence itself (O11, e.g. a one-off undone after the launch).
 */
export function returnTargetIn(returnTo, items = []) {
  if (!returnTo) return null;
  if (!returnTo.item_uid) return returnTo;
  if (items.some((item) => item?.uid === returnTo.item_uid)) return returnTo;
  const {item_uid: _gone, ...occurrence} = returnTo;
  return occurrence;
}

/**
 * A host surface's mount point: `mount` is the experience its registry resolved
 * for `result`; the experience receives only the contract's props.
 */
export function ItemExperienceHost({mount: Mount, result, onExit, complete}) {
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const props = useMemo(() => {
    try { return itemExperienceProps(result, {onExit: () => exitRef.current?.(), ...(complete ? {complete} : {})}); }
    catch { return null; }
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps -- one mount per result
  if (!props || typeof Mount !== 'function') {
    return React.createElement('div', {role: 'alert'}, 'Activity unavailable', React.createElement('button', {type: 'button', onClick: onExit}, 'Back'));
  }
  return React.createElement(Mount, props);
}
