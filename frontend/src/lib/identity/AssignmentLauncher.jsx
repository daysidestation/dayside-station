import { createContext, Suspense, useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppThemeProvider, Button, LoadingState, Sheet } from '@/lib/ui';
import './identity.scss';

// The browser composition supplies the lesson controls. A kiosk without
// that integration has no assignment destination.
export const AssignmentContext = createContext(null);

export function AssignmentLauncher({ host, ...button }) {
  const Panel = useContext(AssignmentContext);
  const [open, setOpen] = useState(false);
  if (!Panel) return null;
  return <>
    <Button variant="secondary" {...button} onClick={() => setOpen(true)}>My assignments</Button>
    {open && createPortal(<AppThemeProvider style={{ minHeight: 0 }}>
      <Sheet open placement="fullscreen" title="My assignments" onClose={() => setOpen(false)}>
        {/* The full-screen sheet is an edge-to-edge stage: it neither pads nor scrolls its content. */}
        <div className="assignment-sheet">
          <Suspense fallback={<LoadingState label="My assignments" text="Loading assignments…" />}>
            <Panel host={host} />
          </Suspense>
        </div>
      </Sheet>
    </AppThemeProvider>, document.body)}
  </>;
}
