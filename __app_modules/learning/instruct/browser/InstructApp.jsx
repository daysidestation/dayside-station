import { useCallback, useContext, useEffect, useState } from 'react';
import { IconCalendar } from '@tabler/icons-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AppChrome, AppThemeProvider } from '@/lib/ui';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import './instruct.scss';

const states = {
  complete: 'Complete',
  incomplete: 'Incomplete',
  no_work_today: 'No work today',
  indeterminate: 'Progress unavailable',
};
const dateLabel = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

function Today({ studyDay, roster }) {
  const { search, hash } = useLocation();
  const remaining = roster.filter(learner => learner.state === 'incomplete').length;
  const summary = remaining === 1 ? '1 learner has work left' : remaining + ' learners have work left';
  return <>
    <h2>Today</h2>
    <time dateTime={studyDay}>{dateLabel.format(new Date(studyDay))}</time>
    <h3>{remaining ? summary : 'School'}</h3>
    {roster.length ? <ul>
      {roster.map(({ name, state }, index) => <li key={index}>
        <strong>{name}</strong>
        <span>{states[state] ?? 'Progress unavailable'}</span>
      </li>)}
    </ul> : <>
      <p>No learners enrolled.</p>
      <Link to="/admin/household/setup">Set up School</Link>
    </>}
    <Link to={{ pathname: '/school/teacher', search, hash }}>Open Teacher <span aria-hidden="true">→</span></Link>
  </>;
}

export function InstructApp({ api }) {
  useDocumentTitle('Instruct · Today');
  const session = useContext(AccessSessionContext);
  const navigate = useNavigate();
  const { search, hash } = useLocation();
  const [view, setView] = useState({ loading: true });
  const failed = useCallback(() => setView({ failed: true }), []);
  const read = useCallback(async (current, signal) => {
    setView({ loading: true });
    try {
      const data = await api.today(signal);
      if (!current()) return;
      if (data === null) return setView({ denied: true });
      if (!Array.isArray(data?.roster) || !Number.isFinite(Date.parse(data.studyDay))) return failed();
      setView({ data });
    } catch {
      if (current()) failed();
    }
  }, [api, failed]);
  const { reload } = useRefreshableRead(read, { timeoutMs: 15000, onTimeout: failed });
  useEffect(() => { void reload(); }, [reload]);

  return <AppThemeProvider pack="front" forceColorScheme="dark" className="instruct">
    <AppChrome app="Instruct" width="compact" activeTab="today"
      tabs={[{ id: 'today', label: 'Today', icon: <IconCalendar aria-hidden="true" size={20} />, href: { pathname: '/instruct', search, hash } }]}
      account={{ currentId: session?.personId, members: [], settings: () => navigate('/settings/sessions') }}>
      <section className="instruct-day">
        {view.loading && <p role="status">Loading School…</p>}
        {view.denied && <div role="alert"><p>Household administrator access required.</p><Link to="/">Available apps</Link></div>}
        {view.failed && <div role="alert"><p>School is unavailable.</p><button type="button" onClick={() => reload()}>Try again</button></div>}
        {view.data && <Today {...view.data} />}
      </section>
    </AppChrome>
  </AppThemeProvider>;
}
