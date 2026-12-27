import React, { useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Loader } from '@mantine/core';
import { AppFrame } from '../../lib/ui/AppFrame.jsx';
import { useCompactViewport } from '../../lib/ui/useCompactViewport.js';
import { DismissStackProvider } from '../../lib/ui/dismiss/DismissStackProvider.jsx';
import { keepTabInPanel } from '../../lib/ui/dismiss/useDialogFocus.js';
import { PublicAuthContext } from '../Auth/PublicAuthContext.jsx';
import AdminNav from './AdminNav.jsx';
import AdminHeader from './AdminHeader.jsx';
import { useDemoStation } from './Director/useDemoStation.js';
import { UnsavedGuardProvider } from './shared/UnsavedGuardContext.jsx';
import { BreadcrumbLabelsProvider } from './shared/breadcrumbLabels.jsx';
import './Admin.scss';

// Every page of Access stands in one frame of its own, which stays while its pages change: it is where a late save is told.
const areaOf = pathname => /^\/admin\/access(?=\/|$)/i.exec(pathname)?.[0].toLowerCase() ?? pathname;

function AdminLayout() {
  const { key, pathname } = useLocation();
  const held = Boolean(useContext(PublicAuthContext)?.pending);
  const compact = useCompactViewport();
  const demoStation = useDemoStation();
  const [openAt, setOpenAt] = useState(null);
  const opened = compact && openAt === key;
  const opener = useRef(null);
  const content = useRef(null);
  const main = useRef(null);
  const dismiss = useCallback(() => {
    setOpenAt(null);
    opener.current?.focus();
  }, []);

  // A new page starts at its top, also where the main area stays.
  useLayoutEffect(() => { if (main.current) main.current.scrollTop = 0; }, [pathname]);

  useLayoutEffect(() => {
    if (openAt === null || opened) return;
    // A destination change hides the compact links, including the focused link.
    if (compact && key !== openAt) content.current?.focus({ preventScroll: true });
    setOpenAt(null);
  }, [compact, key, openAt, opened]);

  return (
    <DismissStackProvider>
      <UnsavedGuardProvider>
        <BreadcrumbLabelsProvider>
          <AppFrame
            className={opened ? 'admin-layout admin-layout--menu-open' : 'admin-layout'}
            onKeyDown={opened ? keepTabInPanel : undefined}
            header={<AdminHeader opened={opened} opener={opener} toggle={() => opened ? dismiss() : setOpenAt(key)} />}
            navigation={<AdminNav opened={opened} onDismiss={dismiss} demoStation={demoStation} />}
            mainRef={main}
            mainKey={areaOf(pathname)}
          >
            {held && <Loader className="admin-held" size="xs" role="status" aria-label="Opening the page" />}
            <div className="admin-content" ref={content} tabIndex={-1} inert={held ? '' : undefined}><Outlet /></div>
          </AppFrame>
        </BreadcrumbLabelsProvider>
      </UnsavedGuardProvider>
    </DismissStackProvider>
  );
}

export default AdminLayout;
