// Return a cancellation function so callers need no knowledge of Node timer handles.
export function scheduleTimeout(callback, delayMs) {
  const timer = setTimeout(callback, delayMs);
  timer.unref?.();
  return () => clearTimeout(timer);
}
