import React, { useContext, useEffect, useRef, useState } from 'react';
import { Button, NativeSelect, SegmentedControl, UnstyledButton } from '@mantine/core';
import { EntityLink, Figure, Figures, PagedRows, Pager, Section, soft } from './EntityPage.jsx';
import { Link, useSearchParams } from 'react-router-dom';
import { ACCESS_API, MODE_PATH, linkTo } from './accessLinks.js';
import { COMMON, HEADING, KIND, LOG_NAME, REFUSAL, WARN, WARNING_CLASS, WARNING_CLASS_ORDER, WORD, capital, sinceWords, momentWords } from './words.js';
import { useAccessRead } from './useAccessModel.js';
import { WarningsTold, useNameOf, useNarrowPage } from './accessShell.js';

// What Enforce would refuse, read back from the warning log: on the Overview
// for the whole house, and on a caller's, an operation's, a permission's, a role's or a group's
// page for that one thing. __docs/reference/iam/access-model.md

export const PERIODS = Object.entries(REFUSAL.period).map(([value, { label, words }]) => ({ value, label, words }));
const periodWords = since => PERIODS.find(period => period.value === since)?.words ?? REFUSAL.thePeriod;
const GROUP_PAGE = 10;
/** The server keeps one answer for thirty seconds; a published change shows in the log after that. */
export const REREAD_AFTER_MS = [35_000, 70_000];

/** The route that answers for a scope: `{ callerKind, callerId }`, `{ operation }`, `{ permission }`, `{ role }`, `{ group }` or the whole house. */
export function refusalsPath(scope = {}, since = '24h') {
  const query = new URLSearchParams({ since });
  for (const key of ['callerKind', 'callerId', 'operation', 'permission', 'role', 'group']) if (scope[key]) query.set(key, scope[key]);
  if (scope.limit) query.set('limit', String(scope.limit));
  return `${ACCESS_API}/refusals?${query}`;
}
export function useRefusals(scope, since, enabled = true) {
  return useAccessRead(enabled ? refusalsPath(scope, since) : null, LOG_NAME.refusals);
}

/** A moment as the page shows it, or "?" when the log gave none. */
export function when(iso) {
  return momentWords(iso) ?? '?';
}
/** How long before the report was read. */
export const ago = (iso, until) => sinceWords(Date.parse(iso), Date.parse(until));

const UNAVAILABLE = REFUSAL.unavailable;

/** A reason in a few words, for a line that sums up several. */
const words = code => String(code ?? REFUSAL.notRecorded).replaceAll('_', ' ');
export const shortReason = code => REFUSAL.short[code] ?? words(code);

/** Why Enforce would refuse it, and what would change that. */
export function refusalReason(kind) {
  const area = kind.screenArea;
  switch (kind.reason) {
    case 'sign_in_or_enrolled_device_required':
      return area ? <>{REFUSAL.unpairedWith} {area === 'any' ? REFUSAL.anyArea : <>{REFUSAL.theArea} <span className="access__id">{area}</span></>}.</>
        : REFUSAL.unpaired;
    case 'not_open_to_this_screen':
      return area === 'any' ? REFUSAL.anyScreen
        : area ? <>{REFUSAL.outsideWith} <span className="access__id">{area}</span> {REFUSAL.opensIt}</>
          : REFUSAL.outside;
    default: return REFUSAL.why[kind.reason] ?? capital(words(kind.reason)) + '.';
  }
}

const KIND_OF_CALLER = { person: KIND.person.one, screen: KIND.screen.one, service: KIND.service.one };
const UNRECORDED = REFUSAL.unnamed;
const whoKeyOf = group => [group.callerKind, group.callerId].map(String).join(':');
const FILTER = WARN.filter;
const sameCaller = (a, b) => a.callerKind === b.callerKind && (a.callerId ?? null) === (b.callerId ?? null);

/** Who asked. A caller the log does not name is said to be unnamed, and is never guessed. */
export function Caller({ row }) {
  const { callerKind, callerId } = row;
  if (callerId && KIND_OF_CALLER[callerKind]) {
    return <><EntityLink kind={callerKind} id={callerId} /><span className="access__row-note">{KIND_OF_CALLER[callerKind]}</span></>;
  }
  if (callerKind === 'anonymous' || callerKind === 'program') return <><span className="access__refusals-who">{REFUSAL.who[callerKind]}</span><span className="access__row-note">{REFUSAL.whoNote[callerKind]}</span></>;
  return <><span className="access__refusals-who">{UNRECORDED[callerKind] ?? REFUSAL.somebody}</span>
    <span className="access__row-note">{REFUSAL.notRecordedWhich}</span></>;
}

/** Who asked, in plain words: a name, an id where there is no name, or what is known of somebody the log does not name. */
function useCallerWords() {
  const nameOf = useNameOf();
  return ({ callerKind, callerId }) => (callerId ? nameOf(callerKind, callerId) ?? callerId : REFUSAL.who[callerKind] ?? UNRECORDED[callerKind] ?? REFUSAL.somebody);
}

function Route({ kind }) {
  if (kind.operationId) return <EntityLink kind="operation" id={kind.operationId} label={kind.route ?? kind.operationId}>{soft(kind.route ?? kind.operationId)}</EntityLink>;
  // The log names no route for live connections and messages it could not place.
  if (!kind.route) return <span className="access__refusals-who">{REFUSAL.liveUnnamed}</span>;
  return <><span className="access__id">{soft(kind.route)}</span><span className="access__row-note">{REFUSAL.noContract}</span></>;
}

/** One kind of would-be refusal. `show` says which of caller and route the list around it has not already said. */
export function KindRow({ kind, show = 'both', until, revision = null, step = true }) {
  const stale = kind.policyRevision != null && revision != null && kind.policyRevision < revision;
  return <li>
    <span className="access__row-main">
      {show !== 'route' && <Caller row={kind} />}
      {show !== 'caller' && <span className={`access__refusals-route${show === 'both' ? ' access__refusals-route--own-line' : ''}`}><Route kind={kind} /></span>}
      {show !== 'route' && kind.roles && <span className="access__row-note">{REFUSAL.roles(kind.roles.split(',').join(', '))}</span>}
      {show !== 'route' && kind.claimedDevices?.length > 0 && <span className="access__row-note">{REFUSAL.claimed(kind.claimedDevices.join(', '))}</span>}
    </span>
    <span className="access__row-why">{refusalReason(kind)}
      {step && kind.nextStep && <span className="access__refusals-next">{REFUSAL.next(kind.nextStep)}</span>}
      {kind.permission && <span className="access__refusals-needs">{REFUSAL.needs} <EntityLink kind="permission" id={kind.permission} /></span>}
      {stale && <span className="access__refusals-stale">{REFUSAL.stale(kind.policyRevision, revision)}</span>}
    </span>
    <span className="access__seen">
      <span><Figure count={kind.count} one={REFUSAL.request} /></span>
      <span>{REFUSAL.first(when(kind.firstSeen))}</span>
      <span>{REFUSAL.last(when(kind.lastSeen), ago(kind.lastSeen, until))}</span>
    </span>
  </li>;
}

/**
 * A warning on a phone, in three lines: who and how often, on which API, what it needs and how lately. It opens to the
 * rest, and to the pages it names. The lines hold no links of their own, so the whole of them is one thing to press.
 */
function KindLines({ kind, show, until, revision, step, reason }) {
  const callerWords = useCallerWords();
  const stale = kind.policyRevision != null && revision != null && kind.policyRevision < revision;
  const who = show === 'route' ? null : callerWords(kind);
  const api = show === 'caller' ? null : <span className={kind.route ?? kind.operationId ? 'access__id' : undefined}>{soft(kind.route ?? kind.operationId ?? REFUSAL.liveUnnamed)}</span>;
  // "Without the permission" is what "needs …" says. Another reason is said in its place, unless it stands above the list.
  const needs = Boolean(kind.permission) && (!reason || kind.reason === 'not_permitted');
  const why = needs ? <>{REFUSAL.needs} <span className="access__id">{kind.permission}</span></> : reason ? shortReason(kind.reason) : null;
  const since = ago(kind.lastSeen, until);
  const pages = [
    who && kind.callerId && KIND_OF_CALLER[kind.callerKind] && { kind: kind.callerKind, id: kind.callerId, name: who },
    api && kind.operationId && { kind: 'operation', id: kind.operationId, name: kind.route ?? kind.operationId },
    kind.permission && { kind: 'permission', id: kind.permission, name: kind.permission },
  ].filter(Boolean);
  return <li><details className="access-warning">
    <summary>
      <span className="access-warning__first"><span className="access-warning__name">{who ?? api}</span> <span className="access-warning__count"><Figure count={kind.count} one={REFUSAL.request} /></span></span>
      {who && api && <span className="access-warning__line">{api}</span>}
      <span className="access-warning__line">{why}{why && since && ' · '}{since}</span>
    </summary>
    <div className="access-warning__rest">
      {reason && <p>{refusalReason(kind)}</p>}
      {step && kind.nextStep && <p>{REFUSAL.next(kind.nextStep)}</p>}
      {kind.permission && !needs && <p>{REFUSAL.needs} <span className="access__id">{kind.permission}</span></p>}
      {kind.route && !kind.operationId && <p>{capital(REFUSAL.noContract)}</p>}
      {who && !kind.callerId && <p>{capital(REFUSAL.whoNote[kind.callerKind] ?? REFUSAL.notRecordedWhich)}</p>}
      {show !== 'route' && kind.roles && <p>{capital(REFUSAL.roles(kind.roles.split(',').join(', ')))}</p>}
      {show !== 'route' && kind.claimedDevices?.length > 0 && <p>{capital(REFUSAL.claimed(kind.claimedDevices.join(', ')))}</p>}
      {stale && <p className="access__refusals-stale">{REFUSAL.stale(kind.policyRevision, revision)}</p>}
      <p className="access-warning__seen">{capital(REFUSAL.first(when(kind.firstSeen)))}, {REFUSAL.last(when(kind.lastSeen))}</p>
      {pages.length > 0 && <p className="access-warning__pages">{pages.map(page => <Link key={page.kind} to={linkTo(page)} aria-label={`${REFUSAL.open(page.kind)} ${page.name}`}>{REFUSAL.open(page.kind)}</Link>)}</p>}
    </div>
  </details></li>;
}

const textOfKind = kind => `${kind.callerId ?? kind.callerKind} ${kind.route ?? ''} ${kind.operationId ?? ''} ${kind.permission ?? ''} ${shortReason(kind.reason)} ${kind.nextStep ?? ''}`;
function KindRows({ kinds, show, until, revision, step = true }) {
  // A next step every row shares is said once, above them; a row keeps its own only when the rows differ.
  const steps = [...new Set(kinds.map(kind => kind.nextStep).filter(Boolean))];
  const shared = step && kinds.length > 1 && steps.length === 1 && kinds.every(kind => kind.nextStep);
  const box = useRef(null);
  const narrow = useNarrowPage(box);
  // So is a reason on a phone, where a row has no column for it. The table of a wide page keeps it in its column.
  const alike = narrow && kinds.length > 1 && kinds.every(kind => kind.reason === kinds[0].reason && kind.screenArea === kinds[0].screenArea);
  const keyOf = kind => [kind.callerKind, kind.callerId, kind.roles, kind.operation, kind.method, kind.route, kind.permission, kind.reason].map(String).join(':');
  const own = step && !shared;
  return <div ref={box} className="access-kinds">
    {alike && <p className="access-classes__next">{refusalReason(kinds[0])}</p>}
    {shared && <p className="access-classes__next">{REFUSAL.next(steps[0])}</p>}
    <PagedRows rows={kinds} label={REFUSAL.listed} className={narrow ? 'access__rows--lines' : 'access__rows--refusals'} textOf={textOfKind}
      renderRow={kind => (narrow ? <KindLines key={keyOf(kind)} kind={kind} show={show} until={until} revision={revision} step={own} reason={!alike} />
        : <KindRow key={keyOf(kind)} kind={kind} show={show} until={until} revision={revision} step={own} />)} />
  </div>;
}

/** The newest last-seen among kinds, when every kind of the group is listed; otherwise it is not known here. */
function lastOf(listed, expected) {
  if (!listed.length || listed.length < expected) return null;
  return listed.map(kind => kind.lastSeen).sort().at(-1);
}

/** Callers or routes, each opening to its kinds. Never more than ten groups on screen. */
function Groups({ groups, label, keyOf, head, kindsOf, show, until, revision }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(groups.length / GROUP_PAGE));
  const current = Math.min(page, pages - 1);
  // The rule over each row is filled as far as its share of the largest, so the heavy ones are seen before they are read.
  const most = Math.max(1, ...groups.map(group => group.count));
  return <div className="access__paged">
    {groups.slice(current * GROUP_PAGE, (current + 1) * GROUP_PAGE).map(group => {
      const listed = kindsOf(group);
      const last = lastOf(listed, group.kinds);
      const reasons = [...new Set(listed.map(kind => shortReason(kind.reason)))];
      return <details key={keyOf(group)} className="access__group access__group--refusals" style={{ '--share': `${Math.max(1, Math.round(100 * group.count / most))}%` }}>
        <summary>
          <span className="access__group-name">{head(group)}</span>
          <span className="access__group-reasons">{reasons.slice(0, 2).join('; ')}{reasons.length > 2 && REFUSAL.moreReasons(reasons.length - 2)}</span>
          <span className="access__group-count"><span><Figure count={group.count} one={REFUSAL.request} /></span><span className="access__sep">, </span><span>{REFUSAL.warnings(group.kinds)}{last && REFUSAL.lastSeen(ago(last, until))}</span></span>
        </summary>
        <KindRows kinds={listed} show={show} until={until} revision={revision} />
        {listed.length < group.kinds && <p className="access__row-note access__group-rest">{REFUSAL.notListed(group.kinds - listed.length)}</p>}
      </details>;
    })}
    <Pager page={current} pages={pages} total={groups.length} pageSize={GROUP_PAGE} onPage={setPage} label={label} />
  </div>;
}

const classWord = id => WARNING_CLASS[id]?.word ?? capital(words(id));
/** The report's classes in reading order, each with its listed kinds. Null when the server does not class warnings. */
export function classesOf(report) {
  if (!Array.isArray(report?.classTotals) || !report.classTotals.length) return null;
  const order = id => (WARNING_CLASS_ORDER.indexOf(id) + 1) || 99;
  return [...report.classTotals].sort((a, b) => order(a.classification) - order(b.classification))
    .map(row => ({ ...row, listed: (report.kinds ?? []).filter(kind => kind.classification === row.classification) }));
}

const TOP = 3;
/**
 * Who a class of warnings is mostly about: its callers, the most requests first, each with how many requests on how
 * many APIs. `whole` is false when the report left warnings of the class out, so the figures are the least they can be.
 */
export function callersOf({ listed, kinds }) {
  const found = new Map();
  for (const kind of listed) {
    const row = found.get(whoKeyOf(kind)) ?? { callerKind: kind.callerKind, callerId: kind.callerId ?? null, count: 0, apis: new Set() };
    row.count += kind.count;
    // Live messages the log could not place name no API, so they count as none.
    if (kind.operationId ?? kind.route) row.apis.add(kind.operationId ?? kind.route);
    found.set(whoKeyOf(kind), row);
  }
  return { whole: listed.length >= kinds, callers: [...found.values()].map(row => ({ ...row, apis: row.apis.size })).sort((a, b) => b.count - a.count) };
}

/** The first few callers of a class without opening it, each the way to its warnings, then the way to all of them. */
function TopCallers({ row, share }) {
  const [params] = useSearchParams();
  const named = useCallerWords();
  const { whole, callers } = callersOf(row);
  if (!callers.length) return null;
  const to = who => { const next = new URLSearchParams(params); next.set('class', row.classification); if (who) next.set('who', who); return { search: `?${next}` }; };
  const top = callers.slice(0, TOP).map(caller => ({ ...caller, name: named(caller) }));
  // Two that share a name are told apart by their ids.
  const twice = name => top.filter(caller => caller.name === name).length > 1;
  const rest = callers.length - top.length;
  return <ul className="access-classes__top" style={{ '--share': share }} aria-label={REFUSAL.topOf(classWord(row.classification))}>
    {top.map(caller => <li key={whoKeyOf(caller)}>
      <Link to={to(whoKey(caller))}>{caller.name}</Link>{caller.callerId && twice(caller.name) && <span className="access__id">{caller.callerId}</span>}
      <span className="access-classes__top-count">{REFUSAL.topCount(caller.count, caller.apis, whole)}</span>
    </li>)}
    {(rest > 0 || !whole) && <li><Link to={to(null)}>{whole ? REFUSAL.andMore(rest) : REFUSAL.allOf(row.kinds)}</Link></li>}
  </ul>;
}

/**
 * The Warnings page itself: the four classes, each with how much of the period
 * it is and what would stop it. The totals are the page, so every class starts
 * closed; one opens to its warnings, the most frequent first, with the next
 * step said once above them when they all share it and on each row when not.
 * Under what would be refused stand the first few callers without opening it.
 */
export function WarningClasses({ report, revision }) {
  const classes = classesOf(report);
  const total = Math.max(1, classes.reduce((sum, row) => sum + row.count, 0));
  return <div className="access-classes" role="group" aria-label={REFUSAL.byClass}>
    {classes.map(row => {
      const share = row.count / total;
      const percent = !row.count ? null : share < 0.01 ? REFUSAL.under1 : `${Math.round(100 * share)}%`;
      const bar = `${row.count ? Math.max(1, Math.round(100 * share)) : 0}%`;
      const steps = [...new Set(row.listed.map(kind => kind.nextStep).filter(Boolean))];
      return <React.Fragment key={row.classification}><details className="access-classes__class"
        style={{ '--share': bar }}>
        <summary>
          <span className="access-classes__name">{classWord(row.classification)}</span>
          <span className="access-classes__means">{WARNING_CLASS[row.classification]?.means}</span>
          <span className="access-classes__count"><b className="access__figure">{row.count.toLocaleString()}</b> {REFUSAL.requestWord(row.count)}{percent && <>, {percent}</>}</span>
          <span className="access-classes__kinds">{REFUSAL.warnings(row.kinds)}</span>
        </summary>
        {steps.length === 1 && <p className="access-classes__next">{REFUSAL.next(steps[0])}</p>}
        {row.listed.length > 0 ? <KindRows kinds={row.listed} show="both" until={report.until} revision={revision} step={steps.length > 1} />
          : <p className="access__none">{row.kinds ? REFUSAL.noneListed : REFUSAL.noneInPeriod}</p>}
        {row.listed.length > 0 && row.listed.length < row.kinds && <p className="access__row-note access__group-rest">{REFUSAL.notListed(row.kinds - row.listed.length)}</p>}
      </details>
      {/* Opened, the class lists every warning, so its short list stands aside (Access styles). */}
      {row.classification === 'real_refusal' && <TopCallers row={row} share={bar} />}</React.Fragment>;
    })}
  </div>;
}

/** What makes the figures of a period lower than the truth. */
export function cautions(notJudged) {
  if (!notJudged) return [];
  return [
    notJudged.complete === false && REFUSAL.lowRows,
    notJudged.listWasFull && REFUSAL.listFull,
    notJudged.gaps?.length > 0 && REFUSAL.gaps(notJudged.gaps.length),
    notJudged.failed > 0 && REFUSAL.broke(notJudged.failed),
  ].filter(Boolean);
}

/** What can make a list short, or a list of none untrue: rows or warnings that did not reach it. */
const missed = (notJudged, said = REFUSAL) => [notJudged?.complete === false && said.lowRows, notJudged?.listWasFull && said.listFull].filter(Boolean);
/** The notes under a list. A role's page leaves out the household's own figures and says only what may be missing. */
const notesOf = (report, said) => (said.lowRows ? missed(report.notJudged, said) : report.total > 0 ? cautions(report.notJudged) : missed(report.notJudged));

function PeriodSwitch({ since, onSince, loading }) {
  return <span className="access__period">
    {loading && <span className="access__row-note" role="status">{REFUSAL.reading}</span>}
    <SegmentedControl size="xs" aria-label={REFUSAL.periodLabel} value={since} onChange={onSince} data={PERIODS.map(({ value, label }) => ({ value, label }))} />
  </span>;
}

/** The states every refusals block shares before it has rows to show: null when the report can be shown, false when there is nothing to say yet.
 * `missing` is what to say when the server does not know what was asked about. */
function standing({ resource, mode, missing = null }) {
  const { data, loading, error, reload } = resource;
  if (missing && error?.status === 404 && !data) {
    return <p className="access__none" role="status">{missing}{' '}
      <Button size="compact-xs" variant="default" onClick={reload}>{REFUSAL.askAgain}</Button></p>;
  }
  if (error && !data) {
    return <p className="access__lock" role="alert">{REFUSAL.unread}{' '}
      <Button size="compact-xs" variant="default" onClick={reload}>{COMMON.retry}</Button></p>;
  }
  if (!data) return loading ? <p className="access__none" role="status">{REFUSAL.reading}</p> : false;
  if (data.available === false) {
    return <p className="access__lock" role="status">{REFUSAL.cannotAsk(UNAVAILABLE[data.reason] ?? words(data.reason))}{' '}
      {data.reason !== 'log_store_not_configured' && <Button size="compact-xs" variant="default" onClick={reload}>{REFUSAL.askAgain}</Button>}</p>;
  }
  if (mode === 'off' && !data.total) {
    return <p className="access__lock" role="status">{REFUSAL.off}{' '}
      <Link to={MODE_PATH}>{REFUSAL.switchToWarn}</Link> {REFUSAL.toSee}</p>;
  }
  return null;
}

const OFF_NOTE = <p className="access__lock" role="status">{REFUSAL.offEarlier}</p>;

/** What was judged, so that an empty list is not read as "covered". */
function judgedLine(notJudged, since, total = 0) {
  if (!notJudged) return null;
  if (!notJudged.summaries || !notJudged.checked) {
    if (total > 0) return REFUSAL.noSummaryYet;
    return REFUSAL.nothingChecked(periodWords(since));
  }
  return REFUSAL.checked(notJudged.checked, when(notJudged.firstSummary), when(notJudged.lastSummary));
}

function Frame({ job, since, onSince, loading, filters = null, children }) {
  return <section className="access__section access__refusals" aria-label={REFUSAL.title}>
    <div className="access__section-head"><h2>{REFUSAL.title}</h2><PeriodSwitch since={since} onSince={onSince} loading={loading} /></div>
    <p className="access__job">{job}</p>
    {filters}
    {children}
  </section>;
}

/** Who asked, as the address of the Warnings page says it (`?who=`), and as the report is asked for it. */
export const whoKey = row => `${row.callerKind}:${row.callerId ?? ''}`;
export function whoScope(who) {
  if (!who) return {};
  const at = who.indexOf(':');
  const callerKind = at < 0 ? who : who.slice(0, at);
  const callerId = at < 0 ? '' : who.slice(at + 1);
  return { callerKind, ...(callerId ? { callerId } : {}) };
}

/**
 * The filters of the Warnings page: who asked, which API, which class. The
 * choices are the ones the period has warnings for, the heaviest first; each
 * is kept in the address, so a filtered page can be linked to.
 */
export function WarningFilters({ filter }) {
  const nameOf = useNameOf();
  const { who, api, kind, options, set } = filter;
  const whoLabel = row => (row.callerId ? REFUSAL.whoOfKind(nameOf(row.callerKind, row.callerId) ?? row.callerId, (KIND_OF_CALLER[row.callerKind] ?? row.callerKind).toLowerCase())
    : REFUSAL.who[row.callerKind] ?? UNRECORDED[row.callerKind] ?? row.callerKind);
  const callers = (options?.callers ?? []).map(row => ({ value: whoKey(row), label: whoLabel(row) }));
  const routes = (options?.routes ?? []).filter(row => row.operationId).map(row => ({ value: row.operationId, label: row.route ?? row.operationId }));
  // What the address asks for stays choosable even when the period has nothing for it.
  if (who && !callers.some(row => row.value === who)) callers.unshift({ value: who, label: whoLabel(whoScope(who)) });
  if (api && !routes.some(row => row.value === api)) routes.unshift({ value: api, label: api });
  const classes = (options?.classTotals ?? []).map(row => ({ value: row.classification, label: classWord(row.classification) }));
  const on = Boolean(who || api || kind);
  return <div className="access-filters" role="group" aria-label={FILTER.label}>
    <NativeSelect size="xs" aria-label={FILTER.who} value={who} data={[{ value: '', label: FILTER.anybody }, ...callers]} onChange={event => set({ who: event.currentTarget.value })} />
    <NativeSelect size="xs" aria-label={FILTER.api} value={api} data={[{ value: '', label: FILTER.anyApi }, ...routes]} onChange={event => set({ api: event.currentTarget.value })} />
    {classes.length > 0 && <NativeSelect size="xs" aria-label={FILTER.kind} value={kind} data={[{ value: '', label: FILTER.anyClass }, ...classes]} onChange={event => set({ class: event.currentTarget.value })} />}
    {on && <UnstyledButton className="access-filters__clear" onClick={() => set({ who: '', api: '', class: '' })}>{FILTER.clear}</UnstyledButton>}
  </div>;
}

/**
 * The Overview's block: totals for the period, then the callers and the routes,
 * each opening to its kinds. What was not judged is in "Not checked" below it.
 */
/**
 * A figure of the headline that the filters list: pressing it opens the choice that holds what it counted.
 * Where there are no filters (the Overview) it is the figure alone.
 */
function Lists({ filter, label, count, children }) {
  if (!filter) return <b>{children}</b>;
  const show = () => {
    const choice = document.querySelector(`.access-filters select[aria-label="${label}"]`);
    choice?.focus();
    // Not every browser opens a choice from code; the focus alone still puts the list one key away.
    try { choice?.showPicker?.(); } catch { /* Focused, which is enough. */ }
  };
  return <UnstyledButton className="access__figure-link" aria-label={WARN.figureOf(label, count)} onClick={show}><b>{children}</b></UnstyledButton>;
}

export function RefusalsOverview({ model, resource, since, onSince, filter = null }) {
  const report = resource.data;
  const filtered = Boolean(filter && (filter.who || filter.api || filter.kind));
  const matching = filtered && report?.kinds ? report.kinds.filter(row => (!filter.kind || row.classification === filter.kind)
    // Somebody with no id: the server narrows to the kind only, so the ones that do have an id are left out here.
    && (!filter.who?.endsWith(':') || row.callerId == null)) : [];
  const blocked = standing({ resource, mode: model?.mode });
  const notJudged = report?.notJudged;
  const nothingJudged = notJudged && (!notJudged.summaries || !notJudged.checked);
  const low = cautions(notJudged);
  return <Frame since={since} onSince={onSince} loading={resource.loading && Boolean(report)}
    filters={filter && report?.available !== false && (report || filtered) ? <WarningFilters filter={filter} /> : null}
    job={REFUSAL.job}>
    {blocked ?? (filtered ? <>
      {model?.mode === 'off' && OFF_NOTE}
      {/* A filtered page is the warnings themselves: who, what and why on each row. */}
      <p className={matching.length ? 'access__refusals-total' : 'access__none'} role="status">{matching.length
        ? WARN.filtered(matching.reduce((sum, row) => sum + row.count, 0), matching.length) : WARN.filteredNone}</p>
      {matching.length > 0 && <KindRows kinds={matching} show={filter.who && !filter.api ? 'route' : filter.api && !filter.who ? 'caller' : 'both'} until={report.until} revision={model?.policyRevision} />}
    </> : <>
      {model?.mode === 'off' && OFF_NOTE}
      {report.total > 0 ? <p className="access__refusals-total">
        {/* With the server's classes only one of them is what Enforce would really refuse: the total is what was logged. */}
        <b>{REFUSAL.requests(report.refusals)}</b> {classesOf(report) ? REFUSAL.raised : REFUSAL.wouldRefuse} {REFUSAL.inPeriodIn(periodWords(since))} <b>{REFUSAL.warnings(report.total)}</b>, {REFUSAL.from} <Lists filter={filter} label={FILTER.who} count={report.callers.length}>{report.callers.length.toLocaleString()}</Lists> {REFUSAL.whoAskedOn} <Lists filter={filter} label={FILTER.api} count={report.routes.length}>{REFUSAL.apis(report.routes.length)}</Lists>.
      </p> : !nothingJudged && <p className="access__refusals-total">{REFUSAL.nothingRefused(periodWords(since))}</p>}
      {/* With nothing said about what was checked there is no line at all. */}
      {notJudged && <p className={nothingJudged && !report.total ? 'access__refusals-total' : 'access__refusals-judged'}>{judgedLine(notJudged, since, report.total)}
        {/* How many is said once, under Not covered, with the list of them. */}
        {!nothingJudged && notJudged?.unchecked > 0 && <> {WARN.someNotCovered}</>}
        {!nothingJudged && low.length > 0 && <> {REFUSAL.figuresLow} <a href="#not-covered">{WORD.notCovered}</a> {REFUSAL.saysWhy}</>}
      </p>}
      {report.total > 0 && classesOf(report) && <WarningClasses report={report} revision={model?.policyRevision} />}
      {report.total > 0 && !classesOf(report) && <div className="access__split access__refusals-lists">
        <div>
          <h3>{REFUSAL.byWho}<span className="access__count">{report.callers.length}</span></h3>
          <Groups groups={report.callers} label={REFUSAL.whoAsked} until={report.until} revision={model?.policyRevision} show="route"
            keyOf={whoKeyOf} head={group => <Caller row={group} />}
            kindsOf={group => report.kinds.filter(kind => sameCaller(kind, group))} />
        </div>
        <div>
          <h3>{REFUSAL.byApi}<span className="access__count">{report.routes.length}</span></h3>
          <Groups groups={report.routes} label={KIND.operation.many} until={report.until} revision={model?.policyRevision} show="caller"
            keyOf={group => String(group.route)} head={group => <Route kind={group} />}
            kindsOf={group => report.kinds.filter(kind => kind.route === group.route)} />
        </div>
      </div>}
    </>)}
  </Frame>;
}

const NOT_COVERED = REFUSAL.never;

/** The period's own figures for what was not judged, inside the Overview's "Not checked". */
/** A figure that opens the list of what it counted, kept beside it under `id`. */
export function Opens({ id, count, open, onToggle, one = null, label = null }) {
  return <UnstyledButton className="access__figure access__figure--opens" aria-expanded={open === id} aria-controls={id} aria-label={label ? WARN.figureOf(label, count) : undefined} onClick={() => onToggle(open === id ? null : id)}>
    {count.toLocaleString()}{one && <span className="access__figure-unit">{REFUSAL.unit(count)}</span>}</UnstyledButton>;
}

/**
 * APIs the server listed behind a count: each opens its page when it has one, with how many requests where that is
 * what was counted. `more` is how many the list leaves out; `unlisted` is how many requests no API could be named for.
 */
export function ApiList({ id, label, rows, more = 0, unlisted = 0 }) {
  return <div className="access-apilist" id={id}>
    <ul className="access__rows access__rows--tally" aria-label={label}>{rows.map(row => <li key={`${row.id ?? ''} ${row.method} ${row.path}`}>
      <span className="access__row-main">{row.id ? <Link className="access__id" to={linkTo({ kind: 'operation', id: row.id })} aria-label={`${row.method} ${row.path}`}>{soft(`${row.method} ${row.path}`)}</Link>
        : <span className="access__id" title={WARN.noPage}>{soft(`${row.method} ${row.path}`)}</span>}</span>
      {row.count != null && <span className="access__row-why"><Figure count={row.count} one={REFUSAL.request} /></span>}
    </li>)}</ul>
    {more > 0 && <p className="access__row-note">{WARN.moreApis(more)}</p>}
    {unlisted > 0 && <p className="access__row-note">{WARN.unlisted(unlisted)}</p>}
  </div>;
}

function RouteResponses({ counts }) {
  const { title, status, meaning, count, unknown, labels } = WARN.responses;
  if (!counts) return <p className="access__job">{unknown}</p>;
  return <table className="access-responses" aria-label={title}>
    <thead><tr><th scope="col">{status}</th><th scope="col">{meaning}</th><th scope="col">{count}</th></tr></thead>
    <tbody>{Object.entries(labels).map(([key, [code, label]]) => <tr key={key}>
      <th scope="row">{code}</th><td>{label}</td><td>{counts[key].toLocaleString()}</td>
    </tr>)}</tbody>
  </table>;
}

export function PeriodNotJudged({ resource, since }) {
  const [open, setOpen] = useState(null);
  // Another period is another list: what was open closes.
  useEffect(() => { setOpen(null); }, [since]);
  const report = resource?.data;
  if (!report) return null;
  if (report.available === false) {
    return <div><h3>{REFUSAL.inPeriod(periodWords(since))}</h3>
      <p className="access__none">{REFUSAL.cannotAskFigures}</p></div>;
  }
  const notJudged = report.notJudged;
  if (!notJudged) return null;
  // With no summary in the period nothing was counted, so there is no figure to show for the rest.
  const judged = notJudged.summaries > 0;
  // The APIs behind a total, where the server lists them; an older server gives the total alone and the sentence stays.
  const listOf = (rows, total) => (judged && total > 0 && Array.isArray(rows) && rows.length ? rows : null);
  const refusedRows = listOf(notJudged.alreadyRefusedRoutes, notJudged.alreadyRefused);
  const failedRows = listOf(notJudged.failedRoutes, notJudged.failed);
  const noOpening = undecidedBy(notJudged.uncheckedRoutes ?? [], 'missed_start');
  const opens = (id, count, label) => <Opens id={id} count={count} label={label} one open={open} onToggle={setOpen} />;
  return <div>
    <h3>{REFUSAL.inPeriodFromLog(periodWords(since))}</h3>
    {judged && (notJudged.unchecked > 0 || refusedRows || failedRows) && <Figures rows={[
      refusedRows && [WARN.alreadyRefused, opens('already-refused', notJudged.alreadyRefused, WARN.alreadyRefused)],
      failedRows && [WARN.failed, opens('warnings-broke', notJudged.failed, WARN.failed)],
      notJudged.unchecked > 0 &&
      [REFUSAL.undecided, notJudged.uncheckedRoutes?.length
        ? <a className="access__figure-link" href="#not-covered-requests"><Figure count={notJudged.unchecked} one={REFUSAL.request} /></a> : <Figure count={notJudged.unchecked} one={REFUSAL.request} />],
      // Part of the figure before it, counted apart so that it can be watched. Some of the station's own senders never open a connection, so it is a plain figure like the others.
      noOpening > 0 && [REFUSAL.noOpening, <a className="access__figure-link" href="#not-covered-requests"><Figure count={noOpening} one={REFUSAL.request} /></a>],
    ].filter(Boolean)} />}
    {open === 'already-refused' && refusedRows && <><p className="access__job">{WARN.alreadyRefusedMeans}</p>
      <RouteResponses counts={notJudged.alreadyRefusedByStatus} />
      <ApiList id="already-refused" label={WARN.alreadyRefused} rows={refusedRows} unlisted={notJudged.alreadyRefusedUnlisted ?? 0} /></>}
    {open === 'warnings-broke' && failedRows && <ApiList id="warnings-broke" label={WARN.failed} rows={failedRows} unlisted={notJudged.failedUnlisted ?? 0} />}
    {/* Totals the log keeps without saying which APIs: each a sentence, so no figure stands with nothing behind it. */}
    <ul className="access-gaps">
      {!judged && <li>{REFUSAL.noSummaryLogged}</li>}
      {judged && !refusedRows && <li>{notJudged.alreadyRefused == null ? WARN.gap.alreadyRefusedUnknown : WARN.gap.alreadyRefused(notJudged.alreadyRefused)}</li>}
      {judged && !failedRows && <li>{notJudged.failed ? WARN.gap.failed(notJudged.failed) : WARN.gap.failedNone}</li>}
      {judged && <li>{WARN.gap.summaries(notJudged.summaries)}{notJudged.gaps?.length > 0 && <> {REFUSAL.stretches} <span className="access__run">{notJudged.gaps.map(gap => <span key={gap.from}>{REFUSAL.span(when(gap.from), when(gap.to))}</span>)}</span></>}</li>}
      {notJudged.listWasFull && <li>{REFUSAL.listFull}</li>}
      {notJudged.complete === false && <li>{REFUSAL.lowRows}</li>}
    </ul>
    {judged && !refusedRows && notJudged.alreadyRefused > 0 && <RouteResponses counts={notJudged.alreadyRefusedByStatus} />}
  </div>;
}

/** Why Warn made no decision of its own. An older log or server gives no reason, and one this page does not know is said as it came. */
const undecidedReason = code => (code == null ? REFUSAL.undecidedUnrecorded : REFUSAL.undecidedWhy[code] ?? capital(words(code)));
const undecidedBy = (rows, code) => rows.filter(row => row.reason === code).reduce((sum, row) => sum + (row.count ?? 0), 0);

/** The requests and messages Warn made no separate decision on in the period, a row for each route and reason, and what warnings never look at. */
export function PeriodRoutes({ resource, since }) {
  const notJudged = resource?.data?.available === false ? null : resource?.data?.notJudged;
  if (!notJudged) return null;
  const routes = notJudged.uncheckedRoutes ?? [];
  return <>
    <div className="access__split">
      {routes.length > 0 && <div id="not-covered-requests">
        <h3>{REFUSAL.undecidedIn(periodWords(since))}<span className="access__count">{routes.length}</span></h3>
        {undecidedBy(routes, 'missed_start') > 0 && <p className="access__decides">{REFUSAL.undecidedWhy.missed_start}: {REFUSAL.noOpeningMeans}</p>}
        <PagedRows rows={routes} label={KIND.operation.many} pageSize={GROUP_PAGE} className="access__rows--tally access__rows--reasons" textOf={row => `${row.route} ${row.operationId ?? ''} ${undecidedReason(row.reason)}`}
          renderRow={row => <li key={[row.route, row.operationId, row.reason].map(String).join(':')}>
            <span className="access__row-main"><Route kind={row} /><span className="access__row-note">{undecidedReason(row.reason)}</span></span>
            {row.count != null && <span className="access__row-why"><Figure count={row.count} one={REFUSAL.request} /></span>}
          </li>} />
      </div>}
      {notJudged.notCovered?.length > 0 && <div>
        <h3>{REFUSAL.neverTitle}</h3>
        <p className="access__decides">{REFUSAL.neverLine(notJudged.notCovered.map(id => NOT_COVERED[id] ?? words(id)).join(', '))}</p>
      </div>}
    </div>
  </>;
}

const SCOPE = REFUSAL.scope;
/** Which of who asked and the API the list around a row has not already said. */
const SHOW = { person: 'route', screen: 'route', service: 'route', operation: 'caller', permission: 'both', role: 'both', group: 'both' };

/**
 * The block on an entity's page. `kind` and `id` name the entity. `published`
 * is the revision an editor on the page just saved: the log is read again
 * while the judge takes up the new policy. `unjudged` marks a route the judge
 * cannot speak for.
 */
export default function RefusalsFor({ kind, id, model, published = null, unjudged = false, quiet = false }) {
  const [since, setSince] = useState('24h');
  const scope = ['operation', 'permission', 'role', 'group'].includes(kind) ? { [kind]: id } : { callerKind: kind, callerId: id };
  const resource = useRefusals({ ...scope, limit: 500 }, since, Boolean(model) && !quiet);
  // The editor forgets its last publish when the next change starts; the note and the re-reads outlive that.
  const [saved, setSaved] = useState(null);
  const timers = useRef([]);
  const reread = useRef(null);
  reread.current = resource.reload;
  useEffect(() => {
    if (published == null) return;
    setSaved({ revision: published, at: new Date().toISOString() });
    reread.current();
    timers.current.forEach(clearTimeout);
    timers.current = REREAD_AFTER_MS.map(delay => setTimeout(() => reread.current(), delay));
  }, [published]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const report = resource.data;
  // The header of the page says how many there are, from this same report, and leads here.
  const tell = useContext(WarningsTold);
  const [total, requests] = report?.available === false ? [0, 0] : [report?.total ?? 0, report?.refusals ?? 0];
  useEffect(() => { tell(total > 0 ? { total, requests } : null); }, [tell, total, requests]);
  useEffect(() => () => tell(null), [tell]);
  // Whose warnings these are. What the log says of itself (`notJudged`) is always the household's: a role's page says so.
  const own = SCOPE[kind];
  const said = own.withScreens && report?.callers?.some(row => row.callerKind === 'screen') ? { ...own, ...own.withScreens } : own;
  const blocked = standing({ resource, mode: model?.mode, missing: said.missing });
  const notJudged = report?.notJudged;
  const nothingJudged = notJudged && (!notJudged.summaries || !notJudged.checked);
  const uncheckedLine = !nothingJudged ? null : !said.unchecked ? judgedLine(notJudged, since, report.total) : report.total > 0 ? null : said.unchecked(periodWords(since));
  const classes = classesOf(report);
  // Only one class is what Enforce would really refuse: with any other in the count, what is counted is what was logged.
  const mixed = Boolean(classes?.some(row => row.count > 0 && row.classification !== 'real_refusal'));
  // A page that warnings never look at says so in one line and asks the log nothing more of the reader.
  // Where no permission is asked for there is nothing for Enforce to refuse, and no part to say so.
  if (quiet) return null;
  return <Section title={HEADING.warnings} id="warnings" tail={said.from} count={report?.total || null}
    aside={<PeriodSwitch since={since} onSince={setSince} loading={resource.loading && Boolean(report)} />}>
    {saved && <p className="access__refusals-after">{REFUSAL.published(saved.revision, when(saved.at))}</p>}
    {blocked ?? <>
      {model?.mode === 'off' && OFF_NOTE}
      {report.total > 0 ? <>
        <p className="access__refusals-total"><b>{REFUSAL.requests(report.refusals)}</b> {said.what} {mixed ? REFUSAL.raised : REFUSAL.wouldRefuse} {REFUSAL.inPeriodIn(periodWords(since))} <b>{REFUSAL.warnings(report.total)}</b>
          {/* The split is said only when there is one: all of one class is what the sentence already says. */}
          {classes && classes.filter(row => row.count > 0).length > 1 ? <>: {classes.filter(row => row.count > 0).map(row => `${row.count.toLocaleString()} ${classWord(row.classification).toLowerCase()}`).join(', ')}</> : null}.
          {said.note && <> <span className="access__refusals-note">{said.note}</span></>}</p>
        <KindRows kinds={report.kinds} show={SHOW[kind]} until={report.until} revision={model?.policyRevision} />
        {report.total > report.kinds.length && <p className="access__row-note">{REFUSAL.notListed(report.total - report.kinds.length)}</p>}
      </> : !nothingJudged && !unjudged && <p className="access__none">{REFUSAL.noWarnings(periodWords(since))}</p>}
      {(uncheckedLine || unjudged) && <p className="access__none">{uncheckedLine}
        {unjudged && <> {REFUSAL.ownProof}</>}</p>}
      {/* With no warnings, only what could have hidden one is said. */}
      {!nothingJudged && notesOf(report, said).map(line => <p key={line} className="access__row-note">{line}</p>)}
    </>}
  </Section>;

}
