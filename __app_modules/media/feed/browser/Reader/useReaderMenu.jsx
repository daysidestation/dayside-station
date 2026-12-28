import { useState } from 'react';
import { ContextMenu } from '@/lib/ui/ContextMenu.jsx';

export function useReaderMenu() {
  const [menu, setMenu] = useState(null);
  function open(event, items) {
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.target.closest('button') || event.currentTarget.querySelector('button');
    const rect = trigger.getBoundingClientRect();
    const pointer = event.type === 'contextmenu' && (event.clientX || event.clientY);
    const at = pointer ? { x: event.clientX, y: event.clientY } : { x: rect.left, y: rect.bottom };
    setMenu({ trigger, at, items });
  }
  function bind(items) {
    return {
      onContextMenu: event => open(event, items),
      onKeyDown: event => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) open(event, items);
      },
    };
  }
  function close() {
    setMenu(null);
    menu.trigger.focus({ preventScroll: true });
  }
  return { bind, open, popup: menu && <ContextMenu at={menu.at} items={menu.items} onClose={close} /> };
}
