import { lazy } from 'react';
import { InstructApp } from '../../../__app_modules/learning/instruct/browser/InstructApp.jsx';

const SchoolWorkspace = lazy(() => import('./school/teacher.jsx'));

async function read(path, signal, method = 'GET') {
  // Match AuthGate's cookie session even when a legacy bearer is still stored.
  const response = await fetch('/api/v1/instruct/' + path, { signal, method, credentials: 'same-origin', cache: 'no-store' });
  if ([401, 403].includes(response.status)) return null;
  if (!response.ok) throw new Error('School unavailable');
  return method === 'HEAD' ? true : response.json();
}

const api = {
  courses: signal => read('courses', signal),
  checkAccess: signal => read('courses', signal, 'HEAD'),
  today: signal => read('today', signal),
  person: (participantId, studyDay, signal) => read('people?' + new URLSearchParams({ participantId, studyDay }), signal),
};

export default function Instruct() {
  return <InstructApp api={api} SchoolWorkspace={SchoolWorkspace} />;
}
