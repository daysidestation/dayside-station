import React, { useCallback, useContext, useEffect, useState } from 'react';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';
import { PublicAuthContext } from '../../../../../frontend/src/modules/Auth/PublicAuthContext.jsx';
import LoginScreen from '../../../../../frontend/src/modules/Auth/LoginScreen.jsx';

/** LoginScreen reads the household's public sign-in context; reuse the page's own when there is one. */
function useSignInContext(open) {
  const outer = useContext(PublicAuthContext);
  const [own, setOwn] = useState(null);
  const read = useCallback(async () => {
    setOwn((prev) => ({ data: prev?.data ?? null, error: null, pending: true, reload: read }));
    try {
      const res = await daysideApiResponse('/api/v1/auth/context');
      if (!res.ok) throw new Error('The household sign-in could not be read.');
      const { needsSetup, setupAdmin, householdName } = await res.json();
      setOwn({ data: { needsSetup: !!needsSetup, setupAdmin: setupAdmin ?? null, householdName: householdName ?? null }, error: null, pending: false, reload: read });
    } catch (error) {
      setOwn({ data: null, error, pending: false, reload: read });
    }
  }, []);
  useEffect(() => { if (open && !outer && !own) void read(); }, [open, outer, own, read]);
  return outer ?? own ?? { data: null, error: null, pending: true, reload: read };
}

/** The household sign-in in a window over the page. */
export function SignInModal({ opened, onClose, title = 'Sign in', ...props }) {
  const ctx = useSignInContext(opened);
  return (
    <FormDialog opened={opened} onClose={onClose} title={title} centered {...props}>
      <PublicAuthContext.Provider value={ctx}>
        <LoginScreen onLogin={onClose} />
      </PublicAuthContext.Provider>
    </FormDialog>
  );
}
