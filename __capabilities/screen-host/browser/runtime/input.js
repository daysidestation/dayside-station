// Subscribe through the host's existing action stream, preserving capture semantics.
export function bindInput(scope, active, subscribe, handle) {
  if (scope.signal.aborted) return () => {};
  return scope.own(subscribe((...args) => {
    if (scope.signal.aborted || active() !== scope) return false;
    return handle(...args);
  }));
}
