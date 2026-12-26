import React from 'react';
import { Link } from 'react-router-dom';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, HISTORY_PATH, LIST_PATH, WARNINGS_PATH } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import ModeControl from './ModeControl.jsx';
import { AccessProblem, Section } from './EntityPage.jsx';
import { describeRevision, whenSaved } from './PolicyHistory.jsx';
import { useRefusals } from './Refusals.jsx';
import { useAccessModel, useAccessRead } from './useAccessModel.js';
import './Access.scss';

const MOST = 5;
const count = (value, one, many = one + 's') => `${value.toLocaleString()} ${value === 1 ? one : many}`;

/**
 * What needs somebody next, most pressing first and at most five: each row is
 * there only while it is true, and each opens the page that lists what it counted.
 */
export function attention(model, report = null, { unread = false } = {}) {
  const rows = [];
  if (!model) return rows;
  if (!model.policySaved) rows.push({ key: 'policy', text: 'No policy is saved yet', note: 'warnings use a proposed one until one is saved', to: HISTORY_PATH });
  // A log that cannot be read is not a quiet one.
  if (model.mode !== 'off' && unread) rows.push({ key: 'unread', text: 'The warning log could not be read', note: 'so what Enforce would refuse is not known', to: WARNINGS_PATH });
  if (model.mode !== 'off' && report) {
    const classes = new Map((report.classTotals ?? []).map(row => [row.classification, row.count]));
    const refused = report.classTotals ? classes.get('real_refusal') ?? 0 : report.refusals ?? 0;
    if (refused) rows.push({ key: 'refused', text: `${count(refused, 'request')} would be refused by Enforce`, note: 'last 24 hours', to: WARNINGS_PATH });
    const unknown = classes.get('identity_missing') ?? 0;
    if (unknown) rows.push({ key: 'unidentified', text: `${count(unknown, 'request')} did not say who or what sent ${unknown === 1 ? 'it' : 'them'}`, note: 'last 24 hours', to: WARNINGS_PATH });
  }
  const uncovered = (model.unchecked?.routes ?? 0) + (model.unchecked?.withoutRule ?? 0);
  if (uncovered) rows.push({ key: 'uncovered', text: `${count(uncovered, 'API')} ${uncovered === 1 ? 'is' : 'are'} not covered by warnings`, to: `${WARNINGS_PATH}#not-covered` });
  const broken = model.invalidContracts?.length ?? 0;
  if (broken) rows.push({ key: 'contracts', text: `${count(broken, 'app')} ${broken === 1 ? 'has' : 'have'} a contract error`, to: `${WARNINGS_PATH}#not-covered` });
  const unpaired = (model.index?.screens ?? []).filter(row => !row.paired).length;
  if (unpaired) rows.push({ key: 'screens', text: `${count(unpaired, 'screen')} ${unpaired === 1 ? 'is' : 'are'} not paired`, to: LIST_PATH.screen });
  return rows.slice(0, MOST);
}

/** The newest thing the history records, or null when there is none to show. */
export function lastChange(policy) {
  const [row] = [...(policy?.history ?? [])].sort((a, b) => b.at - a.at || (b.newRevision ?? b.revision ?? 0) - (a.newRevision ?? a.revision ?? 0));
  if (!row) return null;
  return { what: row.kind === 'membership' ? 'Place' : `Revision ${row.kind === 'published' ? row.newRevision : row.revision}`, at: row.at, text: describeRevision(row) };
}

/**
 * The Access overview: what state access is in now, and what needs attention
 * next. Search, the lists, the warnings and the history are places in the bar.
 */
export default function AccessHome() {
  const { data: model, loading, error, reload } = useAccessModel();
  const shell = useAccessShell();
  const refusals = useRefusals({ limit: 1 }, '24h', Boolean(model) && model.mode !== 'off');
  const policy = useAccessRead(model ? ACCESS_API : null, 'access policy');
  const rows = attention(model, refusals.data, { unread: Boolean(refusals.error) });
  const last = lastChange(policy.data);
  return <div className="access access--overview">
    <header className="access__head"><h1 className="access__title">Access</h1></header>
    {loading && !model ? <LoadingState label="the access model" rows={5} />
      : error || !model ? <AccessProblem error={error} what="The access model" onRetry={reload} />
        : <>
          <section className="access-over__mode" aria-label="Mode" id="mode">
            <ModeControl fallbackMode={model.mode} onChanged={() => { reload(); shell.reloadModel(); }} />
          </section>
          <Section title="Needs attention">
            {rows.length ? <ul className="access-over__rows">{rows.map(row => <li key={row.key}>
              <Link to={row.to}>{row.text}</Link>{row.note && <span className="access-over__note">{row.note}</span>}
            </li>)}</ul> : <p className="access__none">Nothing needs attention.</p>}
          </Section>
          {policy.data && <Section title="Last change">
            {last ? <p className="access-over__last"><b>{last.what}</b><span className="access-over__note">{whenSaved(last.at)}</span>
              <span>{last.text}</span><Link to={HISTORY_PATH}>History</Link></p>
              : <p className="access__none">Nothing has been published yet.</p>}
          </Section>}
        </>}
  </div>;
}
