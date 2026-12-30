import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { inPhoneApp } from '../../lib/daysideKiosk.js';
import { phoneIsSignedIn, phonePage, phoneSignInState, signPhoneIn, watchPhoneSignIn } from '../../lib/phoneSignIn.js';
import { getToken, notifySessionChange } from '../../lib/auth.js';
import { invalidateApiResources } from '../../lib/hooks/useApiResource.js';
import { BootSurface } from '../../lib/ui/BootSurface.jsx';
import { Button } from '../../lib/ui/Button.jsx';
import { FormDialog } from '../../lib/ui/FormDialog.jsx';
import { Toast, ToastRegion } from '../../lib/ui/Toast.jsx';
import LoginScreen from './LoginScreen.jsx';

const askAgain = () => signPhoneIn({ asked: true });
const loadAgain = () => window.location.reload();

// The phone is its owner's, so its pages never ask for a password (__docs/reference/devices/ownership.md).
// The page stays as it is while the app signs the phone in (lib/phoneSignIn.js). Only when that does not
// happen does a notice say so, beside the page.
export default function PhoneServiceAuth({ children, reload = loadAgain }) {
  const { over } = useSyncExternalStore(watchPhoneSignIn, phoneSignInState);
  // The page is closed first: one with something typed in it would ask before it is left.
  useEffect(() => { if (over) reload(); }, [over]); // eslint-disable-line react-hooks/exhaustive-deps
  if (over) return <BootSurface />;
  return <>{children}{inPhoneApp() && <PhoneSignIn />}</>;
}

function PhoneSignIn() {
  const { failed, asking, nobodys } = useSyncExternalStore(watchPhoneSignIn, phoneSignInState);
  const [typing, setTyping] = useState(false);

  useEffect(() => phonePage(), []);
  useEffect(() => {
    if (!failed) return undefined;
    const again = () => { if (!document.hidden) void askAgain(); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('online', again); };
  }, [failed]);
  // Signed in after all, however that came about: every read of the page starts over.
  const hadFailed = useRef(false);
  useEffect(() => {
    if (hadFailed.current && !failed) invalidateApiResources();
    hadFailed.current = failed;
  }, [failed]);

  function signedIn() {
    setTyping(false);
    phoneIsSignedIn();
    if (!phoneSignInState().over) notifySessionChange();
  }

  return <>
    {failed && <ToastRegion label="Sign-in">
      <Toast tone="error" message={nobodys ? 'Nobody is signed in on this phone.' : <>Couldn’t sign this phone in. Close the app and open it again. If that does not help,
        an administrator can pair this phone again.</>}>
        {/* Only a sign-in somebody typed here can be typed again: the app cannot renew it. A phone without an owner has no other. */}
        {(nobodys || getToken()) && <Button density="compact" variant="secondary" onClick={() => setTyping(true)}>Sign in</Button>}
        <Button density="compact" loading={asking} onClick={askAgain}>Retry</Button>
      </Toast>
    </ToastRegion>}
    {typing && <FormDialog opened onClose={() => setTyping(false)} title="Sign in" centered><LoginScreen onLogin={signedIn} /></FormDialog>}
  </>;
}
