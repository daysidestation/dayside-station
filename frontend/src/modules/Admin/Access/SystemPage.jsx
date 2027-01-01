import { TableShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { useWide } from './accessShell.js';
import React from 'react';
import { Link } from 'react-router-dom';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, LIST_PATH, SYSTEM_PATH, linkTo } from './accessLinks.js';
import { AccessProblem, EntityLink, Section } from './EntityPage.jsx';
import { useAccessRead } from './useAccessModel.js';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import { COMMON, LOG_NAME, MODE, SYSTEM } from './words.js';
import './Access.scss';

const Part = ({ title, count, job, children }) => <section className="access-system__part">
  <h2>{title}<span className="access__count">{count.toLocaleString()}</span></h2>
  <p className="access-system__job">{job}</p>
  {count ? children : <p className="access__none">{COMMON.none}</p>}
</section>;

const FEW_JOBS = 12;
/** The jobs by name. A long list is one line until somebody wants it: the names are looked up, not read through. */
function JobNames({ jobs }) {
  // A wide window has the room to show every name in columns. A narrow one would be sixty lines to scroll past.
  const wide = useWide();
  const names = <ul className="access-system__names">{jobs.map(row => <li key={row.id}>
    <Link className="access__id" to={linkTo({ kind: 'operation', id: row.id })}>{row.name ?? row.id}</Link></li>)}</ul>;
  if (wide || jobs.length <= FEW_JOBS) return names;
  return <details className="access-system__all"><summary>{SYSTEM.showJobs(jobs.length)}</summary>{names}</details>;
}

/** The steps before Enforce, as the server words them. Nothing is said while it cannot be read, or once Enforce is on. */
function EnforceSteps() {
  const { data } = useAccessRead(`${ACCESS_API}/mode`, LOG_NAME.mode);
  if (!data || data.mode === 'enforce') return null;
  // Without the config key each ends in: those are in the runbook.
  const steps = (data.enforce?.missing ?? []).map(item => item.replace(/\s*\([^)]*\)(?=\.?$)/, ''));
  return <Section title={SYSTEM.enforce} id="enforce">
    {steps.length > 0 ? <ol className="access-system__steps">{steps.map(item => <li key={item}>{item}</li>)}</ol> : <p>{MODE.ready}</p>}
    <p className="access-system__job">{MODE.runbook}</p>
  </Section>;
}

/**
 * `/admin/access/system`: what runs without a person and is never given by a
 * role. The background services with their call lists, the scheduled jobs,
 * the roles of a test installation, and the steps before Enforce. Nothing here is edited.
 */
export default function SystemPage() {
  useBreadcrumbLabel(SYSTEM_PATH, SYSTEM.title);
  const { data, error, reload } = useAccessRead(`${ACCESS_API}/system`, LOG_NAME.system);
  const jobs = data?.jobs ?? [];
  const shared = key => (jobs.length > 1 && jobs.every(row => row[key] && row[key] === jobs[0][key]) ? jobs[0][key] : null);
  const oneService = shared('serviceId');
  const onePermission = shared('permission');
  return <div className="access access--list access--system">
    <header className="access-list__head"><h1 className="access__title">{SYSTEM.title}</h1></header>
    <p className="access-system__lede">{SYSTEM.lede} {SYSTEM.servicesAt} <Link to={LIST_PATH.service}>{SYSTEM.services}</Link> {SYSTEM.pageEnd}</p>
    {error && <AccessProblem error={error} what={SYSTEM.what} onRetry={reload} />}
    {!error && !data && <LoadingState componentId="SystemPage" regionId="table" placeholder={SystemPageTableShape} label={SYSTEM.title} />}
    {!error && data && <div className="access-system__parts">
      <Part title={SYSTEM.jobs} count={jobs.length} job={SYSTEM.jobsJob}>
        {/* What every job shares is said once; a column is drawn only for what differs between them. */}
        {(oneService || onePermission) && <p className="access-system__shared">
          {oneService && <>{SYSTEM.allRunAs} <span className="access__id">{oneService}</span>{onePermission ? ` ${SYSTEM.and} ` : '.'}</>}
          {onePermission && <>{oneService ? SYSTEM.allNeedAfter : SYSTEM.allNeed} <EntityLink kind="permission" id={onePermission} />.</>}
        </p>}
        {oneService && onePermission ? <JobNames jobs={jobs} />
          : <table className="access-index access-system__table">
            <thead><tr><th scope="col">{SYSTEM.column.job}</th>{!oneService && <th scope="col">{SYSTEM.column.runsAs}</th>}{!onePermission && <th scope="col">{SYSTEM.column.needs}</th>}</tr></thead>
            <tbody>{jobs.map(row => <tr key={row.id}>
              <th scope="row"><Link className="access-index__name access__id" to={linkTo({ kind: 'operation', id: row.id })}>{row.name ?? row.id}</Link></th>
              {!oneService && <td>{row.serviceId && <span className="access__id">{row.serviceId}</span>}</td>}
              {!onePermission && <td>{row.permission && <EntityLink kind="permission" id={row.permission} />}</td>}
            </tr>)}</tbody>
          </table>}
      </Part>
      <Part title={SYSTEM.roles} count={data.harnessRoles?.length ?? 0} job={SYSTEM.rolesJob}>
        <table className="access-index access-system__table">
          <thead><tr><th scope="col">{SYSTEM.column.role}</th><th scope="col">{SYSTEM.column.stands}</th><th scope="col">{SYSTEM.column.use}</th></tr></thead>
          <tbody>{(data.harnessRoles ?? []).map(row => <tr key={row.id}>
            <th scope="row"><span className="access__id">{row.id}</span></th>
            <td><span className="access__id">{row.capability}</span></td>
            <td>{row.meaning}</td>
          </tr>)}</tbody>
        </table>
      </Part>
    </div>}
    {!error && data && <EnforceSteps />}
  </div>;
}

function SystemPageTableShape() {
  return <TableShape count={6} columns={['30%', '40%', '30%']} className="access-index access-system__table" />;
}
