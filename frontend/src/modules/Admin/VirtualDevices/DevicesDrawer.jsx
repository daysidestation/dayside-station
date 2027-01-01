import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ActionIcon } from '@mantine/core';
import { IconDeviceRemote } from '@tabler/icons-react';
import { useHotkey } from '../../../lib/hooks/useHotkey.js';
import { isKioskEnv } from '../../../lib/kioskEnv.js';
import { Button } from '../../../lib/ui/Button.jsx';
import { UiIcon } from '../../../lib/ui/UiIcon.jsx';
import { ErrorState, LoadingState } from '../../../lib/ui/states.jsx';
import { DeviceControls } from './DeviceControls.jsx';
import { SCENE_WINDOW, useVirtualDevices } from './useVirtualDevices.js';

/** Where the app on the page is used, so that the drawer opens on the devices it listens to. */
const APP_AT = [[/^\/fitness/, 'Fitness'], [/^\/piano/, 'Piano'], [/^\/(app\/)?school/, 'School'], [/^\/health/, 'Health'], [/^\/app\/bank/, 'Bank'], [/^\/screen/, 'TV']];
const NOT_HERE = /^\/(admin\/virtual-devices|setup|invite|pair)(\/|$)/;

/**
 * One small button at the edge of every app, and beside the app, never over a
 * dimmed page, the devices it reacts to. Our own displays show neither, and nor
 * do the windows of a scene, because those are filmed.
 */
export default function DevicesDrawer() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  if (isKioskEnv() || window.name?.startsWith(SCENE_WINDOW) || NOT_HERE.test(pathname)) return null;
  const close = () => { setOpen(false); setTimeout(() => button.current?.focus(), 0); };
  if (open) return <Drawer pathname={pathname} onClose={close} />;
  return (
    <Button bare ref={button} className="vd-open" onClick={() => setOpen(true)} aria-label="Devices: make the house's devices do something">
      <IconDeviceRemote size={18} aria-hidden="true" /><span>Devices</span>
    </Button>
  );
}

function Drawer({ pathname, onClose }) {
  const control = useVirtualDevices();
  const { state, error, reload } = control;
  const panel = useRef(null);
  useEffect(() => { panel.current?.focus(); }, []);
  // Escape belongs to the app unless the visitor is in here.
  useHotkey('escape', () => { if (!panel.current?.contains(document.activeElement)) return false; onClose(); return true; });
  const app = APP_AT.find(([at]) => at.test(pathname))?.[1];
  const signedOut = [401, 403].includes(error?.status);
  return (
    <aside ref={panel} className="vd-drawer" aria-label="Devices" tabIndex={-1}>
      <header>
        <h1>Virtual devices</h1>
        <ActionIcon className="ds-touch-target" variant="subtle" onClick={onClose} aria-label="Close"><UiIcon name="close" /></ActionIcon>
      </header>
      {signedOut ? <p>Only somebody who runs the household can use its devices. <a href="/admin/virtual-devices">Sign in as an administrator</a>, then come back.</p>
        : state ? <DeviceControls control={control} first={state.devices.find(({ apps }) => apps.includes(app))?.place ?? null} />
          : error ? <ErrorState label="The devices" error={error} onRetry={reload} /> : <LoadingState componentId="Drawer" regionId="list"
            placeholder={DrawerListShape} label="the devices" />}
    </aside>
  );
}

function DrawerListShape() {
  return <ListShape count={3} icon="screen" detail trailing />;
}
