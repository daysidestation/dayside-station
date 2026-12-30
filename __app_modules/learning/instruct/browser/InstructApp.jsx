import { Suspense, useContext } from 'react';
import { IconBooks, IconCalendar, IconUsers, IconTools, IconBroadcast } from '@tabler/icons-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AppChrome, AppThemeProvider, StateMessage } from '@/lib/ui';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { AccessSessionContext, scopedSessionKey } from '@/modules/Auth/useAccessSession.js';
import { AssignmentList } from './Enrollment.jsx';
import { Schedule } from './Schedule.jsx';
import { Live } from './Live.jsx';
import { Library } from './Library.jsx';
import { Courses } from './Courses.jsx';
import { Today } from './Today.jsx';
import { People } from './People.jsx';
import { Admission } from './Admission.jsx';
import { Roster, Waiting } from './SchoolRead.jsx';
import { TodayShape } from './shapes.jsx';
import { instructLocation, teacherLink, teacherLocation } from './teacherLocation.js';
import './instruct.scss';

const destinations = [
  ['courses', 'Courses', IconBooks], ['people', 'People', IconUsers],
  ['today', 'Today', IconCalendar], ['live', 'Live', IconBroadcast], ['tools', 'Tools', IconTools],
];

// A learner record owns its day picker and open folds. Keep those drafts
// mounted, but renew admission before a different panel or record can render.
function admissionKey(route, query) {
  if (route.kind === 'learner') return JSON.stringify(['learner', route.learnerId, route.courseId]);
  const learner = route.section === 'operations' ? query.get('learner') : route.learnerId;
  return JSON.stringify([route.kind, route.section, learner, route.sessionId, route.courseId, route.lessonId]);
}

export function InstructApp({ api, SchoolWorkspace, WorkspaceShape }) {
  const session = useContext(AccessSessionContext);
  const navigate = useNavigate();
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const assigned = session?.apps?.includes('instruct') && !session.apps.includes('admin');
  const native = /^\/school\/teacher(?:-next)?(?:\/|$)/.test(location.pathname);
  const route = native && teacherLocation(location).route;
  const panelTab = route?.courseId || route?.section === 'curriculum' ? 'courses'
    : route?.kind === 'learner' ? 'people'
      : route?.section === 'queue' || route?.kind === 'session' ? 'today' : 'tools';
  const view = native ? panelTab : ['people', 'today', 'live'].includes(query.get('view')) ? query.get('view') : 'courses';
  const day = route?.studyDay || query.get('studyDay') || query.get('day');
  const participantId = route?.learnerId || query.get('participantId');
  // Global paths have no learner or date segment. Carry those selections
  // explicitly while leaving any independent repair date in day.
  const schedule = !native && query.get('view') === 'schedule';
  const library = !native && query.get('view') === 'library';
  const selected = instructLocation(location, {
    ...(view === 'live' && { lesson: null, liveAssignment: null, host: null }),
    ...(library && { libraryId: null, libraryNew: null }),
    ...(route?.learnerId && { participantId }), ...(route?.studyDay && { studyDay: day }),
  });
  const live = api.live !== false;
  const tabs = destinations.filter(([id]) => live || id !== 'live').map(([id, label, Icon]) => ({
    id, label, state: location.state, icon: <Icon aria-hidden="true" size={20} />,
    href: id === 'tools' ? teacherLink(selected, { section: 'dashboard' })
      : instructLocation(selected, { view: id === 'courses' ? null : id }),
  }));
  useDocumentTitle('Instruct · ' + (assigned ? 'Courses' : schedule ? 'Schedule' : library ? 'Library' : destinations.find(([id]) => id === view)[1]));
  return <AppThemeProvider pack="health" className="instruct">
    <AppChrome app="Instruct" width="standard" appearance activeTab={assigned ? 'courses' : view} tabs={assigned ? tabs.slice(0, 1) : tabs}
      account={{ currentId: session?.personId, currentName: session?.displayName || session?.personId, members: [], settings: assigned || session?.administrator ? undefined : () => navigate('/settings/sessions') }}>
      <div key={session && scopedSessionKey(session)} className={native && !assigned ? 'instruct-tools' : 'instruct-overview'}>
        {assigned ? <Courses api={api} assigned /> : native ? <Admission record={admissionKey(route, query)} load={api.checkAccess} placeholder={WorkspaceShape}>{(deny, record) =>
          <Suspense fallback={<Waiting label="School tools" placeholder={WorkspaceShape} />}><SchoolWorkspace panelKey={record} onDenied={deny} renderAssignments={participantId => <AssignmentList key={participantId} {...{ api, participantId, deny }} />} /></Suspense>}
        </Admission> : view === 'people'
          ? <People api={api} participantId={participantId} studyDay={day} />
          : view === 'today' ? <Roster api={api} placeholder={TodayShape}>{(data, deny) => <Today {...data} api={api} deny={deny} />}</Roster>
            : view === 'live' && !live ? <StateMessage title="Live lessons are not available yet"
              detail="A live lesson needs each learner to sign in, which this household has not set up." />
            : view === 'live' ? <Live api={api} key={query.get('lesson') || query.get('liveAssignment')} />
            : schedule ? <Schedule api={api} /> : library ? <Library api={api} key={query.get('libraryId')} /> : <Courses api={api} />}
      </div>
    </AppChrome>
  </AppThemeProvider>;
}

export { ParticipantAssignments } from './Live.jsx';
export { NativeAssignments } from './NativeAssignments.jsx';
export { activityProtocol, lessonProtocol, participantProtocol, mediaProtocol } from '../portable/activity.mjs';
export default InstructApp;
