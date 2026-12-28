import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { TextInput, UnstyledButton } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, API_TYPES, LIST_PATH, NEW_ROLE_PATH, SYSTEM_PATH, linkTo } from './accessLinks.js';
import { AccessProblem, PAGE_SIZE, Pager } from './EntityPage.jsx';
import { useAccessShell, useNameOf, useWide } from './accessShell.js';
import { BranchPage, TreePane } from './TreePage.jsx';
import { GroupsInPane, GroupsPart } from './GroupPage.jsx';
import { reasonText, useAccessModel, useAccessRead } from './useAccessModel.js';
import { ACTIONS, COMMON, INDEX, LOG_NAME, capital, KIND, PART, PLACE, ROLE_EDIT, SYSTEM, VERB, areaLevel, counted, sinceWords, momentWords } from './words.js';
import { AREAS } from '../Household/ScreensIndex.jsx';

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
  if (kind === 'service') return { apiCount: row.apiCount ?? null, calls: row.calls ?? null, lastCalledAt: row.lastCalledAt, seenKnown: 'lastCalledAt' in row };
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
  // An older server does not count screens: unknown, so the role is not called unused on people alone.
  const screenCount = 'screenCount' in row ? row.screenCount : null;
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
    // What everybody has stands first; what only some have ends the row, so a row without it has no hole in the middle.
    { key: 'signIn', label: INDEX.column.signIn, text: facts => (facts.signIn ? INDEX.canSignIn : INDEX.noAccount), order: facts => (facts.signIn ? 0 : 1), needs: facts => !facts.signIn },
    { key: 'roles', label: INDEX.column.roles, wide: true, text: facts => (facts.roleNames?.length && !(facts.roleCount > facts.roleNames.length) ? facts.roleNames.join(', ') : facts.roleCount ? INDEX.roles(facts.roleCount) : null), order: facts => -(facts.roleCount ?? 0) },
    { key: 'personal', label: INDEX.column.personal, wide: true, number: true, part: PART.getsAccess, text: facts => (facts.personal ? String(facts.personal) : null), order: facts => -(facts.personal ?? 0), needs: facts => facts.personal > 0 },
  ],
  screen: [
    { key: 'pairing', label: INDEX.column.pairing, pane: true, text: facts => (facts.paired ? INDEX.paired : INDEX.notPaired), order: facts => (facts.paired ? 0 : 1), needs: facts => !facts.paired },
    { key: 'areas', label: INDEX.column.areas, wide: true, text: facts => (facts.paired ? areasText(facts.areas) : null), order: facts => -(facts.areas?.length ?? 0) },
    { key: 'lastSeen', label: INDEX.column.lastSeen, text: (facts, now) => seen(facts.lastSeenAt, facts.seenKnown, now), hover: facts => momentWords(facts.lastSeenAt), order: facts => -(facts.lastSeenAt ?? 0), quiet: facts => facts.lastSeenAt == null },
  ],
  service: [
    // The call list itself, where it could be read: it is all a service can use. Without it, how long it is.
    { key: 'calls', label: INDEX.column.calls, text: facts => (facts.calls?.length ? facts.calls.map(call => call.entry).join(' ') : null), order: facts => -(facts.calls?.length ?? 0),
      cell: facts => <ul className="access-system__calls">{facts.calls.map(call => <li key={call.entry}><span className="access__id">{call.entry}</span>{call.conditional && <em>{SYSTEM.conditional}</em>}</li>)}</ul> },
    { key: 'apis', label: INDEX.column.apis, number: true, text: facts => (facts.calls?.length || facts.apiCount == null ? null : String(facts.apiCount)), order: facts => -(facts.apiCount ?? 0) },
    { key: 'lastCall', label: INDEX.column.lastCall, pane: true, text: (facts, now) => seen(facts.lastCalledAt, facts.seenKnown, now), hover: facts => momentWords(facts.lastCalledAt), order: facts => -(facts.lastCalledAt ?? 0), needs: facts => facts.seenKnown && facts.lastCalledAt == null },
  ],
  role: [
    { key: 'kind', label: INDEX.column.kind, pane: true, text: facts => (facts.builtIn ? INDEX.builtIn : INDEX.custom), order: facts => (facts.builtIn ? 0 : 1) },
    { key: 'people', label: INDEX.column.people, text: facts => (facts.people == null ? null : facts.people ? counted(facts.people, 'person', 'people') : COMMON.nobody), order: facts => -(facts.people ?? 0), needs: facts => !facts.builtIn && facts.unused },
    { key: 'screens', label: INDEX.column.screens, wide: true, number: true, text: facts => (facts.screens ? String(facts.screens) : null), order: facts => -(facts.screens ?? 0) },
    { key: 'patterns', label: INDEX.column.patterns, wide: true, number: true, text: facts => (facts.patterns == null ? null : String(facts.patterns)), order: facts => -(facts.patterns ?? 0), quiet: facts => !facts.patterns },
    { key: 'gives', label: INDEX.column.gives, wide: true, text: facts => (facts.gives == null ? null : INDEX.permissions(facts.gives)), order: facts => -(facts.gives ?? 0) },
  ],
};

// What a row's page lets somebody change: a person's access, a paired screen's areas, a role that was made here.
const CAN_EDIT = { person: () => true, screen: facts => facts.paired, role: facts => !facts.builtIn && facts.canChange !== false };

// Cold loads, saves and Retry read both sources together. A save between
// those reads can make either answer older. Correct just that answer once.
// Never put a name beside a count from a different revision.
function usePolicyOf(wanted, model) {
  const { summary, lock } = useAccessShell();
  const read = useAccessRead(wanted ? ACCESS_API : null, LOG_NAME.policy);
  const { data } = read;
  const pending = read.loading || summary?.loading;
  const failed = read.error || summary?.error;
  const mismatch = Boolean(wanted && model && data && data.revision !== model.policyRevision);
  const correction = useRef(null);
  const [checked, setChecked] = useState(false);
  const check = (...sources) => {
    // Keep a retry in flight until *both* of its answers have settled. The
    // previous mismatch must not trigger a third read before loading starts.
    const token = {};
    correction.current = token;
    setChecked(false);
    const reads = sources.map(source => source.refresh ? source.refresh({ followSuperseding: true }) : source.reload());
    Promise.allSettled(reads).then(() => {
      // Errors and refusals come from the resources themselves.
      if (correction.current === token) setChecked(true);
    });
  };
  useEffect(() => {
    if (pending) return;
    if (!mismatch) { correction.current = null; setChecked(false); return; }
    if (!failed && !lock && !correction.current) check(data.revision > model.policyRevision ? summary : read);
  }, [mismatch, pending, failed, lock, data, model, read, summary]);
  const retry = () => check(summary, read);
  const policy = wanted && data && data.revision === model?.policyRevision ? data : null;
  const state = failed ? 'error' : pending || (mismatch && !checked) ? 'waiting' : mismatch ? 'changed' : 'ready';
  return { policy, groups: { policy: state === 'ready' ? policy : null, state, retry: lock ? null : retry } };
}

function useIndex(kind, model) {
  // The saved policy fills in what an older summary does not say, and names the roles a person has.
  const { summary, lock } = useAccessShell();
  const reading = !lock?.handover && (Boolean(model) || !summary?.error);
  const { policy, groups } = usePolicyOf(reading && (kind === 'person' || kind === 'role'), model);
  // A service's call list is in the answer about what runs without a person.
  const system = useAccessRead(reading && kind === 'service' ? `${ACCESS_API}/system` : null, LOG_NAME.system);
  const nameOf = useNameOf();
  const rows = useMemo(() => {
    const given = id => (kind === 'role' ? policy?.roles?.find(role => role.id === id)?.name : null);
    const calls = id => (kind === 'service' ? system.data?.services?.find(entry => entry.id === id)?.calls ?? null : null);
    return (model?.index?.[COUNT[kind]] ?? []).map(row => ({ ...row, name: [nameOf(kind, row.id), given(row.id), row.label].find(name => name && name !== row.id) ?? null,
      facts: indexFacts(kind, { ...row, ...(calls(row.id) ? { calls: calls(row.id) } : {}) }, policy) }));
  }, [kind, model, policy, system.data, nameOf]);
  return { rows, groups };
}
const actionRoleColumns = [
  { ...COLUMNS.role.find(column => column.key === 'people'),
    text: facts => facts.people == null ? ACTIONS.statuses.unknown : facts.people ? counted(facts.people, 'person', 'people') : COMMON.nobody },
  { key: 'screens', label: INDEX.column.screens, number: true, text: facts => facts.screens?.toLocaleString() ?? ACTIONS.statuses.unknown,
    order: facts => -(facts.screens ?? -1) },
  { key: 'actions', label: ACTIONS.title, number: true, text: facts => facts.actions?.toLocaleString() ?? ACTIONS.statuses.unknown,
    order: facts => -(facts.actions ?? -1) },
];
// Old role links can search the kind, patterns and permission counts even
// when those facts are no longer displayed as individual columns.
const actionRoleSearch = [...actionRoleColumns, ...COLUMNS.role];
const rowText = (kind, row, now, columns = COLUMNS[kind]) => `${row.id} ${row.name ?? ''} ${columns.map(column => column.text(row.facts, now) ?? '').join(' ')}`.toLowerCase();
const matching = (kind, rows, words, now, columns) => rows.filter(row => { const text = rowText(kind, row, now, columns); return words.every(word => text.includes(word)); });
const wordsOf = text => text.toLowerCase().split(/\s+/).filter(Boolean);
const shownName = row => row.name ?? row.id;

/** One kind as a table: the name and its id, then the facts that tell the rows apart, each a column that sorts. */
export function IndexRows({ kind, rows, words, href = linkTo, editHref, actionRoles = false }) {
  const { lock } = useAccessShell();
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState(null);
  const now = Date.now();
  const available = actionRoles ? actionRoleColumns : COLUMNS[kind];
  const found = matching(kind, rows, words, now, actionRoles ? actionRoleSearch : available);
  if (!found.length) return <p className="access__none">{rows.length ? INDEX.nothingMatches : COMMON.none}</p>;
  // A column nobody has a value for is not drawn.
  const columns = available.filter(column => found.some(row => column.text(row.facts, now) != null));
  const by = sort && (sort.key === 'name' ? { order: null } : columns.find(column => column.key === sort.key));
  const ordered = !by ? found : [...found].sort((a, b) => {
    const [x, y] = by.order ? [by.order(a.facts), by.order(b.facts)] : [shownName(a).toLowerCase(), shownName(b).toLowerCase()];
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1) || shownName(a).localeCompare(shownName(b));
  });
  const pages = Math.ceil(ordered.length / PAGE_SIZE);
  const current = Math.min(page, pages - 1);
  const editable = !lock && Boolean(CAN_EDIT[kind]) && found.some(row => CAN_EDIT[kind](row.facts));
  const head = (key, label, className) => {
    const on = sort?.key === key;
    return <th key={key} role="columnheader" scope="col" className={className} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}>
      <UnstyledButton className="access-index__sort" aria-label={INDEX.sortBy(label)} onClick={() => setSort(on && sort.down ? null : { key, down: on })}>
        {label}{on && (sort.down ? <IconArrowDown size={12} stroke={2} aria-hidden="true" /> : <IconArrowUp size={12} stroke={2} aria-hidden="true" />)}
      </UnstyledButton>
    </th>;
  };
  return <>
    {actionRoles && <small className="access-map__note">{ACTIONS.definitionCount}</small>}
    <table role="table" className={`access-index access-index--${kind}`}>
      <thead role="rowgroup"><tr role="row">{head('name', KIND[kind].one)}
        {columns.map(column => head(column.key, column.label, `${column.number ? 'access-index__number' : ''}${column.wide ? ' access-index__wide' : ''}`.trim() || undefined))}
        {editable && <td role="cell" className="access-index__edit" />}</tr></thead>
      <tbody role="rowgroup">{ordered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => <tr key={row.id} role="row">
        <th role="rowheader" scope="row"><Link className={row.name ? 'access-index__name' : 'access-index__name access__id'}
          data-focus={actionRoles ? 'role:' + row.id : undefined} to={href({ kind, id: row.id })}>{shownName(row)}</Link>
          {row.name && <span className="access__id access-index__id">{row.id}</span>}</th>
        {columns.map(column => {
          const text = column.text(row.facts, now);
          const marked = text != null && column.needs?.(row.facts);
          const classes = [column.number && 'access-index__number', column.wide && 'access-index__wide', text == null && 'access-index__blank',
            marked && 'access-index__needs', text != null && column.quiet?.(row.facts) && 'access-index__quiet'].filter(Boolean).join(' ');
          // A fact a row does not have is an empty cell. A count that is a part of the row's page opens that part.
          return <td key={column.key} role="cell" title={column.hover?.(row.facts) ?? undefined} aria-label={text && !column.cell ? `${column.label}: ${text}` : undefined} className={classes || undefined}>
            {text != null && column.cell ? column.cell(row.facts) : text != null && column.part ? <Link to={`${linkTo({ kind, id: row.id })}#${column.part}`}>{text}</Link> : text}</td>;
        })}
        {/* What can be changed opens already in Edit: one step fewer on the way to a change. */}
        {editable && <td role="cell" className="access-index__edit">{CAN_EDIT[kind](row.facts)
          && <Link data-focus={actionRoles ? 'edit-role:' + row.id : undefined}
            to={editHref ? editHref(row.id) : `${linkTo({ kind, id: row.id })}?edit=1`} aria-label={INDEX.edit(shownName(row))}>{VERB.edit}</Link>}</td>}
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
export function KindSummary({ kind, rows, href = linkTo }) {
  const { states, needs } = summaryOf(kind, rows);
  const wanting = needs.filter(([, list]) => list.length);
  const made = INDEX.made[kind];
  return <aside className="access-about" aria-label={INDEX.summaryOf(kind)}>
    <p className="access-about__means">{INDEX.means[kind]}</p>
    {states.length > 0 && <dl className="access-about__states">{states.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>}
    <h2>{INDEX.attention}</h2>
    {wanting.length ? <ul className="access-about__needs">{wanting.map(([say, list]) => <li key={say(list)}>
      <span className="access-about__who">{list.slice(0, 3).map((row, index) => <React.Fragment key={row.id}>{index > 0 && (index === list.length - 1 ? ' and ' : ', ')}
        <Link to={href({ kind, id: row.id })}>{shownName(row)}</Link></React.Fragment>)}{list.length > 3 && INDEX.andMore(list.length - 3)}</span>
      <span className="access-about__what">{say(list)}</span>
    </li>)}</ul> : <p className="access__none">{INDEX.nothingNeeds}</p>}
    <p className="access-about__made">
      {made.text} <Link to={made.to ?? SYSTEM_PATH}>{made.link}</Link>
    </p>
  </aside>;
}

/**
 * The screens the other way round: each area, and the screens it is open on.
 * Areas are what a screen is paired for, so this is where to see which screens share one.
 */
function AreasOf({ rows }) {
  const areas = new Map();
  for (const row of rows) for (const area of row.facts.paired ? row.facts.areas ?? [] : []) {
    const entry = areas.get(area.id) ?? areas.set(area.id, { use: [], look: [] }).get(area.id);
    entry[area.act ? 'use' : 'look'].push(row);
  }
  if (!areas.size) return null;
  const links = list => (list.length ? list.map((row, index) => <React.Fragment key={row.id}>{index > 0 && ', '}<Link to={linkTo({ kind: 'screen', id: row.id })}>{shownName(row)}</Link></React.Fragment>) : null);
  return <section className="access-index__areas" aria-label={INDEX.areas.title}>
    <h2>{INDEX.areas.title}<span className="access__count">{areas.size}</span></h2>
    <p className="access__job">{INDEX.areas.job}</p>
    <table className="access-index">
      <thead><tr><th scope="col">{INDEX.areas.area}</th><th scope="col">{INDEX.areas.use}</th><th scope="col">{INDEX.areas.look}</th></tr></thead>
      <tbody>{[...areas].sort(([a], [b]) => (AREAS[a]?.label ?? a).localeCompare(AREAS[b]?.label ?? b)).map(([id, entry]) => <tr key={id}>
        <th scope="row"><span className="access-index__name">{AREAS[id]?.label ?? id}</span>{AREAS[id] && AREAS[id].label !== id && <span className="access__id access-index__id">{id}</span>}</th>
        <td className={entry.use.length ? undefined : 'access-index__blank'}>{entry.use.length > 0 && <span className="access-index__said">{INDEX.areas.use} </span>}{links(entry.use)}</td>
        <td className={entry.look.length ? undefined : 'access-index__blank'}>{entry.look.length > 0 && <span className="access-index__said">{INDEX.areas.look} </span>}{links(entry.look)}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}

/**
 * The list of a kind standing beside the page that is open: the same rows,
 * each with its first fact, the open one marked. It is drawn only where there
 * is room for both; on a narrower screen the list is its own page.
 */
export function IndexPane({ kind, current, group }) {
  const { model, lock } = useAccessShell();
  const [text, setText] = useState('');
  const { rows, groups } = useIndex(kind, model);
  const word = KIND[kind].many;
  const now = Date.now();
  const found = matching(kind, rows, wordsOf(text), now);
  const column = COLUMNS[kind].find(entry => entry.pane);
  const needs = row => COLUMNS[kind].some(entry => entry.needs?.(row.facts) && entry.text(row.facts, now) != null);
  return <nav className="access-pane" aria-label={word}>
    <div className="access-pane__head">
      <Link className="access-pane__title" to={LIST_PATH[kind]}>{word}</Link>
      <span className="access__count">{rows.length.toLocaleString()}</span>
      {kind === 'role' && !lock && <Link className="access-pane__new" to={NEW_ROLE_PATH} aria-current={current == null ? 'page' : undefined}>{ROLE_EDIT.newRole}</Link>}
    </div>
    {rows.length > 12 && <TextInput className="access-pane__filter" size="xs" type="search" aria-label={INDEX.filter(kind)} placeholder={INDEX.filter(kind)}
      leftSection={<IconSearch size={14} stroke={1.75} />} value={text} onChange={event => setText(event.currentTarget.value)} />}
    {!found.length ? <p className="access__none">{rows.length ? INDEX.nothingMatches : model ? COMMON.none : ''}</p>
      : <ul className="access-pane__rows">{found.map(row => <li key={row.id}>
        <Link to={linkTo({ kind, id: row.id })} aria-current={row.id === current ? 'page' : undefined}>
          <span className={row.name ? 'access-pane__name' : 'access-pane__name access__id'}>{shownName(row)}</span>
          {column?.text(row.facts, now) && <span className={`access-pane__fact${needs(row) ? ' access-pane__fact--needs' : ''}`}>{column.text(row.facts, now)}</span>}
        </Link></li>)}</ul>}
    {kind === 'person' && <GroupsInPane {...groups} current={group} />}
  </nav>;
}

/** `/admin/access/people`, `/screens`, `/services`, `/roles`: everything of one kind as a table, with what the kind comes to beside it. */
export function IndexPage({ kind }) {
  const { lock } = useAccessShell();
  const { data: model, loading, error, reload } = useAccessModel();
  const filter = useFilter();
  const word = KIND[kind].many;
  const { rows, groups } = useIndex(kind, model);
  const unknown = model && model.counts?.[COUNT[kind]] == null;
  const listed = Boolean(model) && !unknown;
  return <div className="access access--list access--index">
    <header className="access-list__head">
      <h1 className="access__title">{word}</h1>
      {listed && <span className="access__count access-list__count">{rows.length.toLocaleString()}</span>}
      {rows.length > 12 && <FilterBox label={INDEX.filter(kind)} filter={filter} />}
      {kind === 'role' && !lock && <Link className="access-list__new" to={NEW_ROLE_PATH}>{ROLE_EDIT.newRole}</Link>}
    </header>
    {loading && !model && <LoadingState label={lower(word)} rows={5} />}
    {!(loading && !model) && Boolean(error || !model) && <AccessProblem error={error} what={capital(COMMON.thing.model)} onRetry={reload} />}
    {!error && Boolean(unknown) && <p className="access__none" role="status">{INDEX.cannotList(kind, reasonText(model.reasons?.[COUNT[kind]]))}</p>}
    {Boolean(model) && !error && !unknown && <div className="access-index__frame">
            <div className="access-index__table"><IndexRows kind={kind} rows={rows} words={wordsOf(filter.query)} />
              {kind === 'screen' && <AreasOf rows={rows} />}
              {kind === 'person' && <GroupsPart {...groups} />}</div>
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
  const [params] = useSearchParams();
  const word = KIND[kind].many;
  if (wide || params.get('at') || (kind !== 'permission' && params.get('show'))) return <BranchPage kind={kind} back={!wide} />;
  // On a narrow screen the tree is the page: one line a row, a name opening its own page.
  return <div className="access access--list access--catalog">
    <header className="access-list__head"><h1 className="access__title">{word}</h1></header>
    <TreePane kind={kind} page />
  </div>;
}
