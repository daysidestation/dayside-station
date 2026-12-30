import { createContext, Suspense, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppThemeProvider, Button, LoadingState, Sheet } from '@/lib/ui';
import './identity.scss';

// The browser composition supplies the lesson controls. A kiosk without
// that integration has no assignment destination.
export const AssignmentContext = createContext(null);

// Set where nobody signs in: `watch(host, learner, onCount)` says how many
// lessons the picked learner has, and returns how to stop asking.
export const AssignmentWatchContext = createContext(null);

export function AssignmentLauncher({ host, learner, ...button }) {
  const Panel = useContext(AssignmentContext);
  const watch = useContext(AssignmentWatchContext);
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState(null);
  useEffect(() => {
    if (!watch || !learner || open) return undefined;
    return watch(host, learner, count => setFound(count > 0 ? learner : null));
  }, [watch, host, learner, open]);
  // A picked profile gets a button only when there is a lesson behind it.
  if (!Panel || (watch && !open && (!learner || found !== learner))) return null;
  return <>
    <Button variant="secondary" {...button} onClick={() => setOpen(true)}>My assignments</Button>
    {open && createPortal(<AppThemeProvider style={{ minHeight: 0 }}>
      <Sheet open placement="fullscreen" title="My assignments" onClose={() => setOpen(false)}>
        {/* The full-screen sheet is an edge-to-edge stage: it neither pads nor scrolls its content. */}
        <div className="assignment-sheet">
          <Suspense fallback={<LoadingState label="My assignments" text="Loading assignments…" />}>
            <Panel host={host} {...(watch && { learner })} />
          </Suspense>
        </div>
      </Sheet>
    </AppThemeProvider>, document.body)}
  </>;
}
