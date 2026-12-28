import { bindInputTrace } from './inputTrace.js';
import { emitTap } from '../input/adapters/TouchAdapter.js';
import { createInputManager } from '../input/InputManager.js';
import { isEditableTarget } from '../input/adapters/KeyboardAdapter.js';

function acceptsKey(root, event) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.__gamepadSynthetic) return false;
  const doc = root.ownerDocument;
  const target = [doc, doc.defaultView, doc.body, doc.documentElement].includes(event.target)
    ? doc.activeElement : event.target;
  if (target && target !== doc.body && target !== doc.documentElement && !root.contains(target)) return false;
  if (isEditableTarget(target) || target?.closest?.('[contenteditable]:not([contenteditable="false"])')) return false;
  // Native controls will activate themselves on Enter or Space.
  if (event.key === 'Enter' || event.key === ' ') {
    if (event.repeat || target?.closest?.('button, a[href], summary, [role="button"]')) return false;
  }
  return true;
}

export function attachStationInput(root, bus, input, trace) {
  const manager = createInputManager(bus, input, event => acceptsKey(root, event));
  const unbind = bindInputTrace(bus, trace);
  if (input?.gestures?.tap !== 'select') {
    return { ...manager, destroy() { unbind(); manager.destroy(); } };
  }

  // Only the bare background opts in. Let the browser produce the click
  // after pointerup so a compatibility click cannot activate a second view.
  let pointerType;
  let pending = null;
  let tapped = false;
  function down(event) {
    tapped = false;
    pointerType = event.pointerType;
    pending = event.target === root && !event.defaultPrevented && event.button === 0 && event.isPrimary
      ? event.pointerId : null;
  }
  function up(event) {
    tapped = pending !== null && event.pointerId === pending && event.target === root && !event.defaultPrevented;
    pending = null;
  }
  function cancel() {
    pending = null;
    tapped = false;
  }
  function click(event) {
    const activate = tapped && event.target === root && !event.defaultPrevented;
    cancel();
    if (activate) emitTap(bus, pointerType);
  }
  const listeners = { pointerdown: down, pointerup: up, pointercancel: cancel, click };
  for (const [name, fn] of Object.entries(listeners)) root.addEventListener(name, fn);
  return {
    ...manager,
    destroy() {
      for (const [name, fn] of Object.entries(listeners)) root.removeEventListener(name, fn);
      unbind();
      manager.destroy();
    },
  };
}
