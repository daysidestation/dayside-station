import React from 'react';
import { Link } from 'react-router-dom';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, SYSTEM_PATH, linkTo } from './accessLinks.js';
import { AccessProblem, EntityLink } from './EntityPage.jsx';
import { useAccessRead } from './useAccessModel.js';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import { SYSTEM } from './words.js';
import './Access.scss';

const Part = ({ title, count, job, children }) => <section className="access-system__part">
  <h2>{title}<span className="access__count">{count.toLocaleString()}</span></h2>
  <p className="access-system__job">{job}</p>
  {count ? children : <p className="access__none">{SYSTEM.none}</p>}
</section>;

/**
 * `/admin/access/system`: what runs without a person and is never given by a
 * role. The background services with their call lists, the scheduled jobs,
 * and the roles of a test installation. Nothing here is edited.
 */
export default function SystemPage() {
  useBreadcrumbLabel(SYSTEM_PATH, SYSTEM.title);
  const { data, error, reload } = useAccessRead(`${ACCESS_API}/system`, 'system access');
  return <div className="access access--list access--system">
    <header className="access-list__head"><h1 className="access__title">{SYSTEM.title}</h1></header>
    <p className="access-system__lede">{SYSTEM.lede}</p>
    {error ? <AccessProblem error={error} what={SYSTEM.what} onRetry={reload} /> : !data ? <LoadingState label={SYSTEM.title} rows={6} /> : <div className="access-system__parts">
      <Part title={SYSTEM.services} count={data.services?.length ?? 0} job={SYSTEM.servicesJob}>
        <table className="access-index access-system__table">
          <thead><tr><th scope="col">{SYSTEM.column.service}</th><th scope="col">{SYSTEM.column.calls}</th></tr></thead>
          <tbody>{(data.services ?? []).map(row => <tr key={row.id}>
            <th scope="row"><Link className="access-index__name" to={linkTo({ kind: 'service', id: row.id })}>{row.label ?? row.id}</Link>
              {row.label && row.label !== row.id && <span className="access__id access-index__id">{row.id}</span>}</th>
            <td>{row.calls?.length ? <ul className="access-system__calls">{row.calls.map(call => <li key={call.entry}>
              <span className="access__id">{call.entry}</span>{call.conditional && <em>{SYSTEM.conditional}</em>}</li>)}</ul> : SYSTEM.noCalls}</td>
          </tr>)}</tbody>
        </table>
      </Part>
      <Part title={SYSTEM.jobs} count={data.jobs?.length ?? 0} job={SYSTEM.jobsJob}>
        <table className="access-index access-system__table">
          <thead><tr><th scope="col">{SYSTEM.column.job}</th><th scope="col">{SYSTEM.column.runsAs}</th><th scope="col">{SYSTEM.column.needs}</th></tr></thead>
          <tbody>{(data.jobs ?? []).map(row => <tr key={row.id}>
            <th scope="row"><Link className="access-index__name access__id" to={linkTo({ kind: 'operation', id: row.id })}>{row.name ?? row.id}</Link></th>
            <td>{row.serviceId ? <span className="access__id">{row.serviceId}</span> : <span aria-hidden="true">–</span>}</td>
            <td>{row.permission ? <EntityLink kind="permission" id={row.permission} /> : <span aria-hidden="true">–</span>}</td>
          </tr>)}</tbody>
        </table>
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
  </div>;
}
