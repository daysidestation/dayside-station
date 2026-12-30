import { useContext, useLayoutEffect, useRef } from 'react';
import { DismissContext } from './DismissStackProvider.jsx';

/**
 * Register a layer for one open visit. Pass `managed: true` when it handles
 * Escape itself. Use `isActive` when a persistent portal opens independently.
 * Browser Back closes the top layer too where the app's navigation asks the stack: `onDismiss` and `isActive` then get
 * the `popstate` event. Pass `ownsHistoryEntry: true` when opening the layer pushed a history entry that Back uses up.
 * Returns whether the shared stack handles this open visit.
 */
export function useDismissLayer(open, onDismiss, { managed = false, isActive, ownsHistoryEntry = false } = {}) {
  const register = useContext(DismissContext)?.register;
  const callbacks = useRef({ onDismiss, managed, isActive, ownsHistoryEntry });
  useLayoutEffect(() => {
    callbacks.current = { onDismiss, managed, isActive, ownsHistoryEntry };
  }, [onDismiss, managed, isActive, ownsHistoryEntry]);
  useLayoutEffect(() => {
    if (!open || !register) return undefined;
    return register(callbacks);
  }, [open, register]);
  return Boolean(open && register);
}
