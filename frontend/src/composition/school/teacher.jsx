import React from 'react';
import { readAccessSession } from '../../modules/Auth/browserEnrollment.js';
import { AccessSessionContext, scopedSessionKey } from '../../modules/Auth/useAccessSession.js';
import TeacherConsole from '../../../../__app_modules/learning/school/browser/teacher.mjs';
import PianoProgramsPanel from '../../../../__app_modules/learning/piano/browser/teacher-programs.mjs';

/** Instruct supplies the only shell. School owns the panels and the acting teacher. */
export default function InstalledSchoolWorkspace({ withoutSignIn = false, ...props }) {
  const session = React.useContext(AccessSessionContext);
  const actor = session && scopedSessionKey(session);
  const verifyActor = React.useCallback(async () => {
    if (session?.administrator) {
      const response = await fetch('/api/v1/auth/context', { credentials: 'same-origin', cache: 'no-store' });
      const { browserAccess, user } = response.ok ? await response.json() : {};
      if (browserAccess?.apps?.includes('instruct') && user?.sub === session.personId) return true;
    } else {
      const response = await readAccessSession();
      const current = response.ok && await response.json();
      if (current && actor && scopedSessionKey(current) === actor && current.apps?.includes('instruct')) return true;
    }
    props.onDenied();
    return false;
  }, [actor, session, props.onDenied]);
  return React.createElement(TeacherConsole, {
    // Without scoped sign-in there is no account to check again. School's own rules still apply to each write.
    ...props, PianoProgramsPanel, actor, verifyActor: withoutSignIn ? undefined : verifyActor, key: actor,
  });
}
