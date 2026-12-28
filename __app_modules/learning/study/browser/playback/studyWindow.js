import { watchlistPath } from '../schedule.js';

let pending;

function sameAccount(a, b) {
  return !!a?.owner && !!a.household && a.owner === b?.owner && a.household === b?.household;
}

// Never send a URL, a media payload or a credential to the child. It uses
// the current signed-in session to resolve this occurrence independently.
export function openStudyWindow({ listId, uid, version, medium }, scope, hooks = {}) {
  if (pending) return sameAccount(scope, pending.scope) ? pending.promise : Promise.resolve('failed');
  const { signal, beforeStart, onClose } = hooks;
  if (signal?.aborted || !sameAccount(scope, scope)) return Promise.resolve('failed');
  const origin = window.location.origin;
  const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
  let child;
  try {
    child = window.open('/study?mode=player', 'dayside-study-player', 'popup,width=780,height=760');
  } catch { return Promise.resolve('blocked'); }
  if (!child) return Promise.resolve('blocked');

  const promise = new Promise(resolve => {
    let phase = 'hello';
    const timer = setTimeout(() => finish('failed'), 5000);
    const abort = () => finish('failed');
    function finish(status) {
      clearTimeout(timer);
      window.removeEventListener('message', handle);
      signal?.removeEventListener('abort', abort);
      pending = null;
      if (status !== 'ready') child.close();
      else if (onClose) {
        const monitor = setInterval(() => {
          if (child.closed) release();
        }, 500);
        function release() {
          clearInterval(monitor);
          signal?.removeEventListener('abort', release);
          if (signal?.aborted) child.close();
          else onClose();
        }
        signal?.addEventListener('abort', release, { once: true });
      }
      resolve(status);
    }
    function handle({ source, origin: from, data }) {
      if (from !== origin || source !== child || !sameAccount(scope, data?.scope)) return;
      if (phase === 'hello' && data.type === 'study:hello') {
        phase = 'resolve';
        child.postMessage({ type: 'study:resolve', id, selection: { listId, uid, version, medium } }, origin);
      } else if (data.id === id) {
        if (data.type === 'study:failed') finish('failed');
        else if (phase === 'resolve' && data.type === 'study:ready') {
          phase = 'starting';
          beforeStart?.();
          child.postMessage({ type: 'study:start', id }, origin);
        } else if (phase === 'starting' && data.type === 'study:started') finish('ready');
      }
    }
    window.addEventListener('message', handle);
    signal?.addEventListener('abort', abort, { once: true });
  });
  pending = { scope, promise };
  return promise;
}

export async function resolveSelection({ listId, uid, medium, version }, request) {
  if (!/^[a-zA-Z0-9_-]+$/.test(listId) || !uid || !['watch', 'listen'].includes(medium)) return null;
  const name = encodeURIComponent(listId);
  if (version) {
    if (medium !== 'listen') return null;
    const schedule = await request(watchlistPath + '/' + name + '?medium=listen');
    const lesson = schedule.items.find(item => item.uid === uid);
    const edition = lesson?.editions.find(entry => entry.version === version && entry.playable);
    if (!edition || lesson.hold || lesson.waitUntil > schedule.today) return null;
    return { lesson, edition };
  }
  const url = '/api/v1/content/study/catalog/' + name;
  let cursor;
  const seen = new Set();
  do {
    seen.add(cursor);
    const page = await request(cursor ? url + '?cursor=' + encodeURIComponent(cursor) : url);
    const lesson = page.items.find(item => item.uid === uid);
    if (lesson) {
      if (!lesson.available || lesson.hold || lesson.waitUntil > page.today || !lesson.actions.includes(medium)) return null;
      return { lesson };
    }
    cursor = page.cursor;
  } while (cursor && !seen.has(cursor));
  return null;
}
