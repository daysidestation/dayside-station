import { useSchoolSurface } from '../portal/SchoolSurface.jsx';
import { SchoolDialog } from '../portal/SchoolDialogFrame.jsx';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import { SchoolActivityFrame } from '../portal/SchoolActivityFrame.jsx';
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AppThemeProvider } from '#frontend/lib/ui/AppThemeProvider.jsx';
import RewardCollection from '../../../../../frontend/src/lib/economy/RewardCollection.jsx';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { schoolLog } from '../schoolLog.js';
import { pressDown } from '../shared/pressDown.js';
import './RewardsModal.scss';

const weekLabel = week => week ? new Date(`${week}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : null;

export default function RewardsModal({ learner, snapshot, onClose, onOpenBank = null, idleMs = 45_000 }) {
  const { overlayRoot } = useSchoolSurface();
  // Lock the whole prepared opening, even when a caller receives newer memory.
  const opening = useRef(null);
  if (opening.current?.learnerId !== learner.id) opening.current = {
    ...snapshot,
    learnerId: learner.id,
  };
  const view = opening.current;
  const titleId = useId();
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const timer = useRef(null);
  const lastActivityLog = useRef(null);
  const noteActivity = () => {
    const now = Date.now();
    if (lastActivityLog.current == null || now - lastActivityLog.current >= 30_000) {
      lastActivityLog.current = now;
      schoolLog.selfService('board.rewards-activity', { learnerId: learner.id });
    }
    clearTimeout(timer.current);
    if (idleMs > 0) timer.current = setTimeout(() => closeRef.current?.(), idleMs);
  };

  useLayoutEffect(() => {
    if (overlayRoot) return undefined;
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close(); if (trigger?.isConnected) trigger.focus?.();
    };
  }, [view, overlayRoot]);
  useEffect(() => { noteActivity(); return () => clearTimeout(timer.current); }, [idleMs, learner.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (overlayRoot) return undefined;
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); closeRef.current?.();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [overlayRoot]);

  const content = (
    <SchoolActivityFrame className="school-rewards-modal__frame" contentLabel="Weekly rewards" header={<header className="school-rewards-modal__header">
      <ProfileAvatar id={learner.id} name={learner.name} size={192} />
      <div className="school-rewards-modal__heading">
        <h2 id={titleId}>{learner.name}'s rewards</h2>
        {view.week && <p className="school-rewards-modal__week">Week of {weekLabel(view.week)}</p>}
      </div>
      <SchoolButton ref={closeButtonRef} variant="plain" type="button" className="school-rewards-modal__close" aria-label="Close rewards" onClick={() => closeRef.current?.()} autoFocus={!overlayRoot}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </SchoolButton>
    </header>} actions={onOpenBank && <SchoolButton variant="secondary" density="compact" type="button" {...pressDown(() => {
      dialogRef.current?.close();
      onOpenBank(learner.id);
    })}>Bank log <span aria-hidden="true">›</span></SchoolButton>}>
      {view.rewards ? <>
        {view.stale && <p role="status">Showing the last available rewards.</p>}
        {view.mode === 'dry-run' && <p role="status">Preview only</p>}
        <RewardCollection profile={{ ...view.rewards, silver: view.silver, gold: view.gold }} rings={view.rings} />
      </> : <p role="status">{view.mode === 'off' ? 'Rewards start soon.' : 'Rewards are unavailable.'}</p>}
    </SchoolActivityFrame>
  );

  if (overlayRoot) {
    return (
      <SchoolDialog className="school-rewards-scrim" label={`${learner.name}'s rewards`}
        onClose={onClose} onActivity={noteActivity} initialFocusRef={closeButtonRef} dismissOnBackdrop>
        <div className="school-rewards-modal">{content}</div>
      </SchoolDialog>
    );
  }
  return createPortal(
    <AppThemeProvider pack="school" forceColorScheme="dark" style={{ minHeight: 0 }}>
      <dialog ref={dialogRef} className="school-rewards-modal" aria-labelledby={titleId} aria-modal="true"
        onCancel={event => { event.preventDefault(); closeRef.current?.(); }}
        onMouseDown={event => {
          if (event.target !== event.currentTarget) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) closeRef.current?.();
        }}
        onPointerDownCapture={noteActivity} onKeyDownCapture={noteActivity}>
        {content}
      </dialog>
    </AppThemeProvider>, document.body,
  );
}
