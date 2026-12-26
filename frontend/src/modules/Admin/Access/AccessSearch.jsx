import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { NativeSelect, TextInput, UnstyledButton } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, KIND_WORD } from './accessLinks.js';
import { AccessProblem, EntityLink, PAGE_SIZE, Pager } from './EntityPage.jsx';
import PermissionTree, { OperationTree } from './AccessTree.jsx';
import { reasonText, useAccessRead } from './useAccessModel.js';

/** The seven kinds, in the order the model is read: who, then what they hold, then what it opens. */
export const KINDS = [
  { kind: 'person', count: 'people', label: 'People', index: 'people' },
  { kind: 'screen', count: 'screens', label: 'Shared screens', tally: 'Paired screens', index: 'screens' },
  { kind: 'service', count: 'services', label: 'Background services', index: 'services' },
  { kind: 'role', count: 'roles', label: 'Roles', index: 'roles' },
  { kind: 'permission', count: 'permissions', label: 'Permissions', tree: true },
  { kind: 'operation', count: 'apis', label: 'APIs', tree: true },
  { kind: 'view', count: 'views', label: 'UI views', tree: true },
];
const API_CHANNELS = [
  { value: 'http', label: 'HTTP requests' }, { value: 'ws', label: 'Live topics' },
  { value: 'cli', label: 'Commands' }, { value: 'job', label: 'Scheduled jobs' },
];
const SEARCH_LIMIT = 50;

function useDebounced(value, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return undefined;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return settled;
}

const queryString = params => new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value != null)).toString();

/** Rows for people, screens, services and roles come with the summary; they are filtered here. */
function IndexRows({ entry, rows, words, page, onPage }) {
  const found = rows.filter(row => { const text = `${row.id} ${row.label ?? ''}`.toLowerCase(); return words.every(word => text.includes(word)); });
  if (!found.length) return <p className="access__none">{rows.length ? 'Nothing matches.' : 'none'}</p>;
  const pages = Math.ceil(found.length / PAGE_SIZE);
  const current = Math.min(page, pages - 1);
  return <>
    <ul className="access__rows">{found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => <li key={row.id}>
      <span className="access__row-main"><EntityLink kind={entry.kind} id={row.id} />
        {row.label && row.label !== row.id && <span className="access__row-note">{row.label}</span>}</span>
      <span className="access__row-why">{entry.kind === 'person' ? (row.signIn ? 'can sign in' : 'no account')
        : entry.kind === 'screen' ? (row.paired ? 'paired' : 'not paired')
          : entry.kind === 'role' ? (row.builtIn ? 'built in' : 'custom') : 'call list in code'}</span>
    </li>)}</ul>
    <Pager page={current} pages={pages} total={found.length} pageSize={PAGE_SIZE} onPage={onPage} label={entry.label.toLowerCase()} />
  </>;
}

/** Mixed results come from the search route a page of fifty at a time, ranked and counted by the server. */
function SearchRows({ query, kind, page = 0, onPage }) {
  const { data, loading, error, reload } = useAccessRead(`${ACCESS_API}/search?${queryString({ query, kind, limit: SEARCH_LIMIT, offset: page * SEARCH_LIMIT || null })}`, 'access search');
  if (error) return <AccessProblem error={error} what="The search" onRetry={reload} />;
  if (!data) return <LoadingState label="results" rows={4} />;
  const results = data.results ?? [];
  const total = data.total ?? results.length;
  if (!total) return <p className="access__none">{query ? `Nothing matches “${query}”. Try part of an id, a path, or a permission.` : 'none'}</p>;
  return <div aria-busy={loading || undefined}>
    <ul className="access__rows">{results.map(row => <li key={`${row.kind}:${row.id}`}>
      <span className="access__row-main"><EntityLink kind={row.kind} id={row.id}>{row.label ?? row.id}</EntityLink>
        {row.label && row.label !== row.id && <span className="access__row-note access__id">{row.id}</span>}</span>
      <span className="access__row-why">{KIND_WORD[row.kind] ?? row.kind}</span>
    </li>)}</ul>
    <Pager page={page} pages={Math.ceil(total / SEARCH_LIMIT)} total={total} pageSize={SEARCH_LIMIT} onPage={onPage}
      label="matches" />
  </div>;
}

/**
 * One box across everything, and the counts as the way to browse one kind.
 * What is searched and which kind is open live in the address, so a result
 * page links back to the same list.
 */
export default function AccessSearch({ model }) {
  const [params, setParams] = useSearchParams();
  const kind = KINDS.some(entry => entry.kind === params.get('kind')) ? params.get('kind') : null;
  const channel = API_CHANNELS.some(entry => entry.value === params.get('channel')) ? params.get('channel') : 'http';
  const page = Math.max(0, Number.parseInt(params.get('page') ?? '0', 10) || 0);
  const [text, setText] = useState(params.get('q') ?? '');
  const query = useDebounced(text.trim());
  // The address can change without the box: the menu entry clears a search.
  const addressed = params.get('q') ?? '';
  useEffect(() => { if (addressed !== query) setText(addressed); }, [addressed]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = changes => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries(changes)) if (value === null || value === '' || value === 0) next.delete(key); else next.set(key, String(value));
    return next;
  }, { replace: true });
  useEffect(() => { if ((params.get('q') ?? '') !== query) set({ q: query, page: null }); }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const entry = KINDS.find(item => item.kind === kind) ?? null;
  // A kind shown as a tree has no pages. An older address that names one opens the tree.
  const paged = !entry?.tree;
  useEffect(() => { if (!paged && params.has('page')) set({ page: null }); }, [paged]); // eslint-disable-line react-hooks/exhaustive-deps
  // A tree is read whole: its filter and the counts go to the top of the window so its groups fit under them. Coming back, the tree puts the page where it was.
  const ledger = useRef(null);
  useEffect(() => { if (!paged) ledger.current?.scrollIntoView?.({ block: 'start' }); }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const unknown = KINDS.filter(item => model.counts?.[item.count] == null);

  return <section className="access__search" aria-label="Search and browse">
    <TextInput size="md" type="search" aria-label="Search the access model" leftSection={<IconSearch size={18} stroke={1.5} />}
      placeholder={entry ? `Filter ${entry.label.replace(/^(?!APIs|UI)./, letter => letter.toLowerCase())}` : 'Search people, screens, services, roles, permissions, APIs and UI views'}
      value={text} onChange={event => setText(event.currentTarget.value)} />
    <div className="access__ledger" role="group" aria-label="Browse by kind" ref={ledger}>
      {KINDS.map(item => {
        const count = model.counts?.[item.count];
        return <UnstyledButton key={item.kind} aria-pressed={kind === item.kind}
          className={`access__tally${kind === item.kind ? ' access__tally--current' : ''}`}
          onClick={() => set({ kind: kind === item.kind ? null : item.kind, page: null, channel: null })}>
          <span className="access__tally-number">{count == null ? '?' : count.toLocaleString()}</span>
          <span className="access__tally-label">{item.tally ?? item.label}</span>
        </UnstyledButton>;
      })}
    </div>
    {unknown.length > 0 && <ul className="access__unknown">{unknown.map(item => <li key={item.kind}>
      {item.tally ?? item.label} shows “?” because {reasonText(model.reasons?.[item.count])}.</li>)}</ul>}

    {(entry || query) && <div className="access__results" role="region" aria-label="Results" aria-live="polite">
      <div className="access__results-head">
        <h2>{entry ? entry.label : 'Everything'}{query && <> matching “{query}”</>}</h2>
        {kind === 'operation' && <NativeSelect size="xs" aria-label="Kind of API" data={API_CHANNELS} value={channel}
          onChange={event => set({ channel: event.currentTarget.value === 'http' ? null : event.currentTarget.value, page: null })} />}
      </div>
      {!entry ? <SearchRows key={query} query={query} kind={null} page={page} onPage={next => set({ page: next })} />
        : entry.index && model.counts?.[entry.count] == null
          ? <p className="access__none" role="status">{entry.label} cannot be listed: {reasonText(model.reasons?.[entry.count])}.</p>
          : entry.index ? <IndexRows entry={entry} rows={model.index?.[entry.index] ?? []} words={words} page={page} onPage={next => set({ page: next })} />
          : kind === 'permission' ? <PermissionTree query={query} />
            : <OperationTree key={`${kind}:${channel}`} channel={kind === 'view' ? 'spa' : channel} query={query} />}
    </div>}
  </section>;
}
