import { useLayoutEffect, useRef, useState } from 'react';
import { Menu } from '@mantine/core';
import { useViewOverlaysActive } from './AppFrame.jsx';
import { useDismissLayer } from './dismiss/useDismissLayer.js';

function focusFirstAction(dropdown) {
  if (!dropdown) return;
  const first = dropdown.querySelector('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])');
  (first ?? dropdown).focus({ preventScroll: true });
}

// A menu too tall for either side of its button slides over it, and one taller than the window
// scrolls; one too wide wraps its words: no entry is ever outside the window.
const IN_WINDOW = { flip: true, shift: { crossAxis: true, padding: 8 } };
const FITS = { maxHeight: 'calc(100dvh - 16px)', maxWidth: 'calc(100vw - 16px)', overflowY: 'auto' };
/** The same rule for a menu that cannot be an ActionMenu: one with a field in it keeps Mantine's own Tab order. */
export const MENU_IN_WINDOW = { middlewares: IN_WINDOW, styles: { dropdown: FITS } };

/** Enter a transient action menu and return to the trigger for Escape or Tab traversal. */
export function ActionMenu({ trigger, dropdownProps, children, disabled, ...positioning }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const enabled = useViewOverlaysActive() && !disabled;
  useLayoutEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);
  const dismiss = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };
  useDismissLayer(open && enabled, dismiss);

  function onMenuKeyDown(event) {
    if (event.defaultPrevented) return;
    if (event.key === 'Tab') {
      // Let the browser traverse from the trigger in its original document order.
      dismiss();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  }

  return (
    <Menu
      middlewares={IN_WINDOW}
      {...positioning}
      disabled={disabled}
      opened={open && enabled}
      onChange={next => setOpen(enabled && next)}
      closeOnEscape={false}
      trapFocus={false}
      transitionProps={{ duration: 0 }}
    >
      <Menu.Target ref={triggerRef}>{trigger}</Menu.Target>
      <Menu.Dropdown {...dropdownProps} style={{ ...FITS, ...dropdownProps?.style }} ref={focusFirstAction} onKeyDownCapture={onMenuKeyDown}>
        {children}
      </Menu.Dropdown>
    </Menu>
  );
}
