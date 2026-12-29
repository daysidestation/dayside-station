import { InstructApp } from '../../../__app_modules/learning/instruct/browser/InstructApp.jsx';
import { daysideApiResponse } from '../lib/api.mjs';

async function read(path, signal) {
  const response = await daysideApiResponse('api/v1/instruct/' + path, { signal });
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
