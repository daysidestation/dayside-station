import React from 'react';
import { readAccessSession } from '../../modules/Auth/browserEnrollment.js';
import { AccessSessionContext, scopedSessionKey } from '../../modules/Auth/useAccessSession.js';
import TeacherConsole from '../../../../__app_modules/learning/school/browser/teacher.mjs';
import PianoProgramsPanel from '../../../../__app_modules/learning/piano/browser/teacher-programs.mjs';

/** Instruct supplies the only shell. School owns the panels and the acting teacher. */
export default function InstalledSchoolWorkspace(props) {
  const session = React.useContext(AccessSessionContext);
  const actor = session && scopedSessionKey(session);
  const verifyActor = React.useCallback(async () => {
    const response = await readAccessSession();
    const current = response.ok && await response.json();
    if (current && actor && scopedSessionKey(current) === actor && current.apps?.includes('instruct')) return true;
    props.onDenied();
    return false;
  }, [actor, props.onDenied]);
  return React.createElement(TeacherConsole, {
    ...props, PianoProgramsPanel, actor, verifyActor, key: actor,
  });
}
