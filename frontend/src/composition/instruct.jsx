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

async function libraryAction(operation, input, signal) {
  const response = await fetch('/api/v1/instruct/library/' + operation, {
    signal, method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  if ([401, 403].includes(response.status)) return null;
  if ([400, 409, 422].includes(response.status)) {
    const { error } = await response.json();
    return { error: typeof error === 'string' ? error : 'Check your changes.' };
  }
  if (!response.ok) throw new Error('Library unavailable');
  return response.json();
}

const api = {
  library: signal => read('library', signal),
  libraryAction,
  courses: signal => read('courses', signal),
  checkAccess: signal => read('courses', signal, 'HEAD'),
  today: signal => read('today', signal),
  person: (participantId, studyDay, signal) => read('people?' + new URLSearchParams({ participantId, studyDay }), signal),
};

export default function Instruct() {
  return <InstructApp api={api} SchoolWorkspace={SchoolWorkspace} />;
}
