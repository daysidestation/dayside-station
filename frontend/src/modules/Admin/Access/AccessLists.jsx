import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SegmentedControl, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, API_TYPES, LIST_PATH, NEW_ROLE_PATH, linkTo } from './accessLinks.js';
import { AccessProblem, PAGE_SIZE, Pager } from './EntityPage.jsx';
import { useAccessShell, useNameOf } from './accessShell.js';
import PermissionTree, { OperationTree } from './AccessTree.jsx';
import { reasonText, useAccessModel, useAccessRead } from './useAccessModel.js';
import { CHANNEL_MANY, KIND, PLACE } from './words.js';

const COUNT = { person: 'people', screen: 'screens', service: 'services', role: 'roles' };
const lower = word => word.replace(/^(?!APIs)./, letter => letter.toLowerCase());

function useDebounced(value, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return undefined;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return settled;
}

/** What is typed in a list's filter lives in its address (`?q=`), so a link to the list keeps it. */
function useFilter() {
  const [params, setParams] = useSearchParams();
  const addressed = params.get('q') ?? '';
  const [text, setText] = useState(addressed);
  const query = useDebounced(text.trim());
  const set = changes => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries(changes)) if (value === null || value === '') next.delete(key); else next.set(key, String(value));
    return next;
  }, { replace: true });
  useEffect(() => { if (addressed !== query) setText(addressed); }, [addressed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (addressed !== query) set({ q: query }); }, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  return { params, set, text, setText, query };
}

const FilterBox = ({ what, filter }) => <TextInput className="access-list__filter" size="xs" type="search" aria-label={`Filter ${what}`} placeholder={`Filter ${what}`}
  leftSection={<IconSearch size={14} stroke={1.75} />} value={filter.text} onChange={event => filter.setText(event.currentTarget.value)} />;

const plural = (count, one, many = one + 's') => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const PLACES = ['owner', 'admin', 'member'];

/**
 * The few facts that tell one row of a list from the next, from what is already
 * read: the summary's own index, and the saved policy where this sign-in may
 * read it. A fact that cannot be known is left out, never guessed.
 */
export function indexFacts(kind, row, policy) {
  if (kind === 'screen') return { state: row.paired ? 'paired' : 'not paired' };
  if (kind === 'service') return {};
  if (kind === 'person') {
    const source = policy?.membershipSources?.find(entry => entry.personId === row.id);
    const place = PLACES.find(id => source?.roles?.includes(id)) ?? null;
    const given = (policy?.assignments ?? []).filter(entry => entry.subject?.kind === 'person' && entry.subject.id === row.id).map(entry => entry.roleId);
    const viaGroup = (policy?.assignments ?? []).filter(entry => entry.subject?.kind === 'group'
      && policy.groups?.find(group => group.id === entry.subject.id)?.personIds?.includes(row.id)).map(entry => entry.roleId);
    const roles = [...new Set([...given, ...viaGroup])].map(id => policy.roles?.find(role => role.id === id)?.name ?? id);
    return { place: place ? PLACE[place] : null, roles: policy ? roles : null, state: row.signIn ? 'can sign in' : 'no account' };
  }
  const summary = policy?.roles?.find(role => role.id === row.id);
  const people = policy && new Set([
    ...(policy.membershipSources ?? []).filter(entry => entry.roles?.includes(row.id)).map(entry => entry.personId),
    ...(policy.assignments ?? []).filter(entry => entry.roleId === row.id).flatMap(entry => (entry.subject?.kind === 'group'
      ? policy.groups?.find(group => group.id === entry.subject.id)?.personIds ?? [] : [entry.subject?.id])),
  ]).size;
  const gives = summary && new Set([...(summary.direct ?? []), ...(summary.inherited ?? []).map(entry => entry.action)]).size;
  return { state: row.builtIn ? 'built in' : 'custom', people: policy ? people : null, gives: summary ? gives : null };
}

// What each list shows beside the name, in order. The first is the one kept when the list stands beside a page.
const COLUMNS = {
  person: [['place', 'Place'], ['roles', 'Roles'], ['state', 'Sign-in']],
  screen: [['state', 'Pairing']],
  service: [],
  role: [['state', 'Kind'], ['people', 'People'], ['gives', 'Gives']],
};
function factText(key, value) {
  if (value == null || value === '') return null;
  if (key === 'roles') return value.length ? value.join(', ') : null;
  if (key === 'people') return value ? plural(value, 'person', 'people') : 'nobody';
  if (key === 'gives') return plural(value, 'permission');
  return value;
}

function useIndex(kind, model) {
  const policy = useAccessRead(model && (kind === 'person' || kind === 'role') ? ACCESS_API : null, 'access policy');
  const nameOf = useNameOf();
  // A role made here is known by the name it was given; the summary's index has only its id.
  const given = id => (kind === 'role' ? policy.data?.roles?.find(role => role.id === id)?.name : null);
  return (model?.index?.[COUNT[kind]] ?? []).map(row => ({ ...row, name: [nameOf(kind, row.id), given(row.id), row.label].find(name => name && name !== row.id) ?? null,
    facts: indexFacts(kind, row, policy.data ?? null) }));
}
const matching = (rows, words) => rows.filter(row => {
  const text = `${row.id} ${row.name ?? ''} ${Object.values(row.facts).flat().join(' ')}`.toLowerCase();
  return words.every(word => text.includes(word));
});
const wordsOf = text => text.toLowerCase().split(/\s+/).filter(Boolean);

/** One kind as a table of dense rows: the name and its id, then the facts that tell the rows apart. */
function IndexRows({ kind, rows, words }) {
  const [page, setPage] = useState(0);
  const found = matching(rows, words);
  if (!found.length) return <p className="access__none">{rows.length ? 'Nothing matches.' : 'none'}</p>;
  const pages = Math.ceil(found.length / PAGE_SIZE);
  const current = Math.min(page, pages - 1);
  // A column nobody has a value for is not drawn.
  const columns = COLUMNS[kind].filter(([key]) => found.some(row => factText(key, row.facts[key]) != null));
  return <>
    {/* The roles are said outright: on a phone the rows are laid out as lines, which would otherwise drop them. */}
    <table role="table" className={`access-index access-index--${kind}`}>
      <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">{KIND[kind].one}</th>{columns.map(([key, label]) => <th key={key} role="columnheader" scope="col">{label}</th>)}</tr></thead>
      <tbody role="rowgroup">{found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => <tr key={row.id} role="row">
        <th role="rowheader" scope="row"><Link className={row.name ? 'access-index__name' : 'access-index__name access__id'} to={linkTo({ kind, id: row.id })}>{row.name ?? row.id}</Link>
          {row.name && <span className="access__id access-index__id">{row.id}</span>}</th>
        {columns.map(([key, label]) => { const text = factText(key, row.facts[key]);
          return <td key={key} role="cell" aria-label={text ? `${label}: ${text}` : undefined} className={text ? undefined : 'access-index__blank'}>{text ?? <span aria-hidden="true">–</span>}</td>; })}
      </tr>)}</tbody>
    </table>
    <Pager page={current} pages={pages} total={found.length} pageSize={PAGE_SIZE} onPage={setPage} label={lower(KIND[kind].many)} />
  </>;
}

/**
 * The list of a kind standing beside the page that is open: the same rows,
 * each with its first fact, the open one marked. It is drawn only where there
 * is room for both; on a narrower screen the list is its own page.
 */
export function IndexPane({ kind, current }) {
  const { model } = useAccessShell();
  const [text, setText] = useState('');
  const rows = useIndex(kind, model);
  const word = KIND[kind].many;
  const found = matching(rows, wordsOf(text));
  const [key] = COLUMNS[kind][0] ?? [];
  return <nav className="access-pane" aria-label={word}>
    <div className="access-pane__head">
      <Link className="access-pane__title" to={LIST_PATH[kind]}>{word}</Link>
      <span className="access__count">{rows.length.toLocaleString()}</span>
      {kind === 'role' && <Link className="access-pane__new" to={NEW_ROLE_PATH} aria-current={current == null ? 'page' : undefined}>New role</Link>}
    </div>
    {rows.length > 12 && <TextInput className="access-pane__filter" size="xs" type="search" aria-label={`Filter ${lower(word)}`} placeholder={`Filter ${lower(word)}`}
      leftSection={<IconSearch size={14} stroke={1.75} />} value={text} onChange={event => setText(event.currentTarget.value)} />}
    {!found.length ? <p className="access__none">{rows.length ? 'Nothing matches.' : model ? 'none' : ''}</p>
      : <ul className="access-pane__rows">{found.map(row => <li key={row.id}>
        <Link to={linkTo({ kind, id: row.id })} aria-current={row.id === current ? 'page' : undefined}>
          <span className={row.name ? 'access-pane__name' : 'access-pane__name access__id'}>{row.name ?? row.id}</span>
          {key && factText(key, row.facts[key]) && <span className="access-pane__fact">{factText(key, row.facts[key])}</span>}
        </Link></li>)}</ul>}
  </nav>;
}

/** `/admin/access/people`, `/screens`, `/services`, `/roles`: everything of one kind, from the summary. */
export function IndexPage({ kind }) {
  const { data: model, loading, error, reload } = useAccessModel();
  const filter = useFilter();
  const word = KIND[kind].many;
  const rows = useIndex(kind, model);
  const unknown = model && model.counts?.[COUNT[kind]] == null;
  return <div className="access access--list">
    <header className="access-list__head">
      <h1 className="access__title">{word}</h1>
      {model && !unknown && <span className="access__count access-list__count">{rows.length.toLocaleString()}</span>}
      {rows.length > 12 && <FilterBox what={lower(word)} filter={filter} />}
      {kind === 'role' && <Link className="access-list__new" to={NEW_ROLE_PATH}>New role</Link>}
    </header>
    {loading && !model ? <LoadingState label={lower(word)} rows={5} />
      : error || !model ? <AccessProblem error={error} what="The access model" onRetry={reload} />
        : unknown ? <p className="access__none" role="status">{word} cannot be listed: {reasonText(model.reasons?.[COUNT[kind]])}.</p>
          : <IndexRows kind={kind} rows={rows} words={wordsOf(filter.query)} />}
  </div>;
}

/** `/admin/access/permissions`, `/apis`, `/views`: one kind as a tree, filtered by what is typed. */
export function CatalogPage({ kind }) {
  const filter = useFilter();
  const word = KIND[kind].many;
  const type = API_TYPES.find(entry => entry.type === filter.params.get('type')) ?? API_TYPES[0];
  return <div className="access access--list access--catalog">
    <header className="access-list__head">
      <h1 className="access__title">{word}</h1>
      <FilterBox what={lower(kind === 'operation' ? CHANNEL_MANY[type.channel] : word)} filter={filter} />
      {kind === 'operation' && <SegmentedControl size="xs" aria-label="Type of API" value={type.type}
        data={API_TYPES.map(entry => ({ value: entry.type, label: entry.channel === 'http' ? 'Over HTTP' : CHANNEL_MANY[entry.channel] }))}
        onChange={value => filter.set({ type: value === 'http' ? null : value })} />}
    </header>
    {kind === 'permission' ? <PermissionTree query={filter.query} />
      : <OperationTree key={`${kind}:${type.channel}`} channel={kind === 'view' ? 'spa' : type.channel} query={filter.query} />}
  </div>;
}
