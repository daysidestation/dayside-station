// Subscribe through the host's existing action stream, preserving capture semantics.
export function bindInput(scope, active, subscribe, handle) {
  if (scope.signal.aborted) return () => {};
  return scope.own(subscribe((...args) => {
    if (scope.signal.aborted || active() !== scope) return false;
    return handle(...args);
  }));
}

// Document listeners (including Weekly Review's nested views) normally see
// Escape before the window adapter. Keep the translated key off that adapter.
export function offerBack() {
  const event = new KeyboardEvent('keydown', {key:'Escape', cancelable:true});
  event.__gamepadSynthetic = true;
  return !document.dispatchEvent(event);
}
