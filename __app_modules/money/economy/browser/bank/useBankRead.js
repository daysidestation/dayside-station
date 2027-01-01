import { useCallback, useEffect, useState } from 'react';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';

export const denied = error => error?.code === 'NOT_PARENT' || [401, 403].includes(error?.status);

// The memoized reader identifies one account, proof or preview. A different
// reader cannot see its predecessor's answer, even before effect cleanup.
export function useBankRead(read, delay = 0) {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState(null);
  const reload = useCallback(() => setAttempt(n => n + 1), []);
  useEffect(() => {
    if (!read) return;
    let active = true;
    const run = async () => {
      const result = await read();
      if (!active) return;
      setAnswer(previous => ({
        read, attempt,
        data: result.ok ? result.value : previous?.read === read && !denied(result) ? previous.data : null,
        error: result.ok ? null : result,
      }));
    };
    const timer = delay ? setTimeout(run, delay) : undefined;
    if (!timer) run();
    return () => { active = false; clearTimeout(timer); };
  }, [read, attempt, delay]);

  const current = answer?.read === read ? answer : null;
  const data = current?.data;
  const loading = !!read && current?.attempt !== attempt;
  const error = loading ? null : current?.error;
  return { data, error, loading, reload, outcome: dataOutcome({ data, loading, error }) };
}
