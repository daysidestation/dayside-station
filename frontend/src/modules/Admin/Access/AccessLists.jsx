import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { TextInput, UnstyledButton } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, API_TYPES, LIST_PATH, NEW_ROLE_PATH, SYSTEM_PATH, linkTo } from './accessLinks.js';
import PermissionTree, { OperationTree } from './AccessTree.jsx';
import { AccessProblem, PAGE_SIZE, Pager } from './EntityPage.jsx';
import { useAccessShell, useNameOf, useWide } from './accessShell.js';
import { ApiTypeSwitch, BranchPage } from './TreePage.jsx';
import { reasonText, useAccessModel, useAccessRead } from './useAccessModel.js';
import { CHANNEL_MANY, INDEX, KIND, PART, PLACE, TREE, areaLevel, counted, sinceWords } from './words.js';

const COUNT = { person: 'people', screen: 'screens', service: 'services', role: 'roles' };
const lower = word => word.replace(/^(?!APIs)./, letter => letter.toLowerCase());
const DAY_MS = 24 * 3600_000;

export function useDebounced(value, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return undefined;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return settled;
}

/** What is typed in a list's filter lives in its address (`?q=`), so a link to the list keeps it. */
export function useFilter() {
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

export const FilterBox = ({ label, filter, className = 'access-list__filter' }) => <TextInput className={className} size="xs" type="search" aria-label={label} placeholder={label}
  leftSection={<IconSearch size={14} stroke={1.75} />} value={filter.text} onChange={event => filter.setText(event.currentTarget.value)} />;

const PLACES = ['owner', 'admin', 'member'];

/**
 * The few facts that tell one row of a list from the next. The summary's own
 * index carries them; a server from before it did leaves the saved policy,
 * where this sign-in may read it, to say a person's place and roles and a
 * role's people. A fact that cannot be known is null, never guessed.
 */
export function indexFacts(kind, row, policy) {
  if (kind === 'screen') return { paired: Boolean(row.paired), areas: row.areas ?? null, lastSeenAt: row.lastSeenAt, seenKnown: 'lastSeenAt' in row };
  if (kind === 'service') return { apiCount: row.apiCount ?? null, lastCalledAt: row.lastCalledAt, seenKnown: 'lastCalledAt' in row };
  if (kind === 'person') {
    const source = policy?.membershipSources?.find(entry => entry.personId === row.id);
    const given = (policy?.assignments ?? []).filter(entry => entry.subject?.kind === 'person' && entry.subject.id === row.id).map(entry => entry.roleId);
    const viaGroup = (policy?.assignments ?? []).filter(entry => entry.subject?.kind === 'group'
      && policy.groups?.find(group => group.id === entry.subject.id)?.personIds?.includes(row.id)).map(entry => entry.roleId);
    const names = policy ? [...new Set([...given, ...viaGroup])].map(id => policy.roles?.find(role => role.id === id)?.name ?? id) : null;
    return { place: 'place' in row ? row.place : PLACES.find(id => source?.roles?.includes(id)) ?? null, placeKnown: 'place' in row || Boolean(policy),
      roleNames: names, roleCount: 'roleCount' in row ? row.roleCount : names?.length ?? null, personal: row.personalSettingCount ?? null, signIn: Boolean(row.signIn) };
  }
  const summary = policy?.roles?.find(role => role.id === row.id);
  const people = policy ? new Set([
    ...(policy.membershipSources ?? []).filter(entry => entry.roles?.includes(row.id)).map(entry => entry.personId),
    ...(policy.assignments ?? []).filter(entry => entry.roleId === row.id).flatMap(entry => (entry.subject?.kind === 'group'
      ? policy.groups?.find(group => group.id === entry.subject.id)?.personIds ?? [] : [entry.subject?.id])),
  ]).size : null;
  // A count the server could not read is null: unknown, never nobody.
  const peopleCount = 'peopleCount' in row ? row.peopleCount : people;
  const screenCount = 'screenCount' in row ? row.screenCount : 0;
  return { builtIn: Boolean(row.builtIn), people: peopleCount, screens: screenCount, unused: peopleCount === 0 && screenCount === 0, patterns: row.patternCount ?? null,
    gives: summary ? new Set([...(summary.direct ?? []), ...(summary.inherited ?? []).map(entry => entry.action)]).size : null };
}

const seen = (at, known, now) => (!known ? null : at == null ? INDEX.notSeen : sinceWords(at, now));
const areasText = areas => (!areas ? null : areas.length ? areas.map(area => `${area.id} ${areaLevel(area.act)}`).join(', ') : INDEX.noAreas);

/**
 * What each list shows beside the name: `text(facts)` is what the cell says,
 * `order(facts)` what it is sorted by, and `needs(facts)` whether it is one of
 * the things on the list that wants somebody's eye. `pane` marks the one kept
 * when the list stands beside an open page; `wide` the ones a phone leaves out.
 */
const COLUMNS = {
  person: [
    { key: 'place', label: INDEX.column.place, pane: true, text: facts => (facts.place ? PLACE[facts.place] ?? facts.place : null), order: facts => (PLACES.indexOf(facts.place) + 1) || 9 },
    { key: 'roles', label: INDEX.column.roles, wide: true, text: facts => (facts.roleNames?.length && !(facts.roleCount > facts.roleNames.length) ? facts.roleNames.join(', ') : facts.roleCount ? INDEX.roles(facts.roleCount) : null), order: facts => -(facts.roleCount ?? 0) },
    { key: 'personal', label: INDEX.column.personal, wide: true, number: true, part: PART.getsAccess, text: facts => (facts.personal ? String(facts.personal) : null), order: facts => -(facts.personal ?? 0), needs: facts => facts.personal > 0 },
    { key: 'signIn', label: INDEX.column.signIn, text: facts => (facts.signIn ? INDEX.canSignIn : INDEX.noAccount), order: facts => (facts.signIn ? 0 : 1), needs: facts => !facts.signIn },
  ],
  screen: [
    { key: 'pairing', label: INDEX.column.pairing, pane: true, text: facts => (facts.paired ? INDEX.paired : INDEX.notPaired), order: facts => (facts.paired ? 0 : 1), needs: facts => !facts.paired },
    { key: 'areas', label: INDEX.column.areas, wide: true, text: facts => (facts.paired ? areasText(facts.areas) : null), order: facts => -(facts.areas?.length ?? 0) },
    { key: 'lastSeen', label: INDEX.column.lastSeen, text: (facts, now) => seen(facts.lastSeenAt, facts.seenKnown, now), order: facts => -(facts.lastSeenAt ?? 0), quiet: facts => facts.lastSeenAt == null },
  ],
  service: [
    { key: 'apis', label: INDEX.column.apis, number: true, text: facts => (facts.apiCount == null ? null : String(facts.apiCount)), order: facts => -(facts.apiCount ?? 0) },
    { key: 'lastCall', label: INDEX.column.lastCall, pane: true, text: (facts, now) => seen(facts.lastCalledAt, facts.seenKnown, now), order: facts => -(facts.lastCalledAt ?? 0), needs: facts => facts.seenKnown && facts.lastCalledAt == null },
  ],
  role: [
    { key: 'kind', label: INDEX.column.kind, pane: true, text: facts => (facts.builtIn ? INDEX.builtIn : INDEX.custom), order: facts => (facts.builtIn ? 0 : 1) },
    { key: 'people', label: INDEX.column.people, text: facts => (facts.people == null ? null : facts.people ? counted(facts.people, 'person', 'people') : INDEX.nobody), order: facts => -(facts.people ?? 0), needs: facts => !facts.builtIn && facts.unused },
    { key: 'screens', label: INDEX.column.screens, wide: true, number: true, text: facts => (facts.screens ? String(facts.screens) : null), order: facts => -(facts.screens ?? 0) },
    { key: 'patterns', label: INDEX.column.patterns, wide: true, number: true, text: facts => (facts.patterns == null ? null : String(facts.patterns)), order: facts => -(facts.patterns ?? 0), quiet: facts => !facts.patterns },
    { key: 'gives', label: INDEX.column.gives, wide: true, text: facts => (facts.gives == null ? null : INDEX.permissions(facts.gives)), order: facts => -(facts.gives ?? 0) },
  ],
};

function useIndex(kind, model) {
  // The saved policy fills in what an older summary does not say, and names the roles a person has.
  const policy = useAccessRead(model && (kind === 'person' || kind === 'role') ? ACCESS_API : null, 'access policy');
  const nameOf = useNameOf();
  return useMemo(() => {
    const given = id => (kind === 'role' ? policy.data?.roles?.find(role => role.id === id)?.name : null);
    return (model?.index?.[COUNT[kind]] ?? []).map(row => ({ ...row, name: [nameOf(kind, row.id), given(row.id), row.label].find(name => name && name !== row.id) ?? null,
      facts: indexFacts(kind, row, policy.data ?? null) }));
  }, [kind, model, policy.data, nameOf]);
}
const rowText = (kind, row, now) => `${row.id} ${row.name ?? ''} ${COLUMNS[kind].map(column => column.text(row.facts, now) ?? '').join(' ')}`.toLowerCase();
const matching = (kind, rows, words, now) => rows.filter(row => { const text = rowText(kind, row, now); return words.every(word => text.includes(word)); });
const wordsOf = text => text.toLowerCase().split(/\s+/).filter(Boolean);
const shownName = row => row.name ?? row.id;

/** One kind as a table: the name and its id, then the facts that tell the rows apart, each a column that sorts. */
function IndexRows({ kind, rows, words }) {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState(null);
  const now = Date.now();
  const found = matching(kind, rows, words, now);
  if (!found.length) return <p className="access__none">{rows.length ? INDEX.nothingMatches : INDEX.none}</p>;
  // A column nobody has a value for is not drawn.
  const columns = COLUMNS[kind].filter(column => found.some(row => column.text(row.facts, now) != null));
  const by = sort && (sort.key === 'name' ? { order: null } : columns.find(column => column.key === sort.key));
  const ordered = !by ? found : [...found].sort((a, b) => {
    const [x, y] = by.order ? [by.order(a.facts), by.order(b.facts)] : [shownName(a).toLowerCase(), shownName(b).toLowerCase()];
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1) || shownName(a).localeCompare(shownName(b));
  });
  const pages = Math.ceil(ordered.length / PAGE_SIZE);
  const current = Math.min(page, pages - 1);
  const head = (key, label, className) => {
    const on = sort?.key === key;
    return <th key={key} role="columnheader" scope="col" className={className} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}>
      <UnstyledButton className="access-index__sort" aria-label={INDEX.sortBy(label)} onClick={() => setSort(on && sort.down ? null : { key, down: on })}>
        {label}{on && (sort.down ? <IconArrowDown size={12} stroke={2} aria-hidden="true" /> : <IconArrowUp size={12} stroke={2} aria-hidden="true" />)}
      </UnstyledButton>
    </th>;
  };
  return <>
    <table role="table" className={`access-index access-index--${kind}`}>
      <thead role="rowgroup"><tr role="row">{head('name', KIND[kind].one)}
        {columns.map(column => head(column.key, column.label, `${column.number ? 'access-index__number' : ''}${column.wide ? ' access-index__wide' : ''}`.trim() || undefined))}</tr></thead>
      <tbody role="rowgroup">{ordered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => <tr key={row.id} role="row">
        <th role="rowheader" scope="row"><Link className={row.name ? 'access-index__name' : 'access-index__name access__id'} to={linkTo({ kind, id: row.id })}>{shownName(row)}</Link>
          {row.name && <span className="access__id access-index__id">{row.id}</span>}</th>
        {columns.map(column => {
          const text = column.text(row.facts, now);
          const marked = text != null && column.needs?.(row.facts);
          const classes = [column.number && 'access-index__number', column.wide && 'access-index__wide', text == null && 'access-index__blank',
            marked && 'access-index__needs', text != null && column.quiet?.(row.facts) && 'access-index__quiet'].filter(Boolean).join(' ');
          // A fact a row does not have is an empty cell. A count that is a part of the row's page opens that part.
          return <td key={column.key} role="cell" aria-label={text ? `${column.label}: ${text}` : undefined} className={classes || undefined}>
            {text != null && column.part ? <Link to={`${linkTo({ kind, id: row.id })}#${column.part}`}>{text}</Link> : text}</td>;
        })}
      </tr>)}</tbody>
    </table>
    <Pager page={current} pages={pages} total={ordered.length} pageSize={PAGE_SIZE} onPage={setPage} label={lower(KIND[kind].many)} />
  </>;
}

/** How many of a kind stand in each state, and the few of them that want somebody's eye. All from the rows the table shows. */
export function summaryOf(kind, rows, now = Date.now()) {
  const facts = rows.map(row => row.facts);
  const names = test => rows.filter(row => test(row.facts));
  const word = INDEX.state[kind];
  if (kind === 'person') return {
    states: [[word.owner, facts.filter(row => row.place === 'owner').length], [word.admin, facts.filter(row => row.place === 'admin').length],
      [word.member, facts.filter(row => row.place === 'member').length], [word.none, facts.some(row => row.placeKnown) ? facts.filter(row => !row.place).length : null],
      [word.signIn, facts.filter(row => row.signIn).length]].filter(([, value], index) => value != null && (value > 0 || index < 3)),
    needs: [[INDEX.needs.personal, names(row => row.personal > 0)], [INDEX.needs.noAccount, names(row => !row.signIn)]],
  };
  if (kind === 'screen') return {
    states: [[word.paired, facts.filter(row => row.paired).length], [word.seen, facts.some(row => row.seenKnown) ? facts.filter(row => row.lastSeenAt != null && now - row.lastSeenAt < DAY_MS).length : null]].filter(([, value]) => value != null),
    needs: [[INDEX.needs.notPaired, names(row => !row.paired)]],
  };
  if (kind === 'service') return {
    states: facts.some(row => row.seenKnown) ? [[word.seen, facts.filter(row => row.lastCalledAt != null).length]] : [],
    needs: [[INDEX.needs.notCalled, names(row => row.seenKnown && row.lastCalledAt == null)]],
  };
  return {
    states: [[word.builtIn, facts.filter(row => row.builtIn).length], [word.custom, facts.filter(row => !row.builtIn).length],
      [word.held, facts.some(row => row.people != null) ? facts.filter(row => !row.builtIn && (row.people > 0 || row.screens > 0)).length : null]].filter(([, value]) => value != null),
    needs: [[INDEX.needs.nobodyHas, names(row => !row.builtIn && row.unused)], [INDEX.needs.noPattern, names(row => !row.builtIn && row.patterns === 0 && row.gives === 0)]],
  };
}

/**
 * What stands beside a list when none of its pages is open: what these are,
 * how many stand in each state, the few that want somebody's eye, and where a
 * new one is made. Everything is counted from the rows of the table beside it.
 */
function KindSummary({ kind, rows }) {
  const { states, needs } = summaryOf(kind, rows);
  const wanting = needs.filter(([, list]) => list.length);
  const made = INDEX.made[kind];
  return <aside className="access-about" aria-label={INDEX.summaryOf(kind)}>
    <p className="access-about__means">{INDEX.means[kind]}</p>
    {states.length > 0 && <dl className="access-about__states">{states.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>}
    <h2>{INDEX.attention}</h2>
    {wanting.length ? <ul className="access-about__needs">{wanting.map(([say, list]) => <li key={say(list)}>
      <span className="access-about__who">{list.slice(0, 3).map((row, index) => <React.Fragment key={row.id}>{index > 0 && (index === list.length - 1 ? ' and ' : ', ')}
        <Link to={linkTo({ kind, id: row.id })}>{shownName(row)}</Link></React.Fragment>)}{list.length > 3 && INDEX.andMore(list.length - 3)}</span>
      <span className="access-about__what">{say(list)}</span>
    </li>)}</ul> : <p className="access__none">{INDEX.nothingNeeds}</p>}
    <p className="access-about__made">
      {made.text} <Link to={made.to ?? SYSTEM_PATH}>{made.link}</Link>
    </p>
  </aside>;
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
  const now = Date.now();
  const found = matching(kind, rows, wordsOf(text), now);
  const column = COLUMNS[kind].find(entry => entry.pane);
  const needs = row => COLUMNS[kind].some(entry => entry.needs?.(row.facts) && entry.text(row.facts, now) != null);
  return <nav className="access-pane" aria-label={word}>
    <div className="access-pane__head">
      <Link className="access-pane__title" to={LIST_PATH[kind]}>{word}</Link>
      <span className="access__count">{rows.length.toLocaleString()}</span>
      {kind === 'role' && <Link className="access-pane__new" to={NEW_ROLE_PATH} aria-current={current == null ? 'page' : undefined}>{INDEX.newRole}</Link>}
    </div>
    {rows.length > 12 && <TextInput className="access-pane__filter" size="xs" type="search" aria-label={INDEX.filter(kind)} placeholder={INDEX.filter(kind)}
      leftSection={<IconSearch size={14} stroke={1.75} />} value={text} onChange={event => setText(event.currentTarget.value)} />}
    {!found.length ? <p className="access__none">{rows.length ? INDEX.nothingMatches : model ? INDEX.none : ''}</p>
      : <ul className="access-pane__rows">{found.map(row => <li key={row.id}>
        <Link to={linkTo({ kind, id: row.id })} aria-current={row.id === current ? 'page' : undefined}>
          <span className={row.name ? 'access-pane__name' : 'access-pane__name access__id'}>{shownName(row)}</span>
          {column?.text(row.facts, now) && <span className={`access-pane__fact${needs(row) ? ' access-pane__fact--needs' : ''}`}>{column.text(row.facts, now)}</span>}
        </Link></li>)}</ul>}
  </nav>;
}

/** `/admin/access/people`, `/screens`, `/services`, `/roles`: everything of one kind as a table, with what the kind comes to beside it. */
export function IndexPage({ kind }) {
  const { data: model, loading, error, reload } = useAccessModel();
  const filter = useFilter();
  const word = KIND[kind].many;
  const rows = useIndex(kind, model);
  const unknown = model && model.counts?.[COUNT[kind]] == null;
  const listed = Boolean(model) && !unknown;
  return <div className="access access--list access--index">
    <header className="access-list__head">
      <h1 className="access__title">{word}</h1>
      {listed && <span className="access__count access-list__count">{rows.length.toLocaleString()}</span>}
      {rows.length > 12 && <FilterBox label={INDEX.filter(kind)} filter={filter} />}
      {kind === 'role' && <Link className="access-list__new" to={NEW_ROLE_PATH}>{INDEX.newRole}</Link>}
    </header>
    {loading && !model ? <LoadingState label={lower(word)} rows={5} />
      : error || !model ? <AccessProblem error={error} what="The access model" onRetry={reload} />
        : unknown ? <p className="access__none" role="status">{INDEX.cannotList(kind, reasonText(model.reasons?.[COUNT[kind]]))}</p>
          : <div className="access-index__frame">
            <div className="access-index__table"><IndexRows kind={kind} rows={rows} words={wordsOf(filter.query)} /></div>
            {rows.length > 0 && <KindSummary kind={kind} rows={rows} />}
          </div>}
  </div>;
}

/**
 * `/admin/access/permissions`, `/apis` and `/views`. With room, the frame keeps
 * the tree at the left and this is the page of what is chosen in it. Without,
 * this is the tree, and a branch chosen in it (`?at=`) is its own page.
 */
export function CatalogPage({ kind }) {
  const wide = useWide();
  const filter = useFilter();
  const word = KIND[kind].many;
  const type = API_TYPES.find(entry => entry.type === filter.params.get('type')) ?? API_TYPES[0];
  if (wide || filter.params.get('at')) return <BranchPage kind={kind} back={!wide} />;
  return <div className="access access--list access--catalog">
    <header className="access-list__head">
      <h1 className="access__title">{word}</h1>
      <FilterBox label={TREE.filter(lower(kind === 'operation' ? CHANNEL_MANY[type.channel] : word))} filter={filter} />
      {kind === 'operation' && <ApiTypeSwitch value={type.type} onChange={value => filter.set({ type: value === 'http' ? null : value })} />}
    </header>
    {kind === 'permission' ? <PermissionTree query={filter.query} />
      : <OperationTree key={`${kind}:${type.channel}`} channel={kind === 'view' ? 'spa' : type.channel} query={filter.query} />}
  </div>;
}
