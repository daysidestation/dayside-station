import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { LoadingState } from '@/lib/ui';
import { AccessProblem, Facts, Figures, Section } from './EntityPage.jsx';
import { PeriodNotJudged, PeriodRoutes, RefusalsOverview, useRefusals } from './Refusals.jsx';
import { reasonText, useAccessModel } from './useAccessModel.js';
import { WORD } from './words.js';

const LIVE = {
  enforced: 'Decided by the access rules.',
  judged: 'Checked by warnings. Nothing is refused.',
  open: 'Open. Nothing checks them.',
};

const figure = (value, reason) => value == null
  ? <><span className="access__unknown-figure">?</span> <span className="access__row-extra">{reasonText(reason)}</span></>
  : <b className="access__figure">{value.toLocaleString()}</b>;

/** What warnings cannot vouch for, so that "nothing to fix" is never read from a gap. */
export function NotCovered({ model, refusals = null, since = '24h' }) {
  const { unchecked, invalid, invalidContracts = [] } = model;
  return <Section title={WORD.notCovered} id="not-covered" job="What warnings cannot vouch for. A quiet log does not cover these.">
    <div className="access__split">
      <div>
        <h3>In the code and contracts</h3>
        <Figures rows={[
          ['APIs that check for themselves', figure(unchecked?.routes, unchecked?.reasons?.routes)],
          ['APIs with no reviewed rule', figure(unchecked?.withoutRule, unchecked?.reasons?.withoutRule)],
          ['APIs missing from the contracts', figure(unchecked?.undeclared, unchecked?.reasons?.undeclared)],
          ['APIs with a contract error', invalid ? <b className="access__figure">{invalid.toLocaleString()}</b> : <b className="access__figure">None</b>],
        ]} />
        <Facts rows={[['Live connections', LIVE[model.liveState] ?? model.liveState]]} />
      </div>
      <PeriodNotJudged resource={refusals} since={since} />
    </div>
    {invalidContracts.length > 0 && <ul className="access__rows access__rows--problems">
      {invalidContracts.map(contract => <li key={contract.owner}>
        <span className="access__row-main"><span className="access__id">{contract.owner}</span>
          <span className="access__row-note">{contract.operations == null ? 'its APIs could not be read' : `${contract.operations.toLocaleString()} APIs listed without who can use them`}</span></span>
        <span className="access__row-why">{contract.errors?.[0] ?? 'The file could not be read.'}</span>
      </li>)}
    </ul>}
    <PeriodRoutes resource={refusals} since={since} />
  </Section>;
}

/** `/admin/access/warnings`: what Enforce would refuse, and what warnings do not cover. One period for both: they are the same report. */
export default function WarningsPage() {
  const { data: model, loading, error, reload } = useAccessModel();
  const [since, setSince] = useState('24h');
  const refusals = useRefusals({ limit: 500 }, since, Boolean(model));
  const { hash } = useLocation();
  // An address that names the second part opens the page at it.
  useEffect(() => { if (hash === '#not-covered' && model) document.getElementById('not-covered')?.scrollIntoView?.({ block: 'start' }); }, [hash, Boolean(model)]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="access access--warnings">
    <header className="access__head"><h1 className="access__title">Warnings</h1></header>
    {loading && !model ? <LoadingState label="the access model" rows={5} />
      : error || !model ? <AccessProblem error={error} what="The access model" onRetry={reload} />
        : <>
          <RefusalsOverview model={model} resource={refusals} since={since} onSince={setSince} />
          <NotCovered model={model} refusals={refusals} since={since} />
        </>}
  </div>;
}
