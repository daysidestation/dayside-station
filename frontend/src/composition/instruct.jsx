import { useInstructionMedia } from '../../../__capabilities/calling/browser/public.mjs';
import { createFitnessProvider } from '../../../__app_modules/wellness/fitness/browser/instruction.mjs';
import { createPianoProvider } from '../../../__app_modules/learning/piano/browser/instruction.mjs';
import { lazy, useContext } from 'react';
import { HeldPage } from '../modules/Auth/heldRoute.jsx';
import { AccessSessionContext } from '../modules/Auth/useAccessSession.js';
import { createSchoolProvider } from '../../../__app_modules/learning/school/browser/instruction.mjs';
import { InstructApp, activityProtocol, lessonProtocol, participantProtocol, mediaProtocol, NativeAssignments } from '../../../__app_modules/learning/instruct/browser/InstructApp.jsx';
import WorkspaceShape from '../../../__app_modules/learning/school/browser/teacher-shape.mjs';

const Tutor = lazy(() => import('../../../__app_modules/learning/piano/browser/lesson-call.mjs').then(({ PianoTutor }) => ({ default: PianoTutor })));
const SchoolWorkspace = lazy(() => import('./school/teacher.jsx'));

async function read(path, signal, method = 'GET') {
  // Match AuthGate's cookie session even when a legacy bearer is still stored.
  const response = await fetch('/api/v1/instruct/' + path, { signal, method, credentials: 'same-origin', cache: 'no-store' });
  if ([401, 403].includes(response.status)) return null;
  if (!response.ok) throw new Error('School unavailable');
  return method === 'HEAD' ? true : response.json();
}

async function submit(path, input, signal, keepalive = false) {
  const response = await fetch('/api/v1/instruct/' + path, {
    signal, keepalive, method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  if ([401, 403].includes(response.status)) return null;
  if ([400, 409, 422].includes(response.status)) {
    const { error } = await response.json();
    // The status tells a stale revision (409) from input the server refused.
    return { error: typeof error === 'string' ? error : 'Check your changes.', status: response.status };
  }
  if (!response.ok) throw new Error('Instruct unavailable');
  return response.json();
}

const book = row => ({ id: row.id, title: row.title, image: row.thumbnail ?? null, from: row.metadata?.parentTitle ?? null,
  kind: row.itemType === 'container' ? 'series' : 'book' });
async function shelf(path, signal) {
  const response = await fetch('/api/v1/' + path, { signal, credentials: 'same-origin' });
  if (!response.ok) throw new Error('Library unavailable');
  return (await response.json()).items ?? [];
}
/** Books with pages, for reading together. Sheet music is on the same shelf and has its own place at the piano. */
const books = {
  search: async (text, signal) => (await shelf('content/query/search?' + new URLSearchParams({ source: 'komga', take: 40, text }), signal))
    .filter(row => !row.metadata?.labels?.includes('sheet music')).map(book).sort((a, b) => (b.kind === 'series') - (a.kind === 'series')),
  inside: async (id, signal) => (await shelf('list/' + id.replace(':', '/'), signal)).map(book),
};

const api = {
  activities: new Map([
    ['school.lesson', createSchoolProvider()],
    ['fitness.workout', createFitnessProvider({ library: signal => read('library?provider=fitness.workout', signal) })],
    ['piano.exercise', createPianoProvider()],
    ['piano.passage', createPianoProvider({ passage: true })],
  ]),
  relationships: (participantId, signal) => read('relationships?' + new URLSearchParams({ participantId }), signal),
  revoke: input => submit('relationships/revoke', input),
  consent: input => submit('relationships/consent', input),
  assigned: signal => read('assigned', signal),
  useInstructionMedia,
  mediaSocket: () => new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws', mediaProtocol),
  participantSocket: () => new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws', participantProtocol),
  activitySocket: () => new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws', activityProtocol),
  sessions: signal => read('sessions', signal),
  openSession: (input, signal) => submit('sessions', input, signal),
  lessonSocket: () => new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws', lessonProtocol),
  library: signal => read('library', signal),
  findClips: (clip, signal) => read('library?' + new URLSearchParams({ clip }), signal),
  libraryAction: (operation, input, signal) => submit('library/' + operation, input, signal),
  enrollments: signal => read('enrollments', signal),
  hostAssignments: (host, signal) => read('assignments?' + new URLSearchParams({ host }), signal),
  assignments: (participantId, signal) => read('assignments?' + new URLSearchParams({ participantId }), signal),
  enrollmentAction: (operation, input, signal) => submit('enrollments/' + operation, input, signal),
  courses: signal => read('courses', signal),
  books,
  calls: {
    Tutor,
    places: signal => read('calls', signal),
    start: input => submit('calls', input),
    ring: input => submit('calls/ring', input),
    // A closed tab still ends its call.
    end: input => submit('calls/end', input, undefined, true),
  },
  checkAccess: signal => read('courses', signal, 'HEAD'),
  reviews: signal => read('reviews', signal),
  resolveReview: (input, signal) => submit('reviews/resolve', input, signal),
  today: signal => read('today', signal),
  person: (participantId, studyDay, signal) => read('people?' + new URLSearchParams({ participantId, studyDay }), signal),
};

// With the administrator sign-in alone there are no other instructors to approve and no learner to hand direction to.
// Those controls are left out instead of failing.
const parentApi = { ...api, handoff: false, relationships: undefined, revoke: undefined, consent: undefined };

export default function Instruct() {
  const session = useContext(AccessSessionContext);
  return <HeldPage><InstructApp api={session?.administrator ? parentApi : api} SchoolWorkspace={SchoolWorkspace} WorkspaceShape={WorkspaceShape} /></HeldPage>;
}

/** `learner` is the profile picked on this screen, where nobody signs in. */
export function Assignments({ host, learner }) {
  return <NativeAssignments key={host + ':' + (learner ?? '')} host={host} learner={learner} api={api} />;
}
