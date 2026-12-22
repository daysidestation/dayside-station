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
    const value = {version:1,...next,id,primary:false};
    value.label ??= definitionFor(value)?.fallback;
    if (!validate(value)) throw new TypeError('Invalid activity ' + value.schema);
    owner.playerRef = value.activityPlayerRef;
    delete value.activityPlayerRef;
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
