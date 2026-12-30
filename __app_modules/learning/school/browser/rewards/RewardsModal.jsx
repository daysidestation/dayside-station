import { useSchoolSurface } from '../portal/SchoolSurface.jsx';
import { SchoolDialog } from '../portal/SchoolDialogFrame.jsx';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import { AccessSessionContext, scopedSessionKey } from '@/modules/Auth/useAccessSession.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import { isPublicDisplay } from '@/modules/Station/isPublicDisplay.js';
import { personalRewards } from './RewardsChest.jsx';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppThemeProvider } from '#frontend/lib/ui/AppThemeProvider.jsx';
import RewardCollection, { useRewards } from '../../../../../frontend/src/lib/economy/RewardCollection.jsx';
import { schoolLog } from '../schoolLog.js';
import './RewardsModal.scss';

export default function RewardsModal(props) {
  const session = useContext(AccessSessionContext);
  const key = JSON.stringify([props.learner.id, session && scopedSessionKey(session), session?.policyRevision]);
  return <PersonalRewards key={key} {...props} session={session} />;
}

function PersonalRewards({ learner, session, onClose, onOpenBank, idleMs = 45_000 }) {
  const { overlayRoot } = useSchoolSurface();
  const auth = useContext(PublicAuthContext);
  const [period, setPeriod] = useState('current');
  const [detail, setDetail] = useState(null);
  const [login, setLogin] = useState(false);
  const { view, loading, refresh, error } = useRewards({ ...personalRewards(learner.id), period });
  // Only this server projection binds the requested storage key to the signed-in person.
  const self = view?.learnerId === learner.id && view.actions?.includes('earnings.history');
  const canSignIn = !isPublicDisplay() && auth?.data?.sessionMode === 'scoped'
    && !auth.data.needsSetup && (!session || session.state === 'signed-out');
  const bodyRef = useRef(null);
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const backButtonRef = useRef(null);
  const detailTrigger = useRef(null);
  const changingWeek = useRef(false);
  useLayoutEffect(() => {
    if (!changingWeek.current) return;
    // The period selector stays while reading. A refused read takes it away.
    if (loading) return;
    changingWeek.current = false;
    (bodyRef.current.querySelector('button[data-period][aria-pressed="true"]') ?? closeButtonRef.current)?.focus();
  }, [period, loading]);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (detail) backButtonRef.current?.focus();
    else if (detailTrigger.current) {
      const target = Array.from(body.querySelectorAll('button')).find(button =>
        button.dataset.goal === detailTrigger.current.goal && button.dataset.contest === detailTrigger.current.contest);
      (target ?? closeButtonRef.current)?.focus();
      detailTrigger.current = null;
    }
  }, [detail]);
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
    closeButtonRef.current?.focus();
    return () => {
      dialog.close(); if (trigger?.isConnected) trigger.focus?.();
    };
  }, [overlayRoot]);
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

  const content = <>
    <div className="school-rewards-modal__body" ref={bodyRef} onScrollCapture={noteActivity}>
      {login && canSignIn ? <LoginScreen onCancel={() => setLogin(false)}
        onLogin={() => { setLogin(false); session?.refresh?.(); }} />
        : view || loading ? <>
          {view?.mode === 'dry-run' && <p role="status">Preview only</p>}
          <RewardCollection layout="paged" view={view} loading={loading} learner={learner} error={error} period={period} onPeriodChange={value => {
            if (value === period) return;
            changingWeek.current = true;
            setPeriod(value);
          }}
            detail={detail} onDetailChange={selection => {
              detailTrigger.current = selection;
              setDetail(selection);
            }} />
        </> : canSignIn ? <SchoolButton onClick={() => setLogin(true)}>Sign in to see your rewards</SchoolButton>
            : <p role="status">Rewards unavailable. <SchoolButton onClick={refresh}>Retry</SchoolButton></p>}
    </div>
    <footer>
      {self && onOpenBank && <SchoolButton variant="secondary" onClick={() => onOpenBank(learner.id)}>Bank log</SchoolButton>}
      {view && !self && <span>Sign in as {learner.name} on a personal device for bank history.</span>}
      {view && detail && <SchoolButton ref={backButtonRef} variant="secondary" type="button" onClick={() => setDetail(null)}>Back</SchoolButton>}
      <SchoolButton ref={closeButtonRef} variant="secondary" type="button" aria-label="Close rewards" onClick={onClose}>Close</SchoolButton>
    </footer>
  </>;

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
      <dialog ref={dialogRef} className="school-rewards-modal" aria-label={`${learner.name}'s rewards`} aria-modal="true"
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
