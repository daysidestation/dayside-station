import { useContext } from 'react';
import { IconCalendar, IconUsers } from '@tabler/icons-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AppChrome, AppThemeProvider } from '@/lib/ui';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { AccessSessionContext, scopedSessionKey } from '@/modules/Auth/useAccessSession.js';
import { Today } from './Today.jsx';
import { People } from './People.jsx';
import { Roster } from './SchoolRead.jsx';
import { instructLocation } from './teacherLocation.js';
import './instruct.scss';

export function InstructApp({ api }) {
  const session = useContext(AccessSessionContext);
  const navigate = useNavigate();
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const people = query.get('view') === 'people';
  const day = query.get('studyDay') || query.get('day');
  useDocumentTitle(people ? 'Instruct · People' : 'Instruct · Today');
  return <AppThemeProvider pack="front" forceColorScheme="dark" className="instruct">
    <AppChrome app="Instruct" width="standard" activeTab={people ? 'people' : 'today'}
      tabs={[
        { id: 'today', label: 'Today', icon: <IconCalendar aria-hidden="true" size={20} />,
          href: instructLocation(location, { view: null, participantId: null }) },
        { id: 'people', label: 'People', icon: <IconUsers aria-hidden="true" size={20} />,
          href: instructLocation(location, { view: 'people' }) },
      ]}
      account={{ currentId: session?.personId, members: [], settings: () => navigate('/settings/sessions') }}>
      <section className="instruct-day" key={session && scopedSessionKey(session)}>
        {people
          ? <People api={api} participantId={query.get('participantId')} studyDay={day} />
          : <Roster api={api}>{data => <Today {...data} />}</Roster>}
      </section>
    </AppChrome>
  </AppThemeProvider>;
}
