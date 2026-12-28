import { useContext, useEffect, useRef, useState } from 'react';
import { MantineContext, Popover } from '@mantine/core';
import { Link, useInRouterContext } from 'react-router-dom';
import { AppThemeVars } from '../AppThemeProvider.jsx';
import { useViewOverlaysActive } from '../AppFrame.jsx';
import { useDismissLayer } from '../dismiss/useDismissLayer.js';
import { handOffWordmark, useWordmarkHandoff } from './useWordmarkHandoff.js';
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

export function launcherColumns(count) {
  return count === 8 || count === 10 ? 2 : Math.ceil(Math.sqrt(count));
}

function AppBrand({ app, className, linkComponent: AppLink = Link, onBrandNavigate, onHome }) {
  const { home, switcher } = useAppLauncher(app);
  const theme = useContext(MantineContext);
  const vars = useContext(AppThemeVars);
  const active = useViewOverlaysActive();
  const [opened, setOpened] = useState(false);
  const trigger = useRef(null);
  const currentLink = useRef(null);
  const pointerType = useRef(null);
  const enabled = !!(theme && home && switcher.length && active);
  useWordmarkHandoff(trigger, enabled ? home : null);
  const columns = launcherColumns(switcher.length);

  useEffect(() => {
    if (!enabled) setOpened(false);
  }, [enabled]);
  useDismissLayer(opened && enabled, () => {
    setOpened(false);
    trigger.current?.focus({ preventScroll: true });
  });

  function navigate(event, href) {
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      onBrandNavigate?.(event, href);
      if (href === home && !event.defaultPrevented) onHome?.(event);
      if (href !== home && !event.defaultPrevented && !event.currentTarget.target) {
        handOffWordmark(event, trigger.current, href, pointerType.current);
      }
    }
    setOpened(false);
  }

  if (!enabled) return <span className={className}><Brand app={app} /></span>;

  // Keep the current link mounted across both clicks. Activating it also runs
  // app-specific link guards (including Admin's unsaved editor registry).
  return <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" width={columns * 104 + 16}
    middlewares={{ flip: true, shift: { padding: 8 }, size: { padding: 8 } }}
    keepMounted trapFocus={opened} returnFocus transitionProps={{ duration: 0 }}>
    <Popover.Target>
      <button type="button" ref={trigger} className={className} onClick={() => setOpened(value => !value)}
        onDoubleClick={() => currentLink.current?.click()}>
        <Brand app={app} />
      </button>
    </Popover.Target>
    <Popover.Dropdown className="ds-launcher" style={vars} aria-labelledby={null} aria-label="Dayside Station">
      <div className="ds-launcher__apps" onPointerDown={event => { pointerType.current = event.pointerType; }}
        style={{ '--launcher-columns': columns }}>
        {switcher.map(({ id, label, href, icon: Icon }) =>
          <AppLink key={id} to={href} ref={href === home ? currentLink : undefined}
            aria-current={href === home ? 'page' : undefined} onClick={event => navigate(event, href)}>
            <Icon size={20} aria-hidden="true" />{label}
          </AppLink>)}
      </div>
    </Popover.Dropdown>
  </Popover>;
}
