import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { OpenPageCalls } from '../../../../../__capabilities/calling/browser/session.mjs';

const JoinedVisit = lazy(() => import('./VisitPlace.jsx').then(module => ({ default: module.JoinedVisit })));

/** A visit shows over a page that stays open underneath. */
export function VisitDoor({ activities, deviceId, children }) {
  return <OpenPageCalls kind="page-visit" deviceId={deviceId} renderCall={({ lease, clear }) => createPortal(
    <Suspense fallback={null}>
      <JoinedVisit key={lease.callId} activities={activities} lease={lease} deviceId={deviceId} settingsOf={deviceId} clear={clear} />
    </Suspense>, document.body,
  )}>{children}</OpenPageCalls>;
}
