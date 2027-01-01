import { ListShape } from '../ui/LoadingLayouts.jsx';
import { createContext, Suspense, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import ProfileAvatar from './ProfileAvatar.jsx';
import { AppThemeProvider, Button, LoadingState, Sheet } from '@/lib/ui';
import './identity.scss';

// The browser composition supplies the lesson controls. A kiosk without
// that integration has no assignment destination.
export const AssignmentContext = createContext(null);

// Set where nobody signs in: `watch(host, learner, onCount)` says how many
// lessons the picked learner has, and returns how to stop asking.
export const AssignmentWatchContext = createContext(null);

/** `learner` is the picked profile. A screen several people share gives `learners` (`{id, name}`) instead: whoever has a lesson is asked for. */
export function AssignmentLauncher({ host, learner, learners, ...button }) {
  const Panel = useContext(AssignmentContext);
  const watch = useContext(AssignmentWatchContext);
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState(null);
  const asked = (learners ? learners.map(person => person.id) : [learner]).filter(Boolean).join('\n');
  useEffect(() => {
    if (!watch || !asked || open) return undefined;
    const stops = asked.split('\n').map(id => watch(host, id, count =>
      setFound(now => (now.includes(id) === count > 0 ? now : count > 0 ? [...now, id] : now.filter(other => other !== id)))));
    return () => stops.forEach(stop => stop());
  }, [watch, host, asked, open]);
  const waiting = asked.split('\n').filter(id => found.includes(id));
  const chosen = learners ? picked ?? (waiting.length === 1 ? waiting[0] : null) : learner;
  const close = () => { setOpen(false); setPicked(null); };
  // A picked profile gets a button only when there is a lesson behind it.
  if (!Panel || (watch && !open && !waiting.length)) return null;
  return <>
    <Button variant="secondary" {...button} onClick={() => setOpen(true)}>My assignments</Button>
    {open && createPortal(<AppThemeProvider style={{ minHeight: 0 }}>
      <Sheet open placement="fullscreen" title="My assignments" onClose={close}>
        {/* The full-screen sheet is an edge-to-edge stage: it neither pads nor scrolls its content. */}
        <div className="assignment-sheet">
          {watch && !chosen ? <div role="group" aria-label="Whose assignments?" className="assignment-people">{learners.filter(person => waiting.includes(person.id)).map(person =>
            <Button key={person.id} variant="secondary" onClick={() => setPicked(person.id)}><ProfileAvatar id={person.id} name="" /> {person.name}</Button>)}</div> : <Suspense fallback={<LoadingState componentId="AssignmentLauncher" regionId="list"
              placeholder={AssignmentLauncherListShape} waitType="code" label="My assignments" text="Loading assignments…" />}>
            <Panel host={host} {...(watch && { learner: chosen })} />
          </Suspense>}
        </div>
      </Sheet>
    </AppThemeProvider>, document.body)}
  </>;
}

function AssignmentLauncherListShape() {
  return <ListShape count={4} icon="avatar" detail />;
}
