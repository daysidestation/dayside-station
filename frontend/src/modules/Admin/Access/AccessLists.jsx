import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SegmentedControl, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { API_TYPES, NEW_ROLE_PATH } from './accessLinks.js';
import { AccessProblem, EntityLink, PAGE_SIZE, Pager } from './EntityPage.jsx';
import PermissionTree, { OperationTree } from './AccessTree.jsx';
import { reasonText, useAccessModel } from './useAccessModel.js';
import { CHANNEL_MANY, KIND } from './words.js';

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

function IndexRows({ kind, rows, words }) {
  const [page, setPage] = useState(0);
  const found = rows.filter(row => { const text = `${row.id} ${row.label ?? ''}`.toLowerCase(); return words.every(word => text.includes(word)); });
  if (!found.length) return <p className="access__none">{rows.length ? 'Nothing matches.' : 'none'}</p>;
  const pages = Math.ceil(found.length / PAGE_SIZE);
  const current = Math.min(page, pages - 1);
  return <>
    <ul className="access__rows">{found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => <li key={row.id}>
      <span className="access__row-main"><EntityLink kind={kind} id={row.id} />
        {row.label && row.label !== row.id && <span className="access__row-note">{row.label}</span>}</span>
      <span className="access__row-why">{kind === 'person' ? (row.signIn ? 'can sign in' : 'no account')
        : kind === 'screen' ? (row.paired ? 'paired' : 'not paired')
          : kind === 'role' ? (row.builtIn ? 'comes with a place' : 'made here') : 'call list in code'}</span>
    </li>)}</ul>
    <Pager page={current} pages={pages} total={found.length} pageSize={PAGE_SIZE} onPage={setPage} label={lower(KIND[kind].many)} />
  </>;
}

/** `/admin/access/people`, `/screens`, `/services`, `/roles`: everything of one kind, from the summary. */
export function IndexPage({ kind }) {
  const { data: model, loading, error, reload } = useAccessModel();
  const filter = useFilter();
  const word = KIND[kind].many;
  const rows = model?.index?.[COUNT[kind]] ?? [];
  const unknown = model && model.counts?.[COUNT[kind]] == null;
  return <div className="access access--list">
    <header className="access-list__head">
      <h1 className="access__title">{word}</h1>
      {rows.length > 12 && <FilterBox what={lower(word)} filter={filter} />}
      {kind === 'role' && <Link className="access-list__new" to={NEW_ROLE_PATH}>New role</Link>}
    </header>
    {loading && !model ? <LoadingState label={lower(word)} rows={5} />
      : error || !model ? <AccessProblem error={error} what="The access model" onRetry={reload} />
        : unknown ? <p className="access__none" role="status">{word} cannot be listed: {reasonText(model.reasons?.[COUNT[kind]])}.</p>
          : <IndexRows kind={kind} rows={rows} words={filter.query.toLowerCase().split(/\s+/).filter(Boolean)} />}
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
