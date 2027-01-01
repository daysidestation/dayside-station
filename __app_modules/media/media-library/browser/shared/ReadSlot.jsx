// A region that waits for a read, where the answer can also be that this viewer may not have it.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { subscribeToken } from '@/lib/auth.js';
import { inPhoneApp } from '@/lib/daysideKiosk.js';
import { signPhoneIn } from '@/lib/phoneSignIn.js';
import { cannotSee, refusalOf } from './refusal.js';
import { SignInModal } from './SignInModal.jsx';

// Over every sheet and list of the Library: the sign-in is asked for from any of them.
const SIGN_IN_Z_INDEX = 1200;
const SignInContext = createContext(null);

/** Holds the sign-in for the page, so it outlives the menu or sheet it was asked from. */
export function SignInProvider({ children }) {
  const [open, setOpen] = useState(false);
  const ask = useCallback(() => setOpen(true), []);
  return (
    <SignInContext.Provider value={ask}>
      {children}
      {open && <SignInModal opened onClose={() => setOpen(false)} zIndex={SIGN_IN_Z_INDEX} />}
    </SignInContext.Provider>
  );
}

/** Where a sign-in would help: the button that opens it, or in the phone app, which signs in by itself, Retry. */
export function SignInButton(props) {
  return inPhoneApp() ? <PhoneRetry {...props} /> : <OpenSignIn {...props} />;
}

function PhoneRetry({ onClick: _closesMenu, ...props }) {
  // A refused search stream has told nobody yet.
  useEffect(() => { void signPhoneIn(); }, []);
  return <Button density="compact" variant="secondary" {...props} onClick={() => signPhoneIn({ asked: true })}>Retry</Button>;
}

/** Without a SignInProvider above it, it holds the window itself. */
function OpenSignIn({ onClick, ...props }) {
  const ask = useContext(SignInContext);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button density="compact" variant="secondary" {...props} onClick={() => { onClick?.(); (ask ?? (() => setOpen(true)))(); }}>Sign in</Button>
      {open && <SignInModal opened onClose={() => setOpen(false)} zIndex={SIGN_IN_Z_INDEX} />}
    </>
  );
}

/** Reads again once somebody signed in, while the last answer was a refusal. */
export function useReadAfterSignIn(refusal, read) {
  const latest = useRef(read);
  useEffect(() => { latest.current = read; });
  useEffect(() => (refusal ? subscribeToken(() => { latest.current?.(); }) : undefined), [refusal]);
}

/** Why the viewer does not see `name`, and Sign in where that would help. There is no Retry: the answer would be the same. */
export function Refused({ refusal, name, onSignIn }) {
  return <><span>{cannotSee(refusal, name)}</span>{refusal === 'signed-out' && <SignInButton onClick={onSignIn} />}</>;
}

/**
 * A DataSlot that also takes the read's `error`: a 401 or a 403 draws signed out or not permitted
 * in place of the failure and its Retry. `refusal` says it directly where no error is at hand;
 * `onSignIn` runs as the sign-in opens (a menu closes itself).
 */
export function ReadSlot({ error = null, refusal = refusalOf(error), onSignIn, ...props }) {
  const refused = props.outcome === 'failed' || props.refreshFailed ? refusal : null;
  useReadAfterSignIn(refused, props.onRetry);
  return <DataSlot componentId={props.componentId} regionId={props.regionId} placeholder={props.placeholder} {...props} refused={refused && <Refused refusal={refused} name={props.name} onSignIn={onSignIn} />} />;
}
