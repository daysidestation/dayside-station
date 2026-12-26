import React, { useEffect, useRef, useState } from 'react';
import { Button, SegmentedControl } from '@mantine/core';
import { EntityLink, Facts, Figure, Figures, PagedRows, Pager, Section, soft } from './EntityPage.jsx';
import { Link } from 'react-router-dom';
import { ACCESS_API, MODE_PATH } from './accessLinks.js';
import { HEADING, KIND, WARN, WARNING_CLASS, WARNING_CLASS_ORDER } from './words.js';
import { useAccessRead } from './useAccessModel.js';

// What Enforce would refuse, read back from the warning log: on the Overview
// for the whole house, and on a caller's, an operation's or a permission's page
// for that one thing. __docs/reference/iam/access-model.md

export const PERIODS = [
  { value: '24h', label: '24 hours', words: 'the last 24 hours' },
  { value: '3d', label: '3 days', words: 'the last 3 days' },
  { value: '7d', label: '7 days', words: 'the last 7 days' },
];
const periodWords = since => PERIODS.find(period => period.value === since)?.words ?? 'the period';
const GROUP_PAGE = 10;
/** The server keeps one answer for thirty seconds; a published change shows in the log after that. */
export const REREAD_AFTER_MS = [35_000, 70_000];

const plural = (count, one, many = one + 's') => `${Number(count).toLocaleString()} ${count === 1 ? one : many}`;

/** The route that answers for a scope: `{ callerKind, callerId }`, `{ operation }`, `{ permission }` or the whole house. */
export function refusalsPath(scope = {}, since = '24h') {
  const query = new URLSearchParams({ since });
  for (const key of ['callerKind', 'callerId', 'operation', 'permission']) if (scope[key]) query.set(key, scope[key]);
  if (scope.limit) query.set('limit', String(scope.limit));
  return `${ACCESS_API}/refusals?${query}`;
}
export function useRefusals(scope, since, enabled = true) {
  return useAccessRead(enabled ? refusalsPath(scope, since) : null, 'access refusals');
}

const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** A moment as the page shows it, or "?" when the log gave none. */
export function when(iso) {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? DAY.format(at) : '?';
}
/** How long before the report was read. */
export function ago(iso, until) {
  const minutes = Math.round((Date.parse(until) - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  if (minutes < 48 * 60) return 'a day ago';
  return `${Math.round(minutes / 1440)} days ago`;
}

const UNAVAILABLE = {
  log_store_not_configured: 'this station has no log store set up',
  log_store_unreachable: 'the log store did not answer',
  report_failed: 'the report could not be built from what the log store returned',
};

/** A reason in a few words, for a line that sums up several. */
const SHORT = {
  ...WARN.reasons,
  sign_in_required: 'not signed in',
  sign_in_or_enrolled_device_required: 'not signed in, and the screen is not paired',
  needs_enrolled_device_or_service: 'no credential of its own',
  not_on_the_service_list: 'not on its call list',
  not_open_to_this_screen: 'outside its areas',
  not_permitted: 'without the permission',
  no_rule_for_route: 'the API has no reviewed rule',
  no_permission_for_topic: 'the live topic has no permission',
  rules_unavailable: 'the rules could not decide',
};
const words = code => String(code ?? 'reason not recorded').replaceAll('_', ' ');
export const shortReason = code => SHORT[code] ?? words(code);

/** Why Enforce would refuse it, and what would change that. */
export function refusalReason(kind) {
  const area = kind.screenArea;
  switch (kind.reason) {
    case 'sign_in_required': return 'Nobody was signed in, and only a signed-in person may use this.';
    case 'sign_in_or_enrolled_device_required':
      return area ? <>Nobody was signed in and the screen is not paired. Signing in opens it, or pairing the screen with {area === 'any' ? 'any area' : <>the area <span className="access__id">{area}</span></>}.</>
        : 'Nobody was signed in and the screen is not paired. Signing in opens it; pairing the screen does not.';
    case 'needs_enrolled_device_or_service': return 'It came with no credential of its own. Pair the screen, or issue the service its key.';
    case 'not_on_the_service_list': return 'The service’s call list does not have this call. The list is in code: add the call there, or stop the service making it.';
    case 'not_open_to_this_screen':
      return area === 'any' ? 'Every paired screen may do this, and this one asked without its pairing.'
        : area ? <>Outside the screen’s areas. Pairing it again with the area <span className="access__id">{area}</span> opens it.</>
          : 'Outside the screen’s areas, and no area opens it.';
    case 'not_permitted': return 'Signed in, without the permission. A role or a personal setting that gives it stops the warning.';
    case 'no_rule_for_route': return 'The API has no reviewed permission, so Enforce refuses it for everyone. It needs a rule in its contract.';
    case 'no_permission_for_topic': return 'The live topic has no permission in code. Roles and pairing cannot change that.';
    case 'rules_unavailable': return 'The rules could not decide. Enforce would answer that it is unavailable.';
    default: return `${words(kind.reason).replace(/^./, letter => letter.toUpperCase())}.`;
  }
}

const KIND_OF_CALLER = { person: KIND.person.one, screen: KIND.screen.one, service: KIND.service.one };
const UNRECORDED = { person: 'A person', screen: 'A screen', service: 'A service' };
const sameCaller = (a, b) => a.callerKind === b.callerKind && (a.callerId ?? null) === (b.callerId ?? null);

/** Who asked. A caller the log does not name is said to be unnamed, and is never guessed. */
export function Caller({ row }) {
  const { callerKind, callerId } = row;
  if (callerId && KIND_OF_CALLER[callerKind]) {
    return <><EntityLink kind={callerKind} id={callerId} /><span className="access__row-note">{KIND_OF_CALLER[callerKind]}</span></>;
  }
  if (callerKind === 'anonymous') return <><span className="access__refusals-who">Nobody signed in</span><span className="access__row-note">no person, screen or service</span></>;
  if (callerKind === 'program') return <><span className="access__refusals-who">Something outside the house’s pages</span><span className="access__row-note">not signed in, and no page behind it</span></>;
  return <><span className="access__refusals-who">{UNRECORDED[callerKind] ?? 'Somebody'}</span>
    <span className="access__row-note">not recorded which</span></>;
}

function Route({ kind }) {
  if (kind.operationId) return <EntityLink kind="operation" id={kind.operationId}>{soft(kind.route ?? kind.operationId)}</EntityLink>;
  // The log names no route for live connections and messages it could not place.
  if (!kind.route) return <span className="access__refusals-who">Live connections and messages, not named</span>;
  return <><span className="access__id">{soft(kind.route)}</span><span className="access__row-note">no contract names it</span></>;
}

/** One kind of would-be refusal. `show` says which of caller and route the list around it has not already said. */
export function KindRow({ kind, show = 'both', until, revision = null, step = true }) {
  const stale = kind.policyRevision != null && revision != null && kind.policyRevision < revision;
  return <li>
    <span className="access__row-main">
      {show !== 'route' && <Caller row={kind} />}
      {show !== 'caller' && <span className={`access__refusals-route${show === 'both' ? ' access__refusals-route--own-line' : ''}`}><Route kind={kind} /></span>}
      {show !== 'route' && kind.roles && <span className="access__row-note">roles {kind.roles.split(',').join(', ')}</span>}
      {show !== 'route' && kind.claimedDevices?.length > 0 && <span className="access__row-note">claimed the name {kind.claimedDevices.join(', ')}</span>}
    </span>
    <span className="access__row-why">{refusalReason(kind)}
      {step && kind.nextStep && <span className="access__refusals-next">Next: {kind.nextStep}</span>}
      {kind.permission && <span className="access__refusals-needs">needs <EntityLink kind="permission" id={kind.permission} /></span>}
      {stale && <span className="access__refusals-stale">Last checked against revision {kind.policyRevision}. The policy is now revision {revision}.</span>}
    </span>
    <span className="access__seen">
      <span><Figure count={kind.count} one="request" /></span>
      <span>first {when(kind.firstSeen)}</span>
      <span>last {when(kind.lastSeen)}{ago(kind.lastSeen, until) && <> ({ago(kind.lastSeen, until)})</>}</span>
    </span>
  </li>;
}

const textOfKind = kind => `${kind.callerId ?? kind.callerKind} ${kind.route ?? ''} ${kind.operationId ?? ''} ${kind.permission ?? ''} ${shortReason(kind.reason)} ${kind.nextStep ?? ''}`;
function KindRows({ kinds, show, until, revision, step = true }) {
  return <PagedRows rows={kinds} label="warnings" className="access__rows--refusals" textOf={textOfKind}
    renderRow={kind => <KindRow key={`${kind.callerKind}:${kind.callerId}:${kind.roles}:${kind.operation}:${kind.method}:${kind.route}:${kind.permission}:${kind.reason}`}
      kind={kind} show={show} until={until} revision={revision} step={step} />} />;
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
          <span className="access__group-reasons">{reasons.slice(0, 2).join('; ')}{reasons.length > 2 && `; ${reasons.length - 2} more`}</span>
          <span className="access__group-count"><span><Figure count={group.count} one="request" /></span><span className="access__sep">, </span><span>{plural(group.kinds, 'warning')}{last && <>, last {ago(last, until)}</>}</span></span>
        </summary>
        <KindRows kinds={listed} show={show} until={until} revision={revision} />
        {listed.length < group.kinds && <p className="access__row-note access__group-rest">{plural(group.kinds - listed.length, 'more warning')} of this are not listed: the report holds the 500 most frequent.</p>}
      </details>;
    })}
    <Pager page={current} pages={pages} total={groups.length} pageSize={GROUP_PAGE} onPage={setPage} label={label} />
  </div>;
}

const classWord = id => WARNING_CLASS[id]?.word ?? words(id).replace(/^./, letter => letter.toUpperCase());
/** The report's classes in reading order, each with its listed kinds. Null when the server does not class warnings. */
export function classesOf(report) {
  if (!Array.isArray(report?.classTotals) || !report.classTotals.length) return null;
  const order = id => (WARNING_CLASS_ORDER.indexOf(id) + 1) || 99;
  return [...report.classTotals].sort((a, b) => order(a.classification) - order(b.classification))
    .map(row => ({ ...row, listed: (report.kinds ?? []).filter(kind => kind.classification === row.classification) }));
}

/**
 * The Warnings page itself: the four classes, each with how much of the period
 * it is and what would stop it. The totals are the page, so every class starts
 * closed; one opens to its warnings, the most frequent first, with the next
 * step said once above them when they all share it and on each row when not.
 */
export function WarningClasses({ report, revision }) {
  const classes = classesOf(report);
  const total = Math.max(1, classes.reduce((sum, row) => sum + row.count, 0));
  return <div className="access-classes" role="group" aria-label="Warnings by what would stop them">
    {classes.map(row => {
      const share = row.count / total;
      const percent = !row.count ? null : share < 0.01 ? 'under 1%' : `${Math.round(100 * share)}%`;
      const steps = [...new Set(row.listed.map(kind => kind.nextStep).filter(Boolean))];
      return <details key={row.classification} className="access-classes__class"
        style={{ '--share': `${row.count ? Math.max(1, Math.round(100 * share)) : 0}%` }}>
        <summary>
          <span className="access-classes__name">{classWord(row.classification)}</span>
          <span className="access-classes__means">{WARNING_CLASS[row.classification]?.means}</span>
          <span className="access-classes__count"><b className="access__figure">{row.count.toLocaleString()}</b> {row.count === 1 ? 'request' : 'requests'}{percent && <>, {percent}</>}</span>
          <span className="access-classes__kinds">{plural(row.kinds, 'warning')}</span>
        </summary>
        {steps.length === 1 && <p className="access-classes__next">Next: {steps[0]}</p>}
        {row.listed.length > 0 ? <KindRows kinds={row.listed} show="both" until={report.until} revision={revision} step={steps.length > 1} />
          : <p className="access__none">{row.kinds ? 'None of these is among the 500 most frequent warnings, which is what the report lists.' : 'None in this period.'}</p>}
        {row.listed.length > 0 && row.listed.length < row.kinds && <p className="access__row-note access__group-rest">{plural(row.kinds - row.listed.length, 'more warning')} of this class are not listed: the report holds the 500 most frequent.</p>}
      </details>;
    })}
  </div>;
}

/** What makes the figures of a period lower than the truth. */
export function cautions(notJudged) {
  if (!notJudged) return [];
  return [
    notJudged.complete === false && 'The log store returned fewer rows than it holds, so these counts are low.',
    notJudged.listWasFull && 'The list of warnings filled up in this period, so later ones were not recorded.',
    notJudged.gaps?.length > 0 && `${plural(notJudged.gaps.length, 'stretch', 'stretches')} of the period had no summary: warnings were not running then.`,
    notJudged.failed > 0 && `Warnings broke on ${plural(notJudged.failed, 'request')}, which were not checked.`,
  ].filter(Boolean);
}

function PeriodSwitch({ since, onSince, loading }) {
  return <span className="access__period">
    {loading && <span className="access__row-note" role="status">Reading the warning log…</span>}
    <SegmentedControl size="xs" aria-label="Period" value={since} onChange={onSince} data={PERIODS.map(({ value, label }) => ({ value, label }))} />
  </span>;
}

/** The states every refusals block shares before it has rows to show: null when the report can be shown, false when there is nothing to say yet. */
function standing({ resource, mode }) {
  const { data, loading, error, reload } = resource;
  if (error && !data) {
    return <p className="access__lock" role="alert">What Enforce would refuse could not be read just now. The rest of this page does not depend on it.{' '}
      <Button size="compact-xs" variant="default" onClick={reload}>Retry</Button></p>;
  }
  if (!data) return loading ? <p className="access__none" role="status">Reading the warning log…</p> : false;
  if (data.available === false) {
    return <p className="access__lock" role="status">The warning log cannot be asked: {UNAVAILABLE[data.reason] ?? words(data.reason)}.
      {' '}So this page cannot say what Enforce would refuse. Everything else here is read from the access model and does not depend on the log.{' '}
      {data.reason !== 'log_store_not_configured' && <Button size="compact-xs" variant="default" onClick={reload}>Ask again</Button>}</p>;
  }
  if (mode === 'off' && !data.total) {
    return <p className="access__lock" role="status">The station is in Off, so warnings are not being produced and nothing is checked.{' '}
      <Link to={MODE_PATH}>Switch to Warn on the Overview</Link> to see what Enforce would refuse.</p>;
  }
  return null;
}

const OFF_NOTE = <p className="access__lock" role="status">The station is in Off, so warnings are not being produced now.
  What follows was logged earlier in this period, while warnings were on.</p>;

/** What was judged, so that an empty list is not read as "covered". */
function judgedLine(notJudged, since, total = 0) {
  if (!notJudged) return null;
  if (!notJudged.summaries || !notJudged.checked) {
    if (total > 0) return 'No summary has been logged in this period yet, so how many requests were checked is not known.';
    return `No request was checked in ${periodWords(since)}, so this says nothing about what Enforce would refuse.`;
  }
  return `${plural(notJudged.checked, 'request')} and live messages were checked across the house, between ${when(notJudged.firstSummary)} and ${when(notJudged.lastSummary)}.`;
}

function Frame({ job, since, onSince, loading, children }) {
  return <section className="access__section access__refusals" aria-label="What Enforce would refuse">
    <div className="access__section-head"><h2>What Enforce would refuse</h2><PeriodSwitch since={since} onSince={onSince} loading={loading} /></div>
    <p className="access__job">{job}</p>
    {children}
  </section>;
}

/**
 * The Overview's block: totals for the period, then the callers and the routes,
 * each opening to its kinds. What was not judged is in "Not checked" below it.
 */
export function RefusalsOverview({ model, resource, since, onSince }) {
  const report = resource.data;
  const blocked = standing({ resource, mode: model?.mode });
  const notJudged = report?.notJudged;
  const nothingJudged = notJudged && (!notJudged.summaries || !notJudged.checked);
  const low = cautions(notJudged);
  return <Frame since={since} onSince={onSince} loading={resource.loading && Boolean(report)}
    job="Requests that worked, and that Enforce would refuse under the saved policy. Read from the warning log; nothing was refused.">
    {blocked ?? <>
      {model?.mode === 'off' && OFF_NOTE}
      {report.total > 0 ? <p className="access__refusals-total">
        {/* With the server's classes only one of them is what Enforce would really refuse: the total is what was logged. */}
        <b>{plural(report.refusals, 'request')}</b> {classesOf(report) ? 'raised a warning' : 'would have been refused'} in {periodWords(since)}, in <b>{plural(report.total, 'warning')}</b>,
        from <b>{report.callers.length.toLocaleString()}</b> who asked, on <b>{plural(report.routes.length, 'API')}</b>.
      </p> : !nothingJudged && <p className="access__refusals-total">Nothing would have been refused in {periodWords(since)}.</p>}
      <p className={nothingJudged && !report.total ? 'access__refusals-total' : 'access__refusals-judged'}>{judgedLine(notJudged, since, report.total)}
        {/* How many is said once, under Not covered, with the list of them. */}
        {!nothingJudged && notJudged?.unchecked > 0 && <> {WARN.someNotCovered}</>}
        {!nothingJudged && low.length > 0 && <> These figures are low. <a href="#not-covered">Not covered</a> says why.</>}
      </p>
      {report.total > 0 && classesOf(report) && <WarningClasses report={report} revision={model?.policyRevision} />}
      {report.total > 0 && !classesOf(report) && <div className="access__split access__refusals-lists">
        <div>
          <h3>By who<span className="access__count">{report.callers.length}</span></h3>
          <Groups groups={report.callers} label="who asked" until={report.until} revision={model?.policyRevision} show="route"
            keyOf={group => `${group.callerKind}:${group.callerId}`} head={group => <Caller row={group} />}
            kindsOf={group => report.kinds.filter(kind => sameCaller(kind, group))} />
        </div>
        <div>
          <h3>By API<span className="access__count">{report.routes.length}</span></h3>
          <Groups groups={report.routes} label="APIs" until={report.until} revision={model?.policyRevision} show="caller"
            keyOf={group => String(group.route)} head={group => <Route kind={group} />}
            kindsOf={group => report.kinds.filter(kind => kind.route === group.route)} />
        </div>
      </div>}
    </>}
  </Frame>;
}

const NOT_COVERED = {
  scheduled_jobs: 'scheduled jobs', command_line_tools: 'command-line tools', mqtt_inputs: 'MQTT inputs',
  checks_inside_handlers: 'checks a handler makes for itself', content_limits: 'roles that limit photos and films',
  playback_rules: 'playback rules', secure_connection_and_recent_sign_in: 'whether the connection is secure and the sign-in recent',
};
const unknown = reason => <><span className="access__unknown-figure">?</span> <span className="access__row-extra">{reason}</span></>;

/** The period's own figures for what was not judged, inside the Overview's "Not checked". */
export function PeriodNotJudged({ resource, since }) {
  const report = resource?.data;
  if (!report) return null;
  if (report.available === false) {
    return <div><h3>In {periodWords(since)}</h3>
      <p className="access__none">The warning log cannot be asked, so there are no figures for the period.</p></div>;
  }
  const notJudged = report.notJudged;
  if (!notJudged) return null;
  // With no summary in the period nothing was counted, so there is no figure to show for the rest.
  const judged = notJudged.summaries > 0;
  return <div>
    <h3>In {periodWords(since)}, from the warning log</h3>
    <Figures rows={[
      // How many were checked is said once, above, where it is what the warnings are a part of.
      notJudged.summaries ? [WARN.summariesRead, <b className="access__figure">{notJudged.summaries.toLocaleString()}</b>] : ['Checked', 'None. No summary was logged in this period.'],
      judged && ['On APIs that are not covered', notJudged.uncheckedRoutes?.length
        ? <a className="access__figure-link" href="#not-covered-requests"><Figure count={notJudged.unchecked} one="request" /></a> : <Figure count={notJudged.unchecked} one="request" />],
      judged && ['Already refused by a route today', notJudged.alreadyRefused == null ? unknown('not counted in this period') : <><Figure count={notJudged.alreadyRefused} one="request" />
        <span className="access__row-extra">answered 400 or above, so not checked</span></>],
      judged && ['Warnings broke on', notJudged.failed ? <Figure count={notJudged.failed} one="request" /> : <b className="access__figure">None</b>],
    ]} />
    <Facts rows={[
      judged && ['Stretches with no summary', notJudged.gaps?.length ? <span className="access__run">{notJudged.gaps.map(gap => <span key={gap.from}>{when(gap.from)} to {when(gap.to)}</span>)}</span> : 'None'],
      notJudged.listWasFull && ['List of warnings', 'It filled up in this period. Later ones were not recorded.'],
      notJudged.complete === false && ['Log store', 'It returned fewer rows than it holds, so the counts for the period are low.'],
    ]} />
  </div>;
}

/** The routes the judge could not speak for in the period, and what warnings never look at. */
export function PeriodRoutes({ resource, since }) {
  const notJudged = resource?.data?.available === false ? null : resource?.data?.notJudged;
  if (!notJudged) return null;
  const routes = notJudged.uncheckedRoutes ?? [];
  return <>
    <div className="access__split">
      {routes.length > 0 && <div id="not-covered-requests">
        <h3>Requests to APIs that are not covered, in {periodWords(since)}<span className="access__count">{routes.length}</span></h3>
        <PagedRows rows={routes} label="APIs" pageSize={GROUP_PAGE} className="access__rows--tally" textOf={row => `${row.route} ${row.operationId ?? ''}`}
          renderRow={row => <li key={`${row.route ?? 'unnamed'}:${row.operationId ?? ''}`}>
            <span className="access__row-main"><Route kind={row} /></span>
            <span className="access__row-why"><Figure count={row.count} one="request" /></span>
          </li>} />
      </div>}
      {notJudged.notCovered?.length > 0 && <div>
        <h3>Never looked at</h3>
        <p className="access__decides">Warnings never look at: {notJudged.notCovered.map(id => NOT_COVERED[id] ?? words(id)).join(', ')}.</p>
      </div>}
    </div>
  </>;
}

const SCOPE = {
  person: { job: 'What this person asked for that worked, and that Enforce would refuse under the saved policy.', what: 'this person asked for', show: 'route' },
  screen: { job: 'What this screen asked for that worked, and that Enforce would refuse.', what: 'this screen asked for', show: 'route' },
  service: { job: 'What this service asked for that worked, and that Enforce would refuse.', what: 'this service asked for', show: 'route' },
  operation: { job: 'Who asked for this, got it, and would be refused by Enforce.', what: 'asked of this', show: 'caller' },
  permission: { job: 'Requests that need this permission, worked, and would be refused by Enforce; and for whom.', what: 'that needs this permission', show: 'both' },
};

/**
 * The block on an entity's page. `kind` and `id` name the entity. `published`
 * is the revision an editor on the page just saved: the log is read again
 * while the judge takes up the new policy. `unjudged` marks a route the judge
 * cannot speak for.
 */
export default function RefusalsFor({ kind, id, model, published = null, unjudged = false, quiet = false }) {
  const [since, setSince] = useState('24h');
  const scope = kind === 'operation' ? { operation: id } : kind === 'permission' ? { permission: id } : { callerKind: kind, callerId: id };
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
  const said = SCOPE[kind];
  const blocked = standing({ resource, mode: model?.mode });
  const notJudged = report?.notJudged;
  const nothingJudged = notJudged && (!notJudged.summaries || !notJudged.checked);
  const classes = classesOf(report);
  // A page that warnings never look at says so in one line and asks the log nothing more of the reader.
  // Where no permission is asked for there is nothing for Enforce to refuse, and no part to say so.
  if (quiet) return null;
  return <Section title={HEADING.warnings} count={report?.total || null}
    aside={<PeriodSwitch since={since} onSince={setSince} loading={resource.loading && Boolean(report)} />}>
    {saved && <p className="access__refusals-after">Revision {saved.revision} was published at {when(saved.at)}. Warnings logged before then stay listed until they leave the period.
      One that has stopped keeps a last seen time before then. This list is read again twice in the next 70 seconds.</p>}
    {blocked ?? <>
      {model?.mode === 'off' && OFF_NOTE}
      {report.total > 0 ? <>
        <p className="access__refusals-total"><b>{plural(report.refusals, 'request')}</b> {said.what} would have been refused in {periodWords(since)}, in <b>{plural(report.total, 'warning')}</b>
          {/* The split is said only when there is one: all of one class is what the sentence already says. */}
          {classes && classes.filter(row => row.count > 0).length > 1 ? <>: {classes.filter(row => row.count > 0).map(row => `${row.count.toLocaleString()} ${classWord(row.classification).toLowerCase()}`).join(', ')}</> : null}.</p>
        <KindRows kinds={report.kinds} show={said.show} until={report.until} revision={model?.policyRevision} />
        {report.total > report.kinds.length && <p className="access__row-note">{plural(report.total - report.kinds.length, 'more warning')} are not listed: the report holds the 500 most frequent.</p>}
      </> : !nothingJudged && !unjudged && <p className="access__none">No warnings in {periodWords(since)}.</p>}
      {(nothingJudged || unjudged) && <p className="access__none">{nothingJudged ? judgedLine(notJudged, since, report.total) : null}
        {unjudged && <> Warnings do not cover this API: its handler checks its own proof. Nothing is ever listed for it, whatever Enforce would do.</>}</p>}
      {!nothingJudged && report.total > 0 && cautions(notJudged).map(line => <p key={line} className="access__row-note">{line}</p>)}
    </>}
  </Section>;

}
