import { API_LIST_LIMIT, SUMMARY_DETAIL_LIMIT, callerOf, httpApi, uncheckedHttpRoute, uncheckedReason } from './AccessWarnings.mjs';

/**
 * What enforcement would refuse, and what nobody judged, from the warning
 * events of a period. Pure: the events are handed in, as the log store keeps
 * them. The command line and Admin read the same report.
 * __docs/reference/iam/warning-mode.md
 */
const minute = 60_000;
const units = { m: minute, h: 60 * minute, d: 24 * 60 * minute };
export const LONGEST_PERIOD_MS = 7 * units.d;

/** What warning mode never looks at, however long it runs. */
export const NOT_COVERED = Object.freeze([
  'scheduled_jobs', 'command_line_tools', 'mqtt_inputs', 'checks_inside_handlers', 'content_limits', 'playback_rules',
  'secure_connection_and_recent_sign_in',
]);

/** `90m`, `24h`, `3d`: a period in milliseconds, or null when it is not one or is longer than the log is kept. */
export function periodMs(text) {
  const found = /^([1-9]\d{0,3})([mhd])$/.exec(typeof text === 'string' ? text.trim() : '');
  if (!found) return null;
  const length = Number(found[1]) * units[found[2]];
  return length <= LONGEST_PERIOD_MS ? length : null;
}

const text = value => (typeof value === 'string' && value !== '' ? value : null);
const number = value => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : 0);
const iso = at => (Number.isFinite(at) ? new Date(at).toISOString() : null);
const byCount = (a, b) => b.count - a.count || String(a.route ?? a.callerId ?? '').localeCompare(String(b.route ?? b.callerId ?? ''));
const KEPT = 10;
const keep = (list, value) => { if (value !== null && !list.includes(value) && list.length < KEPT) list.push(value); };

/** Summaries arrive every ten minutes. A longer silence means nobody was looking. */
const GAP_MS = 25 * minute;

const classifications = ['identity_missing', 'wrong_declaration', 'real_refusal', 'noise'];

// Explain a recorded decision without making a new one. Do not infer identity
// from the app, device name or user agent that the caller supplied.
function triage({ reason, route, permission, operationId, callerKind, screenArea }) {
  const review = nextStep => ({ classification: 'real_refusal', nextStep });
  const missing = nextStep => ({ classification: 'identity_missing', nextStep });
  const declaration = nextStep => ({ classification: 'wrong_declaration', nextStep });
  if (reason === 'device_review_pending') return declaration('Check the enrolled phones and complete the NFC contract review.');
  if (reason === 'no_rule_for_route') return declaration('Check whether the rule is active before declaring a new one in the API contract.');
  if (reason === 'no_permission_for_topic') return declaration('Check the topic name and its entry in the live topic table.');
  if (reason === 'rules_unavailable') return review('Check why the access rules were unavailable before changing any permissions.');
  if (reason === 'assignment_role_unavailable') return review('Check the requested role and whether any of its permissions are assignable on the installed routes.');
  if (reason === 'host_required') return review('The person has gaming.write. Check whether a game host should start this session or the person should play alone without seats.');
  if (reason === 'meeting_device_grant_required') return review('Review the meeting grant for this person and the exact destination device.');

  // Older events remain in the log after a fix. Match only the specific
  // declaration or false positive, so a new refusal still gets reviewed.
  if (operationId === 'device.deviceId.keeps.post' && permission === 'device.write'
    && reason === 'sign_in_or_enrolled_device_required') {
    return declaration('Verify the server uses device.inbox.write for phone reports, then check the phone credential.');
  }
  if (route === 'GET /build.txt' && !permission && callerKind === 'screen' && reason === 'not_open_to_this_screen') {
    return { classification: 'noise', nextStep: 'Public build metadata was checked as a screen request. Check for repeats after the server update.' };
  }
  if (route === 'WS subscribe *') return review('Ask for the exact topics the client uses instead of all live updates.');
  if (callerKind === 'anonymous' || callerKind === 'program') {
    if (reason === 'needs_enrolled_device_or_service') return missing('Check which device or service should send its enrolled credential.');
    if (reason === 'sign_in_required' || reason === 'sign_in_or_enrolled_device_required') {
      if (route?.startsWith('WS ')) return missing('Confirm who asked, then reconnect after sign-in or device enrollment.');
      if (reason === 'sign_in_required') return missing('Check whether a person should sign in here or the client should stop making this request.');
      return missing('Confirm who asked, then check the sign-in session or enrolled device credential.');
    }
  }
  if (reason === 'not_on_the_service_list') return review('Compare this request with the service’s intended calls. Stop unexpected requests.');
  if (reason === 'not_open_to_this_screen') return review(screenArea
    ? 'Review the screen’s assigned areas and whether it needs this request.'
    : 'Check whether this request belongs on a shared screen or needs a signed-in person.');
  return review('Review who asked and what they requested. Leave the refusal in place if it is intended.');
}

const responseCodes = [
  ['http401', 'alreadyRefused401', 'HTTP 401'],
  ['http403', 'alreadyRefused403', 'HTTP 403'],
  ['http409', 'alreadyRefused409', 'HTTP 409 (conflict)'],
  ['other4xx', 'alreadyRefusedOther4xx', 'Other 4xx'],
  ['http5xx', 'alreadyRefused5xx', 'HTTP 5xx'],
];

function responseCount(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// These summaries cover the whole server. Every window must account for its
// own replies before the counts can describe the period.
function responseBreakdown(summaries) {
  if (!summaries.length) return null;
  const counts = { http401: 0, http403: 0, http409: 0, other4xx: 0, http5xx: 0 };
  let total = 0;
  for (const summary of summaries) {
    let replies = 0;
    for (const [key, field] of responseCodes) {
      const count = responseCount(summary[field]);
      if (count === null) return null;
      replies += count;
      counts[key] += count;
    }
    if (replies !== responseCount(summary.alreadyRefused)) return null;
    total += replies;
    if (!Number.isSafeInteger(total)) return null;
  }
  return counts;
}

// Older summaries, live failures and overflow contribute to the total even
// when no API can be named. Reject detail that exceeds its own summary.
function apiBreakdown(summaries, field, total) {
  const counts = new Map();
  for (const summary of summaries) {
    const raw = summary[field + 'Routes'];
    if (typeof raw !== 'string' || raw.length > SUMMARY_DETAIL_LIMIT) continue;
    let rows;
    try { rows = JSON.parse(raw); } catch { continue; }
    if (!Array.isArray(rows) || rows.length > API_LIST_LIMIT) continue;
    const valid = [];
    let named = 0;
    for (const row of rows) {
      if (!Number.isSafeInteger(row?.count) || row.count < 1 || typeof row.method !== 'string' || typeof row.path !== 'string') continue;
      const api = httpApi(row.method + ' ' + row.path, row.id);
      if (!api || api.method !== row.method || api.path !== row.path) continue;
      named += row.count;
      valid.push({ ...api, count: row.count });
    }
    if (named > number(summary[field])) continue;
    for (const row of valid) {
      const key = JSON.stringify([row.id, row.method, row.path]);
      const known = counts.get(key);
      if (known) known.count += row.count;
      else counts.set(key, row);
    }
  }
  const listed = [...counts.values()].sort((a, b) => b.count - a.count || a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
    .slice(0, API_LIST_LIMIT);
  const unlisted = total === null ? null : total - listed.reduce((sum, row) => sum + row.count, 0);
  return { [field + 'Routes']: listed, [field + 'Unlisted']: unlisted };
}

function kindOf(row, operationIdOf) {
  const route = text(row.route);
  // Events from before warnings said for whom carry the older caller label only.
  const who = text(row.callerKind) ? { callerKind: row.callerKind, callerId: text(row.callerId) } : callerOf({ caller: row.caller, device: row.device, app: row.app });
  return {
    ...who, roles: text(row.roles), route, operationId: text(row.operationId) ?? operationIdOf(route) ?? null,
    permission: text(row.permission), reason: text(row.reason),
  };
}

/**
 * `rows` are `would_refuse` and `repeated` events, `summaries` the `summary`
 * events, `unchecked` the `unchecked` events; each with `at` in milliseconds.
 * `filter` intersects the selected callers with one caller, operation or permission.
 */
export function buildReport({ rows = [], summaries = [], unchecked = [], truncated = false, operationIdOf = () => null, filter = {}, limit = null }) {
  const kinds = new Map();
  for (const row of rows) {
    const kind = kindOf(row, operationIdOf);
    if (filter.matchesCaller && !filter.matchesCaller(kind.callerKind, kind.callerId)) continue;
    if (filter.callerKind && kind.callerKind !== filter.callerKind) continue;
    if (filter.callerId && kind.callerId !== filter.callerId) continue;
    if (filter.operationId && kind.operationId !== filter.operationId) continue;
    if (filter.permission && kind.permission !== filter.permission) continue;
    const key = JSON.stringify([kind.callerKind, kind.callerId, kind.roles, kind.route, kind.permission, kind.reason]);
    let entry = kinds.get(key);
    if (!entry) {
      entry = { count: 0, ...kind, screenArea: null, needs: null, apps: [], claimedDevices: [], policyRevision: null, first: row.at, last: row.at };
      kinds.set(key, entry);
    }
    // The first of a kind counts one, and each `repeated` row counts what came since the last.
    entry.count += Math.max(1, number(row.count));
    entry.first = Math.min(entry.first, row.at);
    if (row.at >= entry.last) {
      entry.last = row.at;
      entry.screenArea = text(row.screenArea) ?? entry.screenArea;
      entry.needs = text(row.needs) ?? entry.needs;
      if (row.policyRevision !== undefined && row.policyRevision !== null && row.policyRevision !== '') entry.policyRevision = number(row.policyRevision);
    }
    keep(entry.apps, text(row.app));
    // A name the request only claimed. It says which device to enroll and is no id.
    if (entry.callerId === null) keep(entry.claimedDevices, text(row.device));
  }
  const listed = [...kinds.values()].map(({ first, last, ...kind }) =>
    ({ ...kind, ...triage(kind), firstSeen: iso(first), lastSeen: iso(last) })).sort(byCount);

  const group = (key, start) => {
    const groups = new Map();
    for (const kind of listed) {
      const id = JSON.stringify(key(kind));
      const entry = groups.get(id) ?? groups.set(id, { ...start(kind), count: 0, kinds: 0 }).get(id);
      entry.count += kind.count;
      entry.kinds += 1;
    }
    return [...groups.values()].sort(byCount);
  };
  const callers = group(kind => [kind.callerKind, kind.callerId], ({ callerKind, callerId }) => ({ callerKind, callerId }));
  const routes = group(kind => [kind.route], ({ route, operationId, permission }) => ({ route, operationId, permission }));
  const byClass = group(kind => kind.classification, ({ classification }) => ({ classification }));
  const classTotals = classifications.map(classification =>
    byClass.find(row => row.classification === classification) ?? { classification, kinds: 0, count: 0 });

  const ordered = [...summaries].sort((a, b) => a.at - b.at);
  const latest = ordered.at(-1) ?? null;
  const sum = field => ordered.reduce((total, row) => total + number(row[field]), 0);
  // Counted only since warnings began to count it. Before that, nobody knows.
  const counted = field => (ordered.some(row => row[field] !== undefined && row[field] !== null && row[field] !== '') ? sum(field) : null);
  const gaps = [];
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i].at - ordered[i - 1].at > GAP_MS) gaps.push({ from: iso(ordered[i - 1].at), to: iso(ordered[i].at) });
  }
  const uncheckedRoutes = new Map();
  for (const row of unchecked) {
    const reason = row.reason == null || row.reason === '' ? null : uncheckedReason(row.reason);
    const route = uncheckedHttpRoute(row.route, reason);
    const key = JSON.stringify([route, reason]);
    if (!uncheckedRoutes.has(key)) uncheckedRoutes.set(key, {
      route, operationId: route ? text(row.operationId) ?? operationIdOf(route) ?? null : null, reason, count: 0,
    });
    uncheckedRoutes.get(key).count += Math.max(1, number(row.count));
  }
  return {
    total: listed.length,
    refusals: listed.reduce((total, kind) => total + kind.count, 0),
    kinds: Number.isSafeInteger(limit) && limit >= 0 ? listed.slice(0, limit) : listed,
    callers, routes, classTotals,
    notJudged: {
      checked: sum('checked'), unchecked: sum('unchecked'), failed: sum('failed'), alreadyRefused: counted('alreadyRefused'),
      alreadyRefusedByStatus: truncated || gaps.length || Object.values(filter).some(Boolean) ? null : responseBreakdown(ordered),
      ...apiBreakdown(ordered, 'alreadyRefused', counted('alreadyRefused')),
      ...apiBreakdown(ordered, 'failed', counted('failed')),
      // The live switch as the latest summary read it; `off` leaves live connections outside the rules.
      live: text(latest?.live), policyRevision: latest && latest.policyRevision !== undefined && latest.policyRevision !== null && latest.policyRevision !== ''
        ? number(latest.policyRevision) : null,
      listWasFull: ordered.some(row => row.listIsFull === true || row.listIsFull === 'true'),
      uncheckedRoutes: [...uncheckedRoutes.values()].sort(byCount),
      summaries: ordered.length, firstSummary: iso(ordered[0]?.at), lastSummary: iso(latest?.at), gaps,
      notCovered: [...NOT_COVERED],
      // The log store gave fewer rows than it holds, so the counts are low.
      complete: truncated !== true,
    },
  };
}

const NOT_COVERED_WORDS = {
  scheduled_jobs: 'Scheduled jobs', command_line_tools: 'Command-line tools', mqtt_inputs: 'MQTT inputs',
  checks_inside_handlers: 'Other checks inside handlers (Warn can predict the game host check for session creation)',
  content_limits: 'Roles that limit photos and films', playback_rules: 'Playback rules for what is played',
  secure_connection_and_recent_sign_in: 'A secure connection, a recent sign-in and the right address',
};

const who = ({ callerKind, callerId }) => callerKind + (callerId ? ' ' + callerId : '');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The report as the command prints it. */
export function reportLines(report, { since }) {
  const lines = [`What enforcement would refuse, over ${since}: ${plural(report.refusals, 'request')} of ${plural(report.total, 'kind')}`];
  if (!report.total) lines.push('  none');
  for (const caller of report.callers) {
    lines.push('', `${who(caller)}: ${plural(caller.count, 'request')}, ${plural(caller.kinds, 'kind')}`);
    for (const kind of report.kinds.filter(row => row.callerKind === caller.callerKind && row.callerId === caller.callerId)) {
      const review = kind.reason === 'device_review_pending' ? 'The device contract is waiting for its review. ' : '';
      lines.push(`  ${String(kind.count).padStart(6)}  ${kind.route}`,
        `          ${kind.reason}${kind.permission ? ' · ' + kind.permission : ''}${kind.operationId ? ' · ' + kind.operationId : ''}`
          + `${kind.roles ? ' · roles ' + kind.roles : ''}${kind.screenArea ? ' · area ' + kind.screenArea : ''}`
          + `${kind.claimedDevices.length ? ' · claims ' + kind.claimedDevices.join(', ') : ''}${kind.apps.length ? ' · from ' + kind.apps.join(', ') : ''}`,
        `          ${kind.classification} · ${review}${kind.nextStep}`,
        `          first ${kind.firstSeen} · last ${kind.lastSeen}${kind.policyRevision === null ? '' : ' · policy revision ' + kind.policyRevision}`);
    }
  }
  lines.push('', 'By route');
  for (const route of report.routes) lines.push(`  ${String(route.count).padStart(6)}  ${route.route}  (${plural(route.kinds, 'kind')})`);
  const { notJudged } = report;
  lines.push('', 'Not judged',
    `  ${notJudged.checked} ${notJudged.checked === 1 ? 'request or live message' : 'requests and live messages'} observed in ${plural(notJudged.summaries, 'summary').replace('summarys', 'summaries')}` + (notJudged.summaries
      ? `, ${notJudged.firstSummary} to ${notJudged.lastSummary}` : ': warning mode logged no summary in this period, so nothing was looked at'),
    `  unchecked (no separate Warn decision): ${notJudged.unchecked}`,
    `  already refused today (a route answered 400 or above): ${notJudged.alreadyRefused ?? 'not counted in this period'}`,
    `  could not be judged (judge failed): ${notJudged.failed}`,
    `  live switch: ${notJudged.live ?? 'not reported in this period'}` + (notJudged.live === 'off' ? ' (live connections are open and outside the rules)' : ''));
  const responses = notJudged.alreadyRefusedByStatus;
  if (responses) {
    lines.push('  Response codes for requests already refused by the route');
    for (const [key, , label] of responseCodes) lines.push(`    ${label}: ${responses[key]}`);
  } else {
    lines.push('  Response codes unavailable for this report');
  }
  if (notJudged.listWasFull) lines.push('  the list of kinds was full: some kinds were counted and not listed');
  if (!notJudged.complete) lines.push('  the log store returned fewer rows than it holds: these counts are low');
  for (const gap of notJudged.gaps) lines.push(`  no summary between ${gap.from} and ${gap.to}`);
  lines.push('', '  Unchecked routes and live messages' + (notJudged.uncheckedRoutes.length ? '' : ': none named in this period'));
  const reasons = { route_check: 'checked by the route', connection_check: 'checked by the live connection',
    missed_start: 'Warn missed the start of the connection', unknown: 'unknown reason' };
  for (const row of notJudged.uncheckedRoutes) {
    lines.push(`  ${String(row.count).padStart(6)}  ${row.route ?? 'live message or unnamed route'}${row.operationId ? '  ' + row.operationId : ''} · ${reasons[row.reason] ?? 'reason not recorded'}`);
  }
  lines.push('', '  Never looked at');
  for (const id of notJudged.notCovered) lines.push('    ' + (NOT_COVERED_WORDS[id] ?? id));
  return lines;
}
