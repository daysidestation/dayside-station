import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, TextInput } from '@mantine/core';
import { LoadingState, StateMessage } from '@/lib/ui';
import { ACCESS_HOME, KIND_WORD, channelWord, kindOfOperation, linkTo } from './accessLinks.js';
import { describeAccessError, useAccessModel } from './useAccessModel.js';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import './Access.scss';

export const PAGE_SIZE = 25;

/** What the policy shown is, in the current mode. Null when the access rules decide. */
export function policyNote(model) {
  if (!model || model.mode === 'enforce') return null;
  const saved = model.policySaved && model.policyRevision != null ? `the saved policy, revision ${model.policyRevision}` : null;
  if (model.mode === 'off') return saved ? `This is ${saved}. It is not used while the station is in Off, and nothing is enforced.`
    : 'This is the policy WARN would save. Nothing is enforced.';
  if (!saved) return 'This is a proposed policy: the one warnings judge by until a policy is saved. Nothing is enforced.';
  return `Warnings judge requests by ${saved}, and log what it would refuse. Nothing is blocked.`;
}

/** A failed read, said plainly, with the next step. */
export function AccessProblem({ error, what, onRetry }) {
  const problem = describeAccessError(error, what);
  return <StateMessage state={problem.kind === 'missing' ? 'empty' : 'error'} role={problem.kind === 'missing' ? 'status' : 'alert'}
    title={problem.title} detail={problem.detail}>
    <div className="access__actions">
      {problem.kind !== 'missing' && problem.kind !== 'refused' && onRetry
        && <Button size="xs" variant="default" onClick={onRetry}>Retry</Button>}
      {problem.kind !== 'refused' && <Link to={ACCESS_HOME}>Search the access model</Link>}
    </div>
  </StateMessage>;
}

/**
 * A titled part of a page. `job` says what the part answers. `width` is the
 * share of a wide page it takes (`half`, `third`, `two-thirds`), so short
 * parts sit side by side; on a narrow page every part is the full width.
 */
export function Section({ title, count, job, id, width = null, children }) {
  return <section className={`access__section${width ? ` access__section--${width}` : ''}`} aria-label={title} id={id}>
    <h2>{title}{count != null && <span className="access__count">{count}</span>}</h2>
    {job && <p className="access__job">{job}</p>}
    {children}
  </section>;
}

/** Label and value pairs describing the entity itself. Rows with no value are left out. */
export function Facts({ rows }) {
  return <dl className="access__facts">
    {rows.filter(row => row && row[1] != null && row[1] !== false).map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}
  </dl>;
}

/** A count with what it counts: the number carries the weight, the words say of what. */
export function Figure({ count, one, many = one + 's', children }) {
  return <><b className="access__figure">{Number(count).toLocaleString()}</b> {count === 1 ? one : many}{children}</>;
}

/** Label and value pairs that are counts: each a figure with its label under it, several to a line. */
export function Figures({ rows }) {
  return <dl className="access__facts access__facts--figures">
    {rows.filter(row => row && row[1] != null && row[1] !== false).map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}
  </dl>;
}

/** A path with a place to break after each slash, so a long one wraps between its parts and not inside a word. */
export const soft = text => (typeof text === 'string'
  ? text.split('/').flatMap((part, index, parts) => [index ? <wbr key={index} /> : null, index < parts.length - 1 ? `${part}/` : part])
  : text);

/** A neighbour, always through linkTo. */
export function EntityLink({ kind, id, children, mono = true }) {
  return <Link className={mono ? 'access__id' : undefined} to={linkTo({ kind, id })}>{children ?? id}</Link>;
}

/** A comma-free run of neighbour links, or the word for none. */
export function LinkRun({ kind, ids, none = 'none' }) {
  if (!ids?.length) return <span className="access__none">{none}</span>;
  return <span className="access__run">{ids.map(id => <EntityLink key={id} kind={kind} id={id} />)}</span>;
}

/**
 * A list that never renders more than one page of rows. A filter appears once
 * the list is longer than a page. `renderList` draws a page that is not a
 * plain list of rows (services that each open, say).
 */
export function PagedRows({ rows, renderRow, textOf, label, none = 'none', pageSize = PAGE_SIZE, className = '', renderList = null }) {
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => !words.length ? rows
    : rows.filter(row => { const text = textOf(row).toLowerCase(); return words.every(word => text.includes(word)); }),
  [rows, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return <p className="access__none">{none}</p>;
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages - 1);
  const slice = shown.slice(current * pageSize, (current + 1) * pageSize);
  return <div className="access__paged">
    {rows.length > pageSize && <TextInput size="xs" className="access__filter" aria-label={`Filter ${label}`}
      placeholder={`Filter ${rows.length.toLocaleString()} ${label}`} value={filter}
      onChange={event => { setFilter(event.currentTarget.value); setPage(0); }} />}
    {slice.length ? (renderList ? renderList(slice) : <ul className={`access__rows${className ? ' ' + className : ''}`}>{slice.map(renderRow)}</ul>)
      : <p className="access__none">Nothing matches “{filter}”.</p>}
    <Pager page={current} pages={pages} total={shown.length} pageSize={pageSize} onPage={setPage} label={label} />
  </div>;
}

export function Pager({ page, pages, total, pageSize, onPage, label }) {
  if (pages <= 1) return null;
  const first = page * pageSize + 1;
  const last = Math.min(total, (page + 1) * pageSize);
  return <div className="access__pager">
    <span>{first.toLocaleString()} to {last.toLocaleString()} of {total.toLocaleString()} {label}</span>
    <Button size="xs" variant="subtle" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</Button>
    <Button size="xs" variant="subtle" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</Button>
  </div>;
}

export const ACCESS_WORD = { protected: null, public: 'open to anyone', refused: 'closed to everyone', invalid: 'contract error' };

/** One operation as a row: what it is, what it needs, and anything odd about it. */
export function OperationRow({ row, reason = null, showPermission = false }) {
  const flag = ACCESS_WORD[row.access];
  return <li>
    <span className="access__row-main">
      <EntityLink kind={kindOfOperation(row)} id={row.id}>{soft(row.operation)}</EntityLink>
      <span className="access__row-note">{channelWord(row.channel)}
        {flag && <em className={`access__flag access__flag--${row.access}`}>{flag}</em>}
        {row.unchecked && <em className="access__flag access__flag--unchecked">not judged</em>}
      </span>
    </span>
    {showPermission && <span className="access__row-why">{row.action
      ? <>needs <EntityLink kind="permission" id={row.action} /></> : 'no permission'}</span>}
    {reason && <span className="access__row-why">{reason}</span>}
  </li>;
}

/**
 * The frame every entity page shares: what kind of thing this is, its name,
 * what the policy shown means in the current mode, and honest states.
 */
const MODEL_KEPT_MS = 5500;
export default function EntityPage({ kind, id, resource, title, published = null, children }) {
  const { data, loading, error, reload } = resource;
  const model = useAccessModel();
  // `published` is the revision an editor on the page just saved: the summary is read again, and once more when the server's copy has caught up.
  useEffect(() => {
    if (published == null) return undefined;
    model.reload();
    const later = setTimeout(() => model.reload(), MODEL_KEPT_MS);
    return () => clearTimeout(later);
  }, [published]); // eslint-disable-line react-hooks/exhaustive-deps
  const word = typeof kind === 'function' ? (data ? kind(data) : null) : KIND_WORD[kind];
  // The crumb for the kind has no page of its own; the entity's crumb reads as its id.
  const base = `${ACCESS_HOME}/${typeof kind === 'function' ? 'operation' : kind}`;
  useBreadcrumbLabel(base, null);
  useBreadcrumbLabel(`${base}/${encodeURIComponent(id)}`, id);
  const note = policyNote(model.data);
  return <div className="access access--entity">
    {loading && !data ? <LoadingState label={id} />
      : error || !data ? <>
        <h1 className="access__name">{id}</h1>
        <AccessProblem error={error} what={`“${id}”`} onRetry={reload} />
      </> : <div className="access__page">
        <header className="access__head">
          <p className="access__kind">{word}</p>
          <h1 className="access__name">{soft(title ? title(data) : id)}</h1>
          {note && <p className="access__note" role="note">{note}</p>}
        </header>
        {children(data, model.data)}
      </div>}
  </div>;
}
