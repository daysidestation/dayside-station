import { useEffect, useRef } from 'react';
import { Menu } from '@mantine/core';
import { Kbd } from './Kbd.jsx';
import { MENU_IN_WINDOW } from './ActionMenu.jsx';
import { useDismissLayer } from './dismiss/useDismissLayer.js';
import './ds.scss';

/**
 * A right-click menu at the pointer. The owner keeps where it is open (`at`: { x, y } in viewport
 * pixels, or null when shut) and closes it in `onClose`; a right-click handler only has to record
 * `{ x: e.clientX, y: e.clientY }` and call `preventDefault()`.
 *
 * `items` is a list of `{ label, onSelect, disabled?, danger?, keys? }` (keys: the item's shortcut,
 * shown as Kbd), `'divider'` between runs, and an optional `{ title }` naming what the menu is for.
 * A menu with entries of its own form gives them as `children` in place of `items` and closes itself; what it needs
 * to be placed again for goes in `positionDependencies`.
 *
 * Choosing an item closes the menu before its action runs. Escape and a click elsewhere close it,
 * and focus starts on the first enabled item so the arrows walk the list.
 */
export function ContextMenu({ at, onClose, items = [], label = 'Actions', children = null, dropdownProps, positionDependencies }) {
  const open = Boolean(at);
  const dropRef = useRef(null);
  useDismissLayer(open, onClose, { managed: true }); // Mantine's Menu handles Escape itself
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      dropRef.current?.querySelector('[role="menuitem"]:not(:disabled):not([data-disabled])')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [open, at?.x, at?.y]);
  // Tab leaves the menu. Heard here, because Mantine puts its own key handlers in place of the dropdown's.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Tab' || !dropRef.current?.contains(event.target)) return;
      event.preventDefault();
      close.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);
  return (
    <Menu opened={open} onChange={(next) => { if (!next) onClose(); }} position="bottom-start" offset={2} withinPortal
      {...MENU_IN_WINDOW} positionDependencies={positionDependencies}
      closeOnEscape trapFocus={false} transitionProps={{ duration: 0 }}>
      <Menu.Target>
        <span className="ds-context-menu__anchor" aria-hidden="true" style={open ? { left: at.x, top: at.y } : undefined} />
      </Menu.Target>
      <Menu.Dropdown ref={dropRef} aria-label={label} {...dropdownProps} className={`ds-context-menu ${dropdownProps?.className ?? ''}`.trim()}>
        {children ?? items.map((it, i) => {
          if (it === 'divider') return <Menu.Divider key={`d${i}`} />;
          if (it.title) return <Menu.Label key={`t${i}`}>{it.title}</Menu.Label>;
          return (
            <Menu.Item key={it.label} disabled={it.disabled} color={it.danger ? 'red' : undefined}
              rightSection={it.keys ? <Kbd keys={it.keys} /> : null}
              onClick={() => { onClose(); it.onSelect?.(); }}>
              {it.label}
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}

export default ContextMenu;
