// One instance per producer and event. The first observation stands alone.
// Later windows retain the latest payload and count only unpublished samples.
export function createObservationLog(emit) {
  let deadline = null;
  let timer = null;
  let latest;
  let count = 0;
  let min;
  let max;

  function publish() {
    timer = null;
    const data = { ...latest, count };
    if (min !== undefined) Object.assign(data, { min, max });
    latest = min = max = undefined;
    count = 0;
    deadline = Date.now() + 30000;
    emit(data);
  }

  return {
    observe(payload, fps) {
      latest = payload;
      count++;
      if (Number.isFinite(fps)) {
        min = Math.min(min ?? fps, fps);
        max = Math.max(max ?? fps, fps);
      }
      if (timer !== null) return;
      if (deadline === null || Date.now() >= deadline) publish();
      else timer = setTimeout(publish, deadline - Date.now());
    },
    reset() {
      if (timer !== null) clearTimeout(timer);
      if (count) publish();
      deadline = null;
    }
  };
}
