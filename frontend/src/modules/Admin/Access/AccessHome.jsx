import React from 'react';
import { Link } from 'react-router-dom';
import { IconChevronRight } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, HISTORY_PATH, LIST_PATH, WARNINGS_PATH } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import ModeControl from './ModeControl.jsx';
import { AccessProblem, Section } from './EntityPage.jsx';
import { describeRevision, whenSaved } from './PolicyHistory.jsx';
import { useRefusals } from './Refusals.jsx';
import { useAccessModel, useAccessRead } from './useAccessModel.js';
import { COMMON, HISTORY, KIND, LOG_NAME, MODE, OVERVIEW, capital, recentWords } from './words.js';
import './Access.scss';

const MOST = 5;
const NEED = OVERVIEW.need;

/**
 * What needs somebody next, most pressing first and at most five: each row is
 * there only while it is true, and each opens the page that lists what it counted.
 */
export function attention(model, report = null, { unread = false } = {}) {
  const rows = [];
  if (!model) return rows;
  if (!model.policySaved) rows.push({ key: 'policy', text: NEED.noPolicy, note: NEED.noPolicyNote, to: HISTORY_PATH });
  // A log that cannot be read is not a quiet one.
  if (model.mode !== 'off' && unread) rows.push({ key: 'unread', text: NEED.unread, note: NEED.unreadNote, to: WARNINGS_PATH });
  if (model.mode !== 'off' && report) {
    const classes = new Map((report.classTotals ?? []).map(row => [row.classification, row.count]));
    const refused = report.classTotals ? classes.get('real_refusal') ?? 0 : report.refusals ?? 0;
    if (refused) rows.push({ key: 'refused', text: NEED.refused(refused), note: NEED.lastDay, to: WARNINGS_PATH });
    const unknown = classes.get('identity_missing') ?? 0;
    if (unknown) rows.push({ key: 'unidentified', text: NEED.unidentified(unknown), note: NEED.lastDay, to: WARNINGS_PATH });
  }
  // Each figure is one that Not covered shows, so the row and the part it opens say the same numbers.
  const [selfChecked, noRule] = [model.unchecked?.routes ?? 0, model.unchecked?.withoutRule ?? 0];
  if (selfChecked || noRule) rows.push({ key: 'uncovered', text: NEED.uncovered(selfChecked, noRule), to: `${WARNINGS_PATH}#not-covered` });
  const broken = model.invalidContracts?.length ?? 0;
  if (broken) rows.push({ key: 'contracts', text: NEED.contracts(broken), to: `${WARNINGS_PATH}#not-covered` });
  const unpaired = (model.index?.screens ?? []).filter(row => !row.paired).length;
  if (unpaired) rows.push({ key: 'screens', text: NEED.unpaired(unpaired), to: LIST_PATH.screen });
  return rows.slice(0, MOST);
}

const newestFirst = policy => [...(policy?.history ?? [])].sort((a, b) => b.at - a.at || (b.newRevision ?? b.revision ?? 0) - (a.newRevision ?? a.revision ?? 0));
const labelOf = row => (row.kind === 'membership' ? HISTORY.place : HISTORY.revision(row.kind === 'published' ? row.newRevision : row.revision));

/** The newest thing the history records, or null when there is none to show. */
export function lastChange(policy) {
  const [row] = newestFirst(policy);
  if (!row) return null;
  return { what: labelOf(row), at: row.at, text: row.sentence ?? describeRevision(row) };
}

const RECENT = 5;
/** How many there are of each kind, each count the way into its list. A count the server did not give is left out. */
export function kindCounts(model) {
  const counts = model?.counts ?? {};
  return [['person', counts.people], ['screen', model?.index?.screens?.length ?? counts.screens], ['service', counts.services], ['role', counts.roles],
    ['permission', counts.permissions], ['operation', counts.apis], ['view', counts.views]]
    .filter(([, value]) => Number.isFinite(value)).map(([kind, value]) => ({ kind, label: KIND[kind].many, value, to: LIST_PATH[kind] }));
}

/**
 * The Access overview, one composed screen: the mode,
 * what needs somebody next and the last few changes, with how many there are
 * of each kind beside them. Each line opens the page behind it.
 */
export default function AccessHome() {
  const { data: model, loading, error, reload } = useAccessModel();
  const shell = useAccessShell();
  const refusals = useRefusals({ limit: 1 }, '24h', Boolean(model) && model.mode !== 'off');
  const policy = useAccessRead(model ? ACCESS_API : null, LOG_NAME.policy);
  const rows = attention(model, refusals.data, { unread: Boolean(refusals.error) });
  const recent = newestFirst(policy.data).slice(0, RECENT);
  const kinds = kindCounts(model);
  const reading = loading && !model;
  const failed = !reading && Boolean(error || !model);
  return <div className="access access--overview">
    <header className="access__head"><h1 className="access__title">{OVERVIEW.title}</h1></header>
    {reading && <LoadingState label={COMMON.thing.model} rows={5} />}
    {failed && <AccessProblem error={error} what={capital(COMMON.thing.model)} onRetry={reload} />}
    {!reading && !failed && <div className="access-over">
          <div className="access-over__main">
            <section className="access-over__mode" aria-label={MODE.label} id="mode">
              <ModeControl fallbackMode={model.mode} onChanged={() => { reload(); shell.reloadModel(); }} />
            </section>
            <Section title={OVERVIEW.attention}>
              {rows.length ? <ul className="access-over__rows">{rows.map(row => <li key={row.key}>
                <Link to={row.to}>{row.text}</Link>{row.note && <span className="access-over__note">{row.note}</span>}
                <IconChevronRight className="access-over__leads" size={16} stroke={2} aria-hidden="true" />
              </li>)}</ul> : <p className="access__none">{OVERVIEW.nothing}</p>}
            </Section>
            {policy.data && <Section title={OVERVIEW.recent} aside={recent.length ? <Link className="access__section-link" to={HISTORY_PATH}>{HISTORY.title}</Link> : null}>
              {recent.length ? <ol className="access-over__changes">{recent.map(row => <li key={row.receipt ?? row.at}>
                <Link to={`${HISTORY_PATH}?rev=${encodeURIComponent(row.receipt ?? '')}`}>
                  <span className="access-over__note" title={whenSaved(row.at)}>{recentWords(row.at)}</span>
                  <span className="access-over__label">{labelOf(row)}</span>
                  <span className="access-over__words">{row.sentence ?? describeRevision(row)}</span>
                </Link>
              </li>)}</ol> : <p className="access__none">{OVERVIEW.unpublished}</p>}
            </Section>}
          </div>
          {kinds.length > 0 && <nav className="access-over__kinds" aria-label={OVERVIEW.kinds}>
            <h2>{OVERVIEW.kinds}</h2>
            <ul>{kinds.map(row => <li key={row.kind}><Link to={row.to}><span>{row.label}</span><b>{row.value.toLocaleString()}</b></Link></li>)}</ul>
          </nav>}
        </div>}
  </div>;
}
