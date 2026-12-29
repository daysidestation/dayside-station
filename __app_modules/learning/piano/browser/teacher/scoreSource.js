import { useEffect, useState } from 'react';

const path = '/api/v1/instruct/scores';

export function useScoreSource(id, refresh = 0) {
  const [request, set] = useState(null);
  useEffect(() => {
    if (id === null) return;
    const controller = new AbortController();
    const options = { signal: controller.signal, credentials: 'same-origin', cache: 'no-store' };
    fetch(path + (id ? '?' + new URLSearchParams({ id }) : ''), options).then(async response => {
      if (!response.ok) throw new Error([401, 403].includes(response.status) ? 'Score access denied.' : 'Scores unavailable.');
      const data = await response.json();
      if (!controller.signal.aborted) set({ id, refresh, data });
    }).catch(error => {
      if (!controller.signal.aborted) set({ id, refresh, error: error.message });
    });
    return () => controller.abort();
  }, [id, refresh]);
  return request && request.id === id && request.refresh === refresh ? request : {};
}

export async function uploadLessonScore({ file, folder, filename }) {
  const body = new FormData();
  body.append('file', file);
  body.append('folder', folder);
  if (filename) body.append('filename', filename);
  const response = await fetch(path, { method: 'POST', body, credentials: 'same-origin', cache: 'no-store' });
  const result = await response.json();
  return response.ok ? { ok: true, result } : { ok: false, code: result.error, status: response.status };
}
