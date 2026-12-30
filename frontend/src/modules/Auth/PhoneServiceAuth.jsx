import { useEffect, useState, useSyncExternalStore } from 'react';
import { inPhoneApp } from '../../lib/daysideKiosk.js';
import { phoneIsSignedIn, phonePage, phoneSignInState, signPhoneIn, watchPhoneSignIn } from '../../lib/phoneSignIn.js';
import { getToken, notifySessionChange } from '../../lib/auth.js';
import { invalidateApiResources } from '../../lib/hooks/useApiResource.js';
import { Button } from '../../lib/ui/Button.jsx';
import { FormDialog } from '../../lib/ui/FormDialog.jsx';
import { Toast, ToastRegion } from '../../lib/ui/Toast.jsx';
import LoginScreen from './LoginScreen.jsx';

/** Asks again, and when the phone is signed in has every read of the page start over. */
async function askAgain() {
  if (await signPhoneIn({ asked: true })) invalidateApiResources();
}

// The phone is its owner's, so its pages never ask for a password (__docs/reference/devices/ownership.md).
// The page stays as it is while the app signs the phone in (lib/phoneSignIn.js). Only when that does not
// happen does a notice say so, beside the page.
export default function PhoneServiceAuth({ children }) {
  return <>{children}{inPhoneApp() && <PhoneSignIn />}</>;
}

function PhoneSignIn() {
  const { failed, asking } = useSyncExternalStore(watchPhoneSignIn, phoneSignInState);
  const [typing, setTyping] = useState(false);

  useEffect(() => phonePage(), []);
  useEffect(() => {
    if (!failed) return undefined;
    const again = () => { if (!document.hidden) void askAgain(); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('online', again); };
  }, [failed]);

  function signedIn() {
    setTyping(false);
    phoneIsSignedIn();
    notifySessionChange();
    invalidateApiResources();
  }

  return <>
    {failed && <ToastRegion label="Sign-in">
      <Toast tone="error" message={<>Couldn’t sign this phone in. Close the app and open it again. If that does not help,
        an administrator can pair this phone again.</>}>
        {/* Only a sign-in somebody typed here can be typed again: the app cannot renew it. */}
        {getToken() && <Button density="compact" variant="secondary" onClick={() => setTyping(true)}>Sign in</Button>}
        <Button density="compact" loading={asking} onClick={askAgain}>Retry</Button>
      </Toast>
    </ToastRegion>}
    {typing && <FormDialog opened onClose={() => setTyping(false)} title="Sign in" centered><LoginScreen onLogin={signedIn} /></FormDialog>}
  </>;
}
