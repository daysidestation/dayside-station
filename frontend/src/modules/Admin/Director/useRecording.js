import { useCallback, useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';

const OPERATOR = 'api/v1/admin/recording';
const CONTROL = 'api/v1/recording/control';
const TAKE_MS = 2000;
const IDLE_MS = 5000;
/** A take is interrupted two minutes after its last renewal. */
const RENEW_MS = 30_000;
const LIVE = new Set(['preparing', 'armed', 'recording']);
export const isLive = take => LIVE.has(take?.state);

/** The answer, or an error with only the status and the station's own code: never what was sent. */
async function ask(path, options) {
  const response = await daysideApiResponse(path, options);
  const body = await response.json().catch(() => null);
  if (response.ok) return body;
  throw Object.assign(new Error('Refused'), { status: response.status, code: body?.code, receivers: body?.receivers });
}

export const send = (action, data = {}) => ask(`${OPERATOR}/${action}`, { method: 'POST', data });

/** Play and pause go with the take's own controller token, not with the person's sign-in. */
export const press = (token, data) => ask(CONTROL, { method: 'POST', data, headers: { Authorization: `Bearer ${token}` } });

/**
 * What the station says about recording, read again and again.
 * `absent`: it is not set up, or not for this person, and nothing is shown.
 * `closed`: it is set up and refuses this person or is not running.
 */
export function useRecording(paused) {
  const [seen, setSeen] = useState(null);
  const [trouble, setTrouble] = useState(null);
  const known = useRef(false);

  const read = useCallback(async (isCurrent, signal) => {
    const asked = performance.now();
    try {
      const data = await ask(`${OPERATOR}/overview`, { signal });
      if (!isCurrent()) return undefined;
      known.current = true;
      setSeen({ data, asked, at: performance.now() });
      setTrouble(null);
      return data;
    } catch (error) {
      if (!isCurrent()) return undefined;
      if (error.code === 'recording_unavailable') setTrouble('closed');
      else if (known.current) setTrouble('away');
      else if ([401, 403, 404].includes(error.status)) setTrouble('absent');
      return undefined;
    }
  }, []);
  const onTimeout = useCallback(() => { if (known.current) setTrouble('away'); }, []);
  const { reload, poll } = useRefreshableRead(read, { timeoutMs: 8000, onTimeout });

  const take = seen?.data.take ?? null;
  const absent = trouble === 'absent';
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (absent) return undefined;
    const timer = setInterval(() => { void poll(); }, take ? TAKE_MS : IDLE_MS);
    return () => clearInterval(timer);
  }, [poll, absent, Boolean(take)]);

  // Any open page keeps the take alive, also after a reload.
  const live = isLive(take);
  const { takeId, generation } = take ?? {};
  useEffect(() => {
    if (!live) return undefined;
    const renew = () => { if (!paused.current) send('renew', { generation, takeId }).catch(() => {}); };
    renew();
    const timer = setInterval(renew, RENEW_MS);
    return () => clearInterval(timer);
  }, [live, takeId, generation, paused]);

  return { data: seen?.data ?? null, at: seen?.at, asked: seen?.asked, trouble, reload };
}
