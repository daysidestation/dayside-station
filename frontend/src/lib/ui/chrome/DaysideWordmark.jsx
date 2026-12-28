import { useContext, useEffect, useId, useRef, useState } from 'react';
import { MantineContext, Popover } from '@mantine/core';
import { Link, useInRouterContext } from 'react-router-dom';
import { useViewOverlaysActive } from '../AppFrame.jsx';
import { useDismissLayer } from '../dismiss/useDismissLayer.js';
import { useAppLauncher } from './useAppLauncher.js';

function Brand({ app }) {
  return <><img draggable={false} src="/icon.svg" alt="" width="27" height="27" /><span>Dayside <strong>{app}</strong></span></>;
}

export function DaysideWordmark({ app, className, ...props }) {
  const classes = ['ds-wordmark', className].filter(Boolean).join(' ');
  return useInRouterContext()
    ? <AppBrand {...props} app={app} className={classes} />
    : <span className={classes}><Brand app={app} /></span>;
}

function AppBrand({ app, className, linkComponent: AppLink = Link, onBrandNavigate, onHome }) {
  const { home, apps } = useAppLauncher(app);
  const theme = useContext(MantineContext);
  const active = useViewOverlaysActive();
  const [opened, setOpened] = useState(false);
  const titleId = useId();
  const trigger = useRef(null);
  const press = useRef(null);
  const suppressClick = useRef(false);
  const enabled = !!(theme && home && apps.length && active);

  function cancelPress() {
    clearTimeout(press.current?.timer);
    press.current = null;
  }
  useEffect(() => {
    if (!enabled) setOpened(false);
    return cancelPress;
  }, [enabled]);
  function dismiss() {
    setOpened(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useDismissLayer(opened && enabled, dismiss);

  function open(event) {
    event?.preventDefault();
    if (press.current) suppressClick.current = true;
    cancelPress();
    trigger.current?.focus({ preventScroll: true });
    setOpened(true);
  }
  function startPress(event) {
    cancelPress();
    suppressClick.current = false;
    if (event.pointerType !== 'touch' || event.isPrimary === false) return;
    press.current = {
      x: event.clientX, y: event.clientY,
      timer: setTimeout(open, 500),
    };
  }
  function checkMotion(event) {
    const start = press.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancelPress();
  }
  function navigate(event, href) {
    if (href === home && suppressClick.current) {
      suppressClick.current = false;
      event.preventDefault();
      return;
    }
    setOpened(false);
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      onBrandNavigate?.(event, href);
      if (href === home && !event.defaultPrevented) onHome?.(event);
    }
  }

  if (!home) return <span className={className}><Brand app={app} /></span>;
  const link = <AppLink ref={trigger} to={home} className={className} draggable={false} onClick={event => navigate(event, home)}
    {...enabled && {
      title: 'Right-click or hold for Dayside Station apps',
      'aria-keyshortcuts': 'Shift+F10 ContextMenu',
      onContextMenu: open,
      onKeyDown(event) {
        suppressClick.current = false;
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) open(event);
      },
      onPointerDown: startPress, onPointerMove: checkMotion, onPointerUp: cancelPress,
      onPointerCancel: cancelPress, onPointerLeave: cancelPress,
    }}><Brand app={app} /></AppLink>;
  if (!enabled) return link;

  return <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" width={320}
    middlewares={{ flip: true, shift: { crossAxis: true, padding: 8 } }}
    trapFocus returnFocus transitionProps={{ duration: 0 }}>
    <Popover.Target>{link}</Popover.Target>
    <Popover.Dropdown className="ds-launcher" aria-labelledby={titleId}>
      <div id={titleId} className="ds-wordmark"><Brand app="Station" /></div>
      <div className="ds-launcher__apps">
        {apps.map(({ id, label, href, icon: Icon }) =>
          <AppLink key={id} to={href} onClick={event => navigate(event, href)}>
            <Icon size={20} aria-hidden="true" />{label}
          </AppLink>)}
      </div>
    </Popover.Dropdown>
  </Popover>;
}
