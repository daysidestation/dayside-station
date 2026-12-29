import { InstructApp } from '../../../__app_modules/learning/instruct/browser/InstructApp.jsx';
import { daysideApiResponse } from '../lib/api.mjs';

const api = {
  async today(signal) {
    const response = await daysideApiResponse('api/v1/instruct/today', { signal });
    if ([401, 403].includes(response.status)) return null;
    if (!response.ok) throw new Error('School unavailable');
    return response.json();
  },
};

export default function Instruct() {
  return <InstructApp api={api} />;
}
