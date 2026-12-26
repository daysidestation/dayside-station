import React, { useContext, useState } from 'react';
import { Link } from 'react-router-dom';
import { LoadingState } from '@/lib/ui';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import AccessSearch from './AccessSearch.jsx';
import { ACCESS_HOME } from './accessLinks.js';
import ModeControl from './ModeControl.jsx';
import { AccessProblem, Facts, Section, policyNote } from './EntityPage.jsx';
import { PeriodNotJudged, RefusalsOverview, useRefusals } from './Refusals.jsx';
import { reasonText, useAccessModel } from './useAccessModel.js';
import './Access.scss';

const LIVE = {
  enforced: 'Decided by the access rules.',
  judged: 'Judged by warnings. Nothing is blocked.',
  open: 'Open. Nothing checks them.',
};

const figure = (value, reason) => value == null
  ? <><span className="access__unknown-figure">?</span> <span className="access__row-extra">{reasonText(reason)}</span></>
  : value.toLocaleString();

/** What the model cannot vouch for, so that "nothing to fix" is never read from a gap. */
export function NotChecked({ model, refusals = null, since = '24h' }) {
  const { unchecked, invalid, invalidContracts = [] } = model;
  return <Section title="Not checked" id="access-not-checked" job="What warnings cannot speak for. A quiet log does not cover these.">
    <Facts rows={[
      ['Routes the judge cannot speak for', figure(unchecked?.routes, unchecked?.reasons?.routes)],
      ['Routes with no reviewed rule', figure(unchecked?.withoutRule, unchecked?.reasons?.withoutRule)],
      ['Routes missing from the contracts', figure(unchecked?.undeclared, unchecked?.reasons?.undeclared)],
      ['Live connections', LIVE[model.liveState] ?? model.liveState],
      ['Operations with a contract error', invalid ? invalid.toLocaleString() : 'None'],
    ]} />
    {invalidContracts.length > 0 && <ul className="access__rows access__rows--problems">
      {invalidContracts.map(contract => <li key={contract.owner}>
        <span className="access__row-main"><span className="access__id">{contract.owner}</span>
          <span className="access__row-note">{contract.operations == null ? 'its operations could not be read' : `${contract.operations.toLocaleString()} operations listed without callers`}</span></span>
        <span className="access__row-why">{contract.errors?.[0] ?? 'The file could not be read.'}</span>
      </li>)}
    </ul>}
    <PeriodNotJudged resource={refusals} since={since} />
  </Section>;
}

/**
 * The Access overview: the mode, what the policy shown is, a search across the
 * whole model, and what is not checked.
 */
export default function AccessHome() {
  const { data: model, loading, error, reload } = useAccessModel();
  const scoped = useContext(PublicAuthContext)?.data?.sessionMode === 'scoped';
  const note = policyNote(model);
  // One period for the page: the refusals and what was not judged are the same report.
  const [since, setSince] = useState('24h');
  const refusals = useRefusals({ limit: 500 }, since, Boolean(model));
  return <div className="access">
    <header className="access__head">
      <h1 className="access__title">Access</h1>
      <p className="access__lede">Every API and UI view, the permission it needs, the roles that grant it, and the people, shared screens and background services that can use it.</p>
    </header>
    {loading && !model ? <LoadingState label="the access model" rows={5} />
      : error || !model ? <AccessProblem error={error} what="The access model" onRetry={reload} />
        : <>
          <section className="access__status" aria-label="Mode and policy">
            <ModeControl fallbackMode={model.mode} onChanged={reload} />
            <Facts rows={[
              ['Policy', model.policyRevision == null ? <><span className="access__unknown-figure">?</span> <span className="access__row-extra">{reasonText(model.reasons?.roles ?? 'policy_unavailable')}</span></>
                : model.policySaved ? <>Saved, revision {model.policyRevision} <Link className="access__row-extra" to={`${ACCESS_HOME}/history`}>History</Link></>
                  : 'Proposed. No policy has been saved yet.'],
              ['Member list', model.counts?.people == null ? null : model.rosterSaved ? 'Saved' : 'Read from the member profiles. It is not saved with the policy.'],
              ['Live connections', LIVE[model.liveState] ?? model.liveState],
            ]} />
          </section>
          {note && <p className="access__note" role="note">{note}</p>}
          <AccessSearch model={model} />
          <RefusalsOverview model={model} resource={refusals} since={since} onSince={setSince} />
          <NotChecked model={model} refusals={refusals} since={since} />
          <p className="access__related">
            <Link to={`${ACCESS_HOME}/new-role`}>Create a role</Link>{' '}
            <Link to={`${ACCESS_HOME}/history`}>Policy history</Link>{' '}
            {scoped && <><Link to="/admin/household/access">Change roles and assignments</Link>{' '}
              <Link to="/admin/developer/api-explorer">API Explorer</Link>{' '}</>}
            <Link to="/admin/household/members">Members</Link>{' '}
            <Link to="/admin/household/devices">Devices</Link>{' '}
            <Link to="/admin/household/screens">Screens</Link>{' '}
            <Link to="/admin/household/sessions">Sessions</Link>
          </p>
        </>}
  </div>;
}
