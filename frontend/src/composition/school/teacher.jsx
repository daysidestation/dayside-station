import React from 'react';
import { AccessSessionContext, scopedSessionKey } from '../../modules/Auth/useAccessSession.js';
import TeacherConsole from '../../../../__app_modules/learning/school/browser/teacher.mjs';
import PianoProgramsPanel from '../../../../__app_modules/learning/piano/browser/teacher-programs.mjs';

/** Installed teacher view retains the actual School shell and Piano panel. */
export default function InstalledTeacherConsole(props) {
  const session = React.useContext(AccessSessionContext);
  return React.createElement(TeacherConsole, {
    ...props, PianoProgramsPanel, key: session ? scopedSessionKey(session) : undefined,
  });
}
