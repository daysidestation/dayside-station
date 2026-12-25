import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePianoKioskConfig } from './PianoConfig.jsx';
import { usePianoUser } from './PianoUserContext.jsx';
import { useApproverUnlock } from './ApproverUnlockContext.jsx';

/**
 * An approver-locked area as a route element: an approver profile's Games. Wrapping
 * the route (not the tile) covers every way in: the tile, a home shortcut, a
 * deep link or launch command, a reload inside a game, and choosing a parent
 * while already in it. Locked, the area is not mounted and the approver pad asks;
 * Cancel goes home. Anyone the area does not lock (a child: schoolwork decides
 * their Games) passes straight through. Outside the kiosk's provider it passes.
 */
export default function ApproverAreaGate({ area = 'games', children }) {
  const unlocks = useApproverUnlock();
  const { currentUser } = usePianoUser();
  const { basePath } = usePianoKioskConfig();
  const navigate = useNavigate();
  const locked = Boolean(unlocks) && unlocks.ready && unlocks.gamesLocked(currentUser) && !unlocks.isUnlocked(area);
  const askedFor = useRef(null);
  // Leaving the area (Lock goes home, another route) takes its pad away with it.
  const dismissRef = useRef(null);
  dismissRef.current = unlocks?.dismissUnlock;
  useEffect(() => () => dismissRef.current?.(area), [area]);
  useEffect(() => {
    if (!locked) { askedFor.current = null; return; }
    if (askedFor.current === currentUser) return;
    askedFor.current = currentUser;
    unlocks.requestUnlock(area, { onCancel: () => navigate(basePath) });
  }, [locked, currentUser, area, unlocks, navigate, basePath]);
  if (!unlocks) return children;
  if (!unlocks.ready || locked) return <div className="piano-area-locked" data-testid={`parent-area-locked-${area}`} />;
  return children;
}
