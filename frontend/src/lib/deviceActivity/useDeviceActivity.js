import { createContext, useEffect, useRef, useState } from 'react';
import { definitionFor, validate } from '../../../../shared/contracts/device-activity/registry.mjs';
import { isOverlay } from '../../../../shared/contracts/device-activity/merge.mjs';

// Local registration is usable without the screen transport or a playback runtime.
export const instanceId = globalThis.crypto?.randomUUID?.() ?? 'browser-' + Date.now() + '-' + Math.random();
let sequence = 0;
export const mountId = () => instanceId + '-' + ++sequence;
export const entries = new Map();
export const listeners = new Set();
const changed = presented => listeners.forEach(fn => fn(presented));

export function registerActivity(entry) {
  const id = entry.id ?? mountId();
  const owner = {};
  function update(next) {
    if (entries.get(id) !== owner) return;
    // The report says what may be done; what does it stays here.
    const {controls:offered = [],...said} = next;
    const value = {version:1,...said,id,primary:false};
    if (offered.length) value.contexts = [...(value.contexts ?? []),controlsContext(id,offered)];
    value.label ??= definitionFor(value)?.fallback;
    if (!validate(value)) throw new TypeError('Invalid activity ' + value.schema);
    owner.playerRef = value.activityPlayerRef;
    delete value.activityPlayerRef;
    owner.controls = offered;
    const presented = isOverlay(value) && (!owner.value || !isOverlay(owner.value));
    owner.value = value;
    changed(presented ? id : null);
  }
  function dispose() {
    if (entries.get(id) !== owner) return;
    entries.delete(id);
    for (const child of entries.values()) {
      if (child.value.parentId === id) child.dispose();
    }
    changed();
  }
  owner.dispose = dispose;
  if (entries.has(id)) throw new Error('Duplicate activity ID');
  entries.set(id,owner);
  try { update(entry); } catch (error) { entries.delete(id); throw error; }
  return {update,dispose};
}

const controlsContext = (activityId,offered) => ({schema:'controls',version:1,payload:{activityId,
  items:offered.map(({id,label,confirm,available,saves,warning}) => ({id,label,...(confirm && {confirm}),...(available === false && {available}),...(saves && {saves}),...(warning && {warning}) }))}});

/** Does one of the controls an activity on this page offers now. A control's `run` may answer `{ ok: false, code, error }`, or `{ ok: true, note }`: words for whoever asked. */
export async function runActivityControl({activityId,action}) {
  const owner = entries.get(activityId);
  if (!owner) return {ok:false,code:'ACTIVITY_ENDED',error:'That is no longer on this screen'};
  const control = owner.controls.find(c => c.id === action);
  if (!control || control.available === false) return {ok:false,code:'CONTROL_UNAVAILABLE',error:'That cannot be done now'};
  const result = await control.run();
  return result?.ok === false ? result : {ok:true,...(typeof result?.note === 'string' && {note:result.note})};
}

export const ActivityParent = createContext(null);

export function useDeviceActivity(entry) {
  const [mount] = useState(mountId);
  const id = entry ? entry.id ?? mount : null;
  const ref = useRef();
  useEffect(() => {
    if (!id) return;
    const handle = registerActivity({...entry,id});
    ref.current = handle;
    return () => { handle.dispose(); ref.current = null; };
  },[id]);
  useEffect(() => { if (entry) ref.current?.update(entry); },[entry]);
}
