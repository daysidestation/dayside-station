import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, TextInput } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { LoadingState, StateMessage } from '@/lib/ui';
import { httpRequest } from './endpoints.js';
import { ACCESS_HOME, KIND_WORD, channelWord, kindOfOperation, linkTo } from './accessLinks.js';
import { ACCESS_STATE, COMMON, HEADING, PROBLEM, REFUSAL, REVIEW, TREE, VERB, WORD, quoted } from './words.js';
import { WarningsTold, useAccessShell, useNameOf } from './accessShell.js';
import { describeAccessError, useAccessModel } from './useAccessModel.js';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import './Access.scss';
import './AccessEntity.scss';

export const PAGE_SIZE = 25;

/** A failed read, said plainly, with the next step. */
export function AccessProblem({ error, what, onRetry }) {
  const problem = describeAccessError(error, what);
  return <StateMessage state={problem.kind === 'missing' ? 'empty' : 'error'} role={problem.kind === 'missing' ? 'status' : 'alert'}
    title={problem.title} detail={problem.detail}>
    <div className="access__actions">
      {problem.kind !== 'missing' && problem.kind !== 'refused' && onRetry
        && <Button size="xs" variant="default" onClick={onRetry}>{COMMON.retry}</Button>}
      {problem.kind !== 'refused' && <Link to={ACCESS_HOME}>{PROBLEM.overview}</Link>}
    </div>
  </StateMessage>;
}

/**
 * A titled part of a page. Entity pages take `title` from HEADING, so every
 * page has the same parts in the same order. `tail` finishes the heading where
 * the part needs saying whose it is; `count` sits beside it, `aside` at its
 * right (a period switch, say). `job` is one muted line under it.
 */
export function Section({ title, tail = null, count, job, id, width = null, aside = null, children }) {
  // A link to this part of the page (`#id`) brings it into view.
  const part = useRef(null);
  const { hash } = useLocation();
  useEffect(() => { if (id && hash === `#${id}`) part.current?.scrollIntoView?.({ block: 'start' }); }, [id, hash]);
  return <section ref={part} className={'access__section' + (width ? ' access__section--' + width : '')} aria-label={title} id={id}>
    <div className="access__section-head"><h2>{title}{tail && <span className="access__section-tail"> {tail}</span>}{count != null && <span className="access__count">{count}</span>}</h2>{aside}</div>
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

/** A path with a place to break after each slash, so a long one wraps between its parts and not inside a word. The first slash stays with the first part. A link that uses it is labelled with the plain path. */
export const soft = text => (typeof text === 'string'
  ? text.split('/').flatMap((part, index, parts) => [/\S$/.test(parts[index - 1] ?? '') ? <wbr key={index} /> : null, parts.length - 1 > index ? `${part}/` : part])
  : text);

export function RequestName({ row, methodOnly = false }) {
  const request = httpRequest(row);
  if (!request) return soft(row.operation);
  return <span className="access-request">
    <span className="access-request__method" data-method={request.method}>{request.method}</span>
    {!methodOnly && <span className="access-request__path">{soft(request.path)}</span>}
  </span>;
}

/** Even declarations with the same verb and path have their own address and name. */
export function OperationLink({ row, className = 'access__id', current = false, methodOnly = false, repeated = false }) {
  const name = repeated ? row.operation + ' · ' + row.id : row.operation;
  return <Link className={className} to={linkTo({ kind: kindOfOperation(row), id: row.id })}
    title={name} aria-label={name} aria-current={current ? 'page' : undefined}>
    <RequestName row={row} methodOnly={methodOnly} />
    {repeated && <span className="access__row-extra">{row.id}</span>}
  </Link>;
}

// One exact address from endpoints(). A matching branch directly above
// already names it. Every method still announces the complete request.
export function OperationLinks({ items, under = '', selected, className }) {
  const first = items[0];
  const request = httpRequest(first);
  const named = Boolean(under && request?.path === '/' + under);
  if (items.length === 1) return <OperationLink className={className} row={first} current={first.id === selected} methodOnly={named} />;
  return <div className="access-request-set access__id" role="group" aria-label={request.address}>
    {!named && <span className="access-request__path">{soft(request.path)}</span>}
    <div className="access-request-set__methods">{items.map(row =>
      <OperationLink key={row.id} row={row} current={row.id === selected} methodOnly
        repeated={items.some(other => other !== row && other.operation === row.operation)} />)}
    </div>
  </div>;
}

/** A permission's id with a place to break after each dot, under the same rule. */
export const softId = id => id.split(/(?<=\.)/).flatMap((part, index) => (index ? [<wbr key={index} />, part] : [part]));

/** How a row of "gets access through" stands. In a column of its own, or in Edit, where the buttons have that room, beside the name. */
export const Standing = ({ here, children }) => (here ? <span className="access-through__state">{children}</span> : null);

/**
 * A neighbour, always through linkTo. A person, a screen, a service or a role
 * is shown by its name with the id muted beside it; anything without a name is
 * its id. `bare` leaves the id out where the row already says it. `label` is the
 * spoken name where `children` carry places to break.
 */
/** An id that only spells the name again tells nothing more. */
export const spells = (name, id) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') === id;

export function EntityLink({ kind, id, children, label, mono = true, bare = false }) {
  const name = useNameOf()(kind, id);
  const plain = children == null && kind === 'permission';
  if (children != null || !name) return <Link className={mono ? 'access__id' : undefined} to={linkTo({ kind, id })} aria-label={label ?? (plain ? id : undefined)}>{children ?? (plain ? softId(id) : id)}</Link>;
  return <span className="access__named"><Link to={linkTo({ kind, id })}>{name}</Link>{!bare && !spells(name, id) && <span className="access__id access__named-id">{id}</span>}</span>;
}

/** A comma-free run of neighbour links, or the word for none. */
export function LinkRun({ kind, ids, none = COMMON.none }) {
  if (!ids?.length) return <span className="access__none">{none}</span>;
  return <span className="access__run">{ids.map(id => <EntityLink key={id} kind={kind} id={id} />)}</span>;
}

/**
 * A list that never renders more than one page of rows. A filter appears once
 * the list is longer than a page. `renderList` draws a page that is not a
 * plain list of rows (services that each open, say).
 */
export function PagedRows({ rows, renderRow, textOf, label, none = COMMON.none, pageSize = PAGE_SIZE, className = '', renderList = null }) {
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
    {rows.length > pageSize && <TextInput size="xs" className="access__filter" aria-label={TREE.filter(label)}
      placeholder={COMMON.filterCount(rows.length, label)} value={filter}
      onChange={event => { setFilter(event.currentTarget.value); setPage(0); }} />}
    {slice.length ? (renderList ? renderList(slice) : <ul className={`access__rows${className ? ' ' + className : ''}`}>{slice.map(renderRow)}</ul>)
      : <p className="access__none">{TREE.nothingMatches(filter)}</p>}
    <Pager page={current} pages={pages} total={shown.length} pageSize={pageSize} onPage={setPage} label={label} />
  </div>;
}

export function Pager({ page, pages, total, pageSize, onPage, label }) {
  if (pages <= 1) return null;
  const first = page * pageSize + 1;
  const last = Math.min(total, (page + 1) * pageSize);
  return <div className="access__pager">
    <span>{COMMON.range(first, last, total, label)}</span>
    <Button size="xs" variant="subtle" disabled={page === 0} onClick={() => onPage(page - 1)}>{COMMON.previous}</Button>
    <Button size="xs" variant="subtle" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>{COMMON.next}</Button>
  </div>;
}

export const ACCESS_WORD = ACCESS_STATE;

/** One operation as a row: what it is, what it needs, and anything odd about it. */
export function OperationRow({ row, reason = null, showPermission = false, repeated = false }) {
  const flag = ACCESS_WORD[row.access];
  return <li>
    <span className="access__row-main">
      <OperationLink row={row} repeated={repeated} />
      <span className="access__row-note">{channelWord(row.channel)}
        {flag && <em className={`access__flag access__flag--${row.access}`}>{flag}</em>}
        {row.unchecked && <em className="access__flag access__flag--unchecked">{WORD.notCovered.toLowerCase()}</em>}
      </span>
    </span>
    {showPermission && <span className="access__row-why">{row.action
      ? <>{HEADING.needs.toLowerCase()} <EntityLink kind="permission" id={row.action} /></> : TREE.noPermission}</span>}
    {reason && <span className="access__row-why">{reason}</span>}
  </li>;
}

/**
 * Where a page is edited from, or why it is not: always the same spot, at the
 * right of the name. `can` shows Edit (Cancel while editing, which leaves
 * without publishing); otherwise `reason` is said in two or three words.
 * `done` is what the last publish did, with the way to undo it.
 */
export function EditSlot({ can: may = false, on = false, onEdit, onCancel, reason: why = null, done = null, busy = false }) {
  const { lock } = useAccessShell();
  const can = may && !lock, reason = lock ? REVIEW.lockWord[lock.reason] : why;
  return <div className="access-head__edit">
    {done && <span className="access-head__done" role="status">{done.text}
      {done.onUndo && !lock && <Button size="compact-xs" variant="subtle" disabled={busy} onClick={done.onUndo}>{COMMON.undo}</Button>}{done.extra}</span>}
    {can ? <Button size="xs" variant={on ? 'subtle' : 'default'} onClick={on ? onCancel : onEdit}>{on ? VERB.cancel : VERB.edit}</Button>
      : reason && <span className="access-head__fixed">{reason}</span>}
  </div>;
}

/**
 * The frame every entity page shares. The header carries identity and state:
 * the kind, the name, then the id and two or three words of state, then one
 * sentence written from the data. Under it the page's parts, which take their
 * headings from HEADING, and the review that every edit ends in.
 *
 * `head(data, model)` gives `{ name, states, summary, edit }`.
 */
// Pages long enough that their warnings are far below the name: the header says how many there are and leads to them.
const SAYS_WARNINGS = ['person', 'role'];
export default function EntityPage({ kind, id, resource, title, head = null, dock = null, children }) {
  const { data, loading, error, reload } = resource;
  const model = useAccessModel();
  const nameOf = useNameOf();
  const [warned, setWarned] = useState(null);
  const word = typeof kind === 'function' ? (data ? kind(data) : null) : KIND_WORD[kind];
  const linkKind = typeof kind === 'function' ? 'operation' : kind;
  const parts = data && head ? head(data, model.data) : {};
  const name = parts.name ?? nameOf(linkKind, id) ?? (data?.name && data.name !== id ? data.name : null) ?? (data?.label && data.label !== id ? data.label : null);
  const shown = title && data ? title(data) : id;
  const request = !name && linkKind === 'operation' && httpRequest(data);
  // The entity's crumb reads as its name; the crumb before it is the list of its kind.
  useBreadcrumbLabel([ACCESS_HOME, linkKind, encodeURIComponent(id)].join('/'), name ?? shown);
  const reading = loading && !data;
  const failed = !reading && Boolean(error || !data);
  return <div className="access access--entity">
    {reading && <LoadingState componentId="EntityPage" regionId="list" placeholder={EntityPageListShape} label={id} />}
    {failed && <>
      <h1 className="access__name">{id}</h1>
      <AccessProblem error={error} what={quoted(id)} onRetry={reload} />
    </>}
    {!reading && !failed && <div className="access__page">
        <header className="access__head access-head">
          <p className="access__kind">{word}</p>
          <div className="access-head__top">
            <h1 className={name ? 'access__name access__name--words' : 'access__name'} aria-label={request ? shown : undefined}>
              {request ? <RequestName row={data} /> : name ?? soft(shown)}
            </h1>
            {parts.edit}
          </div>
          <p className="access-head__state">
            {(name || title) && <span className="access__id">{id}</span>}
            {(parts.states ?? []).filter(Boolean).map((state, index) => <span key={index}>{state}</span>)}
          </p>
          {parts.summary && <p className="access-head__summary">{parts.summary}</p>}
          {warned && SAYS_WARNINGS.includes(kind) && <a className="access-head__warnings" href="#warnings">{REFUSAL.jump(warned.total, warned.requests)}<IconChevronDown size={14} stroke={2} aria-hidden="true" /></a>}
        </header>
        <WarningsTold.Provider value={setWarned}>{children(data, model.data)}</WarningsTold.Provider>
        {dock}
      </div>}
  </div>;
}

function EntityPageListShape() {
  return <ListShape count={4} detail trailing />;
}
