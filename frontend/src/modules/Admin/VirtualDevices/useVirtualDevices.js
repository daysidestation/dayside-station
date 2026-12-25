import { useCallback, useEffect, useState } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { createAppLogger } from '../../../lib/ui/createAppLogger.js';

export const PATH = 'api/v1/admin/virtual-devices';
/** How the name of every window begins that the Director opens for a scene. */
export const SCENE_WINDOW = 'scene-';
const READ_EVERY_MS = 2000;
const NAME_KEY = 'virtual-devices-visitor';
const logger = createAppLogger('admin-virtual-devices');

/** A name this tab makes up for itself, so that "yours" can be told from "somebody else's". */
export function visitorName() {
  try {
    const made = sessionStorage.getItem(NAME_KEY) ?? Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem(NAME_KEY, made);
    return made;
  } catch { return null; }
}

/** The household's virtual devices, read again and again while somebody looks at them. */
export function useVirtualDevices() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const read = useCallback(async (isCurrent, signal) => {
    try {
      const next = await DaysideAPI(`${PATH}/state`, {}, 'GET', { signal });
      if (isCurrent()) { setState(next); setError(null); }
    } catch (failure) { if (isCurrent()) setError(failure); }
  }, []);
  const onTimeout = useCallback(() => setError({ transient: true }), []);
  const { reload, poll, cancel } = useRefreshableRead(read, { timeoutMs: 8000, onTimeout });
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const timer = setInterval(() => { void poll(); }, READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [poll]);

  const ask = useCallback(async (what, body) => {
    try {
      const next = await DaysideAPI(`${PATH}/${what}`, { ...body, visitor: visitorName() }, 'POST');
      cancel(); // a read that began before this answer would show the time before it
      setState(next); setError(null); setRefusal(null);
      return true;
    } catch (failure) {
      logger.warn('virtual_devices.refused', { what, device: body.device, code: failure.body?.code, status: failure.status });
      setRefusal(failure.body?.error ?? 'The station did not answer. Try again.');
      return false;
    }
  }, [cancel]);
  return {
    state, error, refusal, reload,
    dismiss: useCallback(() => setRefusal(null), []),
    run: useCallback((body) => ask('run', body), [ask]),
    next: useCallback((run, cue) => ask('next', { run, cue }), [ask]),
    stop: useCallback((run) => ask('stop', run ? { run } : {}), [ask]),
    setFault: useCallback((device, fault) => ask('fault', { device, fault }), [ask]),
  };
}
