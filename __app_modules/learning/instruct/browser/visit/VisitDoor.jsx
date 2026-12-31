import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { OpenPageCalls } from '../../../../../__capabilities/calling/browser/session.mjs';

const JoinedCall = lazy(() => import('../../../../../__capabilities/calling/browser/shell.mjs').then(module => ({ default: module.JoinedCall })));

/** A visit shows over a page that stays open underneath. */
export function VisitDoor({ activities, deviceId, children }) {
  return <OpenPageCalls kind="page-visit" deviceId={deviceId} renderCall={({ lease, clear }) => createPortal(
    <Suspense fallback={null}>
      <JoinedCall key={lease.callId} providers={activities} lease={lease} deviceId={deviceId} settingsOf={deviceId} clear={clear} />
    </Suspense>, document.body,
  )}>{children}</OpenPageCalls>;
}
