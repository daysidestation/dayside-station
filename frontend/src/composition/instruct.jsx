import { InstructApp } from '../../../__app_modules/learning/instruct/browser/InstructApp.jsx';

async function read(path, signal) {
  // Match AuthGate's cookie session even when a legacy bearer is still stored.
  const response = await fetch('/api/v1/instruct/' + path, { signal, credentials: 'same-origin', cache: 'no-store' });
  if ([401, 403].includes(response.status)) return null;
  if (!response.ok) throw new Error('School unavailable');
  return response.json();
}

const api = {
  today: signal => read('today', signal),
  person: (participantId, studyDay, signal) => read('people?' + new URLSearchParams({ participantId, studyDay }), signal),
};

export default function Instruct() {
  return <InstructApp api={api} />;
}
