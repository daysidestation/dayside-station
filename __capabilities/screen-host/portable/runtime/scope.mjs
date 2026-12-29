export function createScope(onExit) {
  const controller = new AbortController();
  const { signal } = controller;
  const disposers = new Set();
  let registration;
  let pending;

  function own(stop) {
    function dispose() {
      if (!disposers.delete(dispose)) return;
      try {
        stop();
      } catch (error) {
        // Let the host observe cleanup failures without interrupting the drain.
        signal.dispatchEvent(new CustomEvent('disposeerror', { detail: error }));
      }
    }
    disposers.add(dispose);
    if (signal.aborted) dispose();
    return dispose;
  }

  function invalidate() {
    pending?.resolve('stale');
    pending = undefined;
    registration = undefined;
  }

  function guard(check) {
    if (signal.aborted) return () => {};
    invalidate();
    const revision = { check };
    registration = revision;
    return () => {
      if (registration === revision) invalidate();
    };
  }

  function revoke() {
    if (signal.aborted) return;
    invalidate();
    controller.abort();
    for (const dispose of [...disposers].reverse()) dispose();
  }

  async function finish(attempt, result) {
    let allowed = true;
    if (registration) {
      try {
        allowed = (await registration.check()).allow === true;
      } catch {
        allowed = false;
      }
    }
    if (pending !== attempt) return 'stale';
    pending = undefined;
    if (!allowed) return 'blocked';
    revoke();
    onExit(result);
    return 'closed';
  }

  function close(result) {
    if (signal.aborted) return Promise.resolve('stale');
    if (pending) return pending.promise;
    // Publish the attempt before calling a guard that may itself request close.
    const attempt = {};
    attempt.promise = new Promise((resolve, reject) => {
      attempt.resolve = resolve;
      attempt.reject = reject;
    });
    pending = attempt;
    finish(attempt, result).then(attempt.resolve, attempt.reject);
    return attempt.promise;
  }

  return { signal, own, guard, close, revoke };
}
