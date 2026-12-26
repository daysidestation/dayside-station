import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { UnstyledButton } from '@mantine/core';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, linkTo } from './accessLinks.js';
import { AccessProblem, Facts, Figures, Section } from './EntityPage.jsx';
import { PeriodNotJudged, PeriodRoutes, RefusalsOverview, useRefusals } from './Refusals.jsx';
import { reasonText, useAccessModel, useAccessRead } from './useAccessModel.js';
import { WARN, WORD } from './words.js';

const LIVE = {
  enforced: 'Decided by the access rules.',
  judged: 'Checked by warnings. Nothing is refused.',
  open: 'Open. Nothing checks them.',
};

const figure = (value, reason) => value == null
  ? <><span className="access__unknown-figure">?</span> <span className="access__row-extra">{reasonText(reason)}</span></>
  : <b className="access__figure">{value.toLocaleString()}</b>;

const treeOf = params => `${ACCESS_API}/operation-tree?${new URLSearchParams(params)}`;

/** The APIs of one group that check for themselves. The server lists a group's APIs, a thousand at most, and marks these. */
function SelfCheckedOf({ group }) {
  const read = useAccessRead(treeOf({ channel: 'http', group: group.id, rows: 1 }), 'APIs');
  const rows = (read.data?.items ?? []).filter(row => row.unchecked);
  if (read.error) return <li className="access__none">{WARN.groupUnread(group.label)}</li>;
  if (!rows.length) return null;
  return <li>
    <span className="access-selfcheck__group">{group.label}<span className="access__count">{rows.length}</span></span>
    <ul>{rows.map(row => <li key={row.id}><Link className="access__id" to={linkTo({ kind: 'operation', id: row.id })}>{row.operation ?? row.id}</Link></li>)}</ul>
    {read.data.total > read.data.items.length && <p className="access__row-note">{WARN.groupCut(read.data.items.length)}</p>}
  </li>;
}

/** The list behind "APIs that check for themselves": read only once it is opened, a group at a time. */
function SelfChecked() {
  const outline = useAccessRead(treeOf({ channel: 'http' }), 'APIs');
  if (outline.error) return <p className="access__none">{WARN.listUnread}</p>;
  if (!outline.data) return <LoadingState label={WARN.loading} rows={2} />;
  return <ul className="access-selfcheck" id="self-checked" aria-label={WARN.selfChecked}>
    {(outline.data.groups ?? []).map(group => <SelfCheckedOf key={group.id} group={group} />)}
    {/* A server that marks none of them leaves the count without its list: say so, never an empty space. */}
    <li className="access-selfcheck__none">{WARN.listNone}</li>
  </ul>;
}

/** What warnings cannot vouch for, so that "nothing to fix" is never read from a gap. Each figure with a list behind it opens the list. */
export function NotCovered({ model, refusals = null, since = '24h' }) {
  const { unchecked, invalid, invalidContracts = [] } = model;
  const [listed, setListed] = useState(false);
  // The figure is the way to its list where there is one to open.
  let selfChecked = figure(unchecked?.routes, unchecked?.reasons?.routes);
  if (unchecked?.routes) {
    selfChecked = <UnstyledButton className="access__figure access__figure--opens" aria-expanded={listed} aria-controls="self-checked"
      onClick={() => setListed(open => !open)}>{unchecked.routes.toLocaleString()}</UnstyledButton>;
  }
  let broken = <b className="access__figure">{invalid ? invalid.toLocaleString() : WARN.none}</b>;
  if (invalid && invalidContracts.length) broken = <a className="access__figure access__figure--opens" href="#contract-errors">{invalid.toLocaleString()}</a>;
  return <Section title={WORD.notCovered} id="not-covered" job="What warnings cannot vouch for. A quiet log does not cover these.">
    <div className="access__split">
      <div>
        <h3>In the code and contracts</h3>
        <Figures rows={[
          [WARN.selfChecked, selfChecked],
          ['APIs with no reviewed rule', figure(unchecked?.withoutRule, unchecked?.reasons?.withoutRule)],
          ['APIs missing from the contracts', figure(unchecked?.undeclared, unchecked?.reasons?.undeclared)],
          ['APIs with a contract error', broken],
        ]} />
        <Facts rows={[['Live connections', LIVE[model.liveState] ?? model.liveState]]} />
        {listed && <SelfChecked />}
      </div>
      <PeriodNotJudged resource={refusals} since={since} />
    </div>
    {invalidContracts.length > 0 && <ul className="access__rows access__rows--problems" id="contract-errors" aria-label={WARN.contractErrors}>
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
