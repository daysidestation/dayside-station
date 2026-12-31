import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { OpenPageCalls } from '../../../../../__capabilities/calling/browser/session.mjs';

const JoinedCall = lazy(() => import('../../../../../__capabilities/calling/browser/shell.mjs').then(module => ({ default: module.JoinedCall })));

/** A page that takes a call and stays open. An app inside it may take the call into its own page. */
export function PageCalls({ providers, deviceId, children }) {
  return <OpenPageCalls kind="page-visit" deviceId={deviceId} renderCall={({ lease, clear }) => createPortal(
    <Suspense fallback={null}>
      <JoinedCall key={lease.callId} providers={providers} lease={lease} deviceId={deviceId} settingsOf={deviceId} clear={clear} />
    </Suspense>, document.body,
  )}>{children}</OpenPageCalls>;
}
