import React from 'react';
import { AccessSessionContext, scopedSessionKey } from '../../modules/Auth/useAccessSession.js';
import TeacherConsole from '../../../../__app_modules/learning/school/browser/teacher.mjs';
import PianoProgramsPanel from '../../../../__app_modules/learning/piano/browser/teacher-programs.mjs';

/** Instruct supplies the only shell. School owns the panels and the acting teacher. */
export default function InstalledSchoolWorkspace(props) {
  const session = React.useContext(AccessSessionContext);
  return React.createElement(TeacherConsole, {
    ...props, PianoProgramsPanel, key: session ? scopedSessionKey(session) : undefined,
  });
}
