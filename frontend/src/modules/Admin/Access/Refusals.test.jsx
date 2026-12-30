import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
const respond = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: respond }));
import WarningsPage from './WarningsPage.jsx';
import OperationPage from './OperationPage.jsx';
import PermissionPage from './PermissionPage.jsx';
import PrincipalPage from './PrincipalPage.jsx';
import RolePage from './RolePage.jsx';
import { REREAD_AFTER_MS, ago, callersOf, cautions, classesOf, refusalReason, refusalsPath, shortReason } from './Refusals.jsx';
import { REFUSAL_KINDS, fixtureModel, fixtureNotJudged, policyNow, refusalsFixture, refusalsUnavailable, resetFixtures, setWarningClasses } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin, policyServer } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';

const REFUSALS = 'api/v1/admin/access/refusals';
const MODEL = 'api/v1/admin/access/model';
const POLICY = '=api/v1/admin/access';
const SAVED = { [MODEL]: { ...fixtureModel, policySaved: true, policyRevision: 4 } };
const reload = vi.fn();
afterEach(() => { cleanup(); vi.useRealTimers(); respond.mockReset(); resource.mockReset(); reload.mockReset(); resetFixtures(); });

function open(element, at, path, overrides = {}) {
  resource.mockImplementation(fixtureResource({ ...SAVED, ...overrides }, { reload }));
  respond.mockImplementation(policyServer());
  return render(inAdmin(element, { at, path }));
}
const home = overrides => open(<WarningsPage />, '/admin/access/warnings', '/admin/access/warnings', overrides);
const page = (element, kind, id, overrides) => open(element, linkTo({ kind, id }), `/admin/access/${kind}/:id`, overrides);
const block = () => screen.getByRole('region', { name: 'What Enforce would refuse' });
const warn = () => screen.getByRole('region', { name: 'Warnings' });
const asked = () => resource.mock.calls.map(([path]) => path).filter(path => path?.startsWith(REFUSALS));
const click = async element => { await act(async () => { fireEvent.click(element); }); };

it('asks for one caller, operation or permission by the ids the model uses', () => {
  expect(refusalsPath({}, '3d')).toBe(`${REFUSALS}?since=3d`);
  expect(refusalsPath({ callerKind: 'screen', callerId: 'tablet b', limit: 500 }, '24h')).toBe(`${REFUSALS}?since=24h&callerKind=screen&callerId=tablet+b&limit=500`);
  expect(refusalsPath({ operation: 'media.clips/raw.v2~wide' }, '7d')).toBe(`${REFUSALS}?since=7d&operation=media.clips%2Fraw.v2%7Ewide`);
});

it('shows the Overview’s totals, then callers and routes that link to their pages', async () => {
  const { container } = home();
  const report = refusalsFixture({ limit: 500 });
  expect(block().querySelector('.access__refusals-total').textContent.replace(/\s+/g, ' ').trim())
    .toBe(`${report.refusals.toLocaleString()} requests would have been refused in the last 24 hours, in ${report.total} warnings, from ${report.callers.length} who asked, on ${report.routes.length} APIs.`);
  expect(block().querySelector('.access__refusals-judged').textContent).toMatch(/^58,220 requests and live messages were checked across the house/);
  const links = hrefs(container);
  for (const caller of report.callers.filter(row => row.callerId)) expect(links).toContain(linkTo({ kind: caller.callerKind, id: caller.callerId }));
  for (const route of report.routes.filter(row => row.operationId)) expect(links).toContain(linkTo({ kind: 'operation', id: route.operationId }));
  for (const kind of report.kinds.filter(row => row.permission)) expect(links).toContain(linkTo({ kind: 'permission', id: kind.permission }));
  // Each caller says why in a few words, how much and how lately; opened, each kind says it in full.
  const screenRow = [...block().querySelectorAll('details')].find(row => row.querySelector('summary').textContent.includes('tablet-b'));
  expect(screenRow.querySelector('.access__group-reasons').textContent).toBe('outside its areas');
  expect(screenRow.querySelector('.access__group-count').textContent).toBe('415 requests, 2 warnings, last 4 min ago');
  expect(within(screenRow).getByText(/Pairing it again with the area/).textContent).toMatch(/^Outside the screen’s areas\. Pairing it again with the area media opens it\./);
  expect(within(screenRow).getByText('Outside the screen’s areas, and no area opens it.', { exact: false })).toBeTruthy();
  expect(screenRow.querySelector('.access__seen').textContent).toMatch(/^412 requestsfirst .+last .+\(4 min ago\)$/);
});

it('never guesses a caller the log did not record, and gives it no link', () => {
  const { container } = home();
  const unnamed = [...block().querySelectorAll('details')].filter(row => row.querySelector('summary').textContent.includes('not recorded which'));
  expect(unnamed.map(row => row.querySelector('.access__refusals-who').textContent)).toEqual(['A person', 'A screen']);
  for (const row of unnamed) expect(row.querySelector('summary a')).toBeNull();
  // Nobody signed in, and a program, are callers of their own with no page.
  expect(within(block()).getAllByText('Nobody signed in').length).toBeGreaterThan(0);
  expect(within(block()).getAllByText('Something outside the house’s pages').length).toBeGreaterThan(0);
  expect(hrefs(container).some(href => /\/(person|screen|service)\/(null|undefined)?$/.test(href))).toBe(false);
  // A route no contract names is shown as text.
  expect(within(block()).getAllByText('GET /api/v1/legacy/feed')[0].closest('a')).toBeNull();
});

it('reads another period when the switch is used, for the block and for Not checked together', async () => {
  home();
  expect(asked().at(-1)).toBe(`${REFUSALS}?since=24h&limit=500`);
  expect(within(block()).queryByText('DELETE /api/v1/school/items/:id')).toBeNull();
  await click(within(block()).getByRole('radio', { name: '3 days' }));
  expect(asked().at(-1)).toBe(`${REFUSALS}?since=3d&limit=500`);
  expect(within(block()).getAllByText('DELETE /api/v1/school/items/:id').length).toBeGreaterThan(0);
  expect(within(block()).getAllByText(/Last checked against revision 3\. The policy is now revision 4\./).length).toBe(2);
  const notChecked = within(screen.getByRole('region', { name: 'Not covered' }));
  expect(notChecked.getByText('In the last 3 days, from the warning log')).toBeTruthy();
  expect(notChecked.getByText(/^Read from \d+ summaries of the warning log\./)).toBeTruthy();
});

it('says the warning log cannot be asked and why, and the rest of the page works', () => {
  home({ [REFUSALS]: refusalsUnavailable('log_store_unreachable') });
  expect(within(block()).getByRole('status').textContent).toMatch(/^The warning log cannot be asked: the log store did not answer\./);
  expect(within(block()).getByRole('button', { name: 'Ask again' })).toBeTruthy();
  expect(block().querySelector('details')).toBeNull();
  expect(screen.getByRole('heading', { level: 1, name: 'Warnings' })).toBeTruthy();
  const notChecked = within(screen.getByRole('region', { name: 'Not covered' }));
  expect(notChecked.getByText('APIs that check for themselves')).toBeTruthy();
  expect(notChecked.getByText('The warning log cannot be asked, so there are no figures for the period.')).toBeTruthy();
  cleanup();
  home({ [REFUSALS]: refusalsUnavailable('log_store_not_configured') });
  expect(within(block()).getByRole('status').textContent).toMatch(/this station has no log store set up/);
  expect(within(block()).queryByRole('button', { name: 'Ask again' })).toBeNull();
  cleanup();
  home({ [REFUSALS]: 503 });
  expect(within(block()).getByRole('alert').textContent).toMatch(/could not be read just now/);
  expect(screen.getByRole('heading', { level: 1, name: 'Warnings' })).toBeTruthy();
});

it('says what was judged when nothing would be refused, so quiet is not read as covered', () => {
  home({ [REFUSALS]: refusalsFixture({ kinds: [] }) });
  expect(within(block()).getByText('Nothing would have been refused in the last 24 hours.')).toBeTruthy();
  expect(block().querySelector('.access__refusals-judged').textContent)
    .toMatch(/^58,220 requests and live messages were checked across the house, between .+ Some of them had no separate decision from Warn, so a quiet list does not vouch for those\. These figures are low\. Not covered says why\.$/);
  const notChecked = within(screen.getByRole('region', { name: 'Not covered' }));
  expect(notChecked.getByText('No separate Warn decision').nextSibling.textContent).toBe('312 requests');
  expect(notChecked.getByText('GET /api/v1/hardware/sessions').closest('a').getAttribute('href')).toBe(linkTo({ kind: 'operation', id: 'hardware.sessions.get' }));
  expect(notChecked.getByText(/^Warnings never look at: scheduled jobs, command-line tools/)).toBeTruthy();
  expect(notChecked.getByText(/handler.*game host/i)).toBeTruthy();
  cleanup();
  // No summary at all is not "nothing to refuse".
  home({ [REFUSALS]: refusalsFixture({ kinds: [], notJudged: { checked: 0, summaries: 0, firstSummary: null, lastSummary: null, gaps: [], unchecked: 0 } }) });
  expect(within(block()).queryByText(/Nothing would have been refused/)).toBeNull();
  expect(within(block()).getByText('No request was checked in the last 24 hours, so this says nothing about what Enforce would refuse.')).toBeTruthy();
});

it('does not say nothing was judged beside refusals that were logged before the first summary', () => {
  home({ [REFUSALS]: refusalsFixture({ notJudged: { checked: 0, summaries: 0, firstSummary: null, lastSummary: null, gaps: [],
    uncheckedRoutes: [{ route: null, operationId: null, count: 7 }] } }) });
  expect(block().querySelector('.access__refusals-total').textContent).toMatch(/requests would have been refused/);
  expect(block().querySelector('.access__refusals-judged').textContent).toBe('No summary has been logged in this period yet, so how many requests were checked is not known.');
  expect(within(block()).queryByText(/says nothing about what Enforce would refuse/)).toBeNull();
  // Live traffic the log could not place has no route to name.
  expect(within(screen.getByRole('region', { name: 'Not covered' })).getByText('Live connections and messages, not named')).toBeTruthy();
});

it('names what makes a period’s counts low, and shows “?” for a figure the period did not count', () => {
  expect(cautions(fixtureNotJudged({ complete: false, listWasFull: true, failed: 0, gaps: [] }))).toEqual([
    'The log store returned fewer rows than it holds, so these counts are low.',
    'The list of warnings filled up in this period, so later ones were not recorded.']);
  expect(cautions(null)).toEqual([]);
  home({ [REFUSALS]: refusalsFixture({ notJudged: { alreadyRefused: null, listWasFull: true } }) });
  const notChecked = within(screen.getByRole('region', { name: 'Not covered' }));
  // What the period did not count is said in words, never as a figure.
  expect(notChecked.getByText('How many requests a route had already refused was not counted in this period.')).toBeTruthy();
  expect(notChecked.getByText(/^The list of warnings filled up in this period/)).toBeTruthy();
  expect(notChecked.getByText(/Stretches with no summary:/).textContent).toMatch(/ to /);
});

it('separates the successful requests in Warn from live checks that can still refuse', () => {
  home();
  expect(block().textContent).toMatch(/requests that passed .*would refuse/i);
  const gaps = screen.getByRole('region', { name: 'Not covered' });
  expect(gaps.textContent).toMatch(/live connections.*warnings only.*checks .*some messages/i);
  expect(document.body.textContent).not.toMatch(/nothing (?:is|was) refused/i);
});

it('says in Off that warnings are not being produced', () => {
  const off = { [MODEL]: { ...fixtureModel, mode: 'off', liveState: 'open' } };
  home({ ...off, [REFUSALS]: refusalsFixture({ kinds: [], notJudged: { checked: 0, summaries: 0, gaps: [] } }) });
  expect(within(block()).getByRole('status').textContent).toMatch(/Off.*policy warnings.*existing checks still apply\.\s+Switch to Warn on the Overview/i);
  expect(within(screen.getByRole('region', { name: 'Not covered' })).queryByText('Stretches with no summary')).toBeNull();
  expect(within(block()).queryByText(/Nothing would have been refused/)).toBeNull();
  expect(screen.getByRole('region', { name: 'Not covered' }).textContent).toMatch(/live connections.*checks .*some messages/i);
  cleanup();
  // What was logged before the switch is still there to read, and is said to be from before.
  home(off);
  expect(within(block()).getByText(/What follows was logged earlier in this period, while warnings were on\./)).toBeTruthy();
  expect(block().querySelectorAll('details').length).toBeGreaterThan(0);
});

it('shows a person, a screen and a service what Enforce would refuse them', () => {
  page(<PrincipalPage kind="person" />, 'person', 'teen-one');
  expect(asked().at(-1)).toBe(`${REFUSALS}?since=24h&callerKind=person&callerId=teen-one&limit=500`);
  expect(warn().querySelector('.access__refusals-total').textContent).toBe('16 requests this person asked for would have been refused in the last 24 hours, in 2 warnings.');
  expect(within(warn()).getByText('POST /api/v1/media/exports').closest('a').getAttribute('href')).toBe(linkTo({ kind: 'operation', id: 'media.exports.post' }));
  expect(within(warn()).getByText('media.exports.write').closest('a').getAttribute('href')).toBe(linkTo({ kind: 'permission', id: 'media.exports.write' }));
  expect(within(warn()).getByText(/Signed in, without the permission\. A role or a personal setting that gives it/)).toBeTruthy();
  cleanup();
  page(<PrincipalPage kind="screen" />, 'screen', 'tablet-b');
  expect(asked().at(-1)).toBe(`${REFUSALS}?since=24h&callerKind=screen&callerId=tablet-b&limit=500`);
  expect(warn().querySelectorAll('.access__rows--refusals > li').length).toBe(2);
  cleanup();
  page(<PrincipalPage kind="service" />, 'service', 'scheduler');
  expect(within(warn()).getByText(/The service’s call list does not have this call\. The list is in code/)).toBeTruthy();
  cleanup();
  page(<PrincipalPage kind="service" />, 'service', 'relay-one');
  // Nothing to say is one grey line.
  expect(within(warn()).getByText('No warnings in the last 24 hours.')).toBeTruthy();
  expect(warn().querySelectorAll('p').length).toBe(1);
});

it('shows an operation and a permission who would be refused, with a caller that was not recorded', () => {
  page(<OperationPage />, 'operation', 'media.queue.get');
  expect(asked().at(-1)).toBe(`${REFUSALS}?since=24h&operation=media.queue.get&limit=500`);
  expect(within(warn()).getByText('tablet-b').closest('a').getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'tablet-b' }));
  cleanup();
  page(<OperationPage />, 'operation', 'hardware.sessions.get');
  expect(within(warn()).getByText(/Warnings do not cover this API/)).toBeTruthy();
  expect(within(warn()).queryByText(/^No warnings in/)).toBeNull();
  cleanup();
  page(<OperationPage />, 'operation', 'status.ping');
  // Nothing is asked for there, so there is nothing to refuse and no part that says so.
  expect(screen.queryByRole('region', { name: 'Warnings' })).toBeNull();
  expect(asked().some(path => path.includes('operation=status.ping'))).toBe(false);
  cleanup();
  page(<PermissionPage />, 'permission', 'fitness.history.read');
  expect(asked().at(-1)).toBe(`${REFUSALS}?since=24h&permission=fitness.history.read&limit=500`);
  const row = warn().querySelector('.access__rows--refusals > li');
  expect(row.querySelector('.access__refusals-who').textContent).toBe('A person');
  expect(within(row).getByText('not recorded which')).toBeTruthy();
  expect(within(row).getByText('roles member')).toBeTruthy();
  expect(within(row).getByText('GET /api/v1/fitness/history').closest('a').getAttribute('href')).toBe(linkTo({ kind: 'operation', id: 'fitness.history.get' }));
  expect(row.querySelector('a[href*="/person/"]')).toBeNull();
});

it('reads a person’s refusals again after a publish, and says old warnings stay with their last seen time', async () => {
  vi.useFakeTimers();
  page(<PrincipalPage kind="person" />, 'person', 'adult-three');
  const how = within(screen.getByRole('region', { name: 'Gets access through' }));
  await click(screen.getByRole('button', { name: 'Edit' }));
  await click(how.getByRole('button', { name: 'Remove role helper' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  reload.mockClear();
  await click(screen.getByRole('button', { name: 'Publish' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(warn().querySelector('.access__refusals-after').textContent)
    .toMatch(/^Revision 5 was published at .+\. Warnings logged before then stay listed until they leave the period\. One that has stopped keeps a last seen time before then\. This list is read again twice in the next 70 seconds\.$/);
  const before = reload.mock.calls.length;
  expect(before).toBeGreaterThan(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(REREAD_AFTER_MS.at(-1) + 100); });
  // Twice more for the log, beyond the page's own reads when the model has caught up.
  expect(reload.mock.calls.length).toBeGreaterThanOrEqual(before + REREAD_AFTER_MS.length);
});

it('keeps the publish note and the re-reads when the next change is started', async () => {
  vi.useFakeTimers();
  page(<PrincipalPage kind="person" />, 'person', 'adult-three');
  const how = () => within(screen.getByRole('region', { name: 'Gets access through' }));
  await click(screen.getByRole('button', { name: 'Edit' }));
  await click(how().getByRole('button', { name: 'Remove role helper' }));
  await click(screen.getByRole('button', { name: 'Publish' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  // The mock retains its original response until the policy read settles.
  // Supply the new revision before attempting a second change.
  const saved = policyNow();
  expect(saved.revision).toBe(5);
  resource.mockImplementation(fixtureResource({
    [MODEL]: { ...fixtureModel, policySaved: true, policyRevision: saved.revision },
    [POLICY]: saved,
  }, { reload }));
  await click(screen.getByRole('button', { name: 'Edit' }));
  // The editor drops its "published" as the next preview is asked for.
  await click(within(how().getByRole('radiogroup', { name: 'Personal setting for finance.reports.read' })).getByText('Deny'));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
  const previews = respond.mock.calls.filter(([path]) => path.endsWith('/preview'));
  expect(previews.map(([, init]) => init.data.revision)).toEqual([4, saved.revision]);
  expect(warn().querySelector('.access__refusals-after').textContent).toMatch(/^Revision 5 was published at /);
  const before = reload.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(REREAD_AFTER_MS.at(-1) + 100); });
  expect(reload.mock.calls.length).toBeGreaterThanOrEqual(before + REREAD_AFTER_MS.length);
  expect(warn().querySelector('.access__refusals-after').textContent).toMatch(/^Revision 5 was published at /);
});

it('puts reasons and times in plain words', () => {
  expect(shortReason('not_permitted')).toBe('without the permission');
  expect(shortReason('host_required')).toBe('game host required');
  expect(refusalReason({ reason: 'host_required' })).toMatch(/gaming\.write.*game host/i);
  expect(shortReason('something_new')).toBe('something new');
  expect(ago('2031-03-12T16:44:40Z', '2031-03-12T16:45:00Z')).toBe('just now');
  expect(ago('2031-03-12T13:45:00Z', '2031-03-12T16:45:00Z')).toBe('3 h ago');
  expect(ago('2031-03-09T16:45:00Z', '2031-03-12T16:45:00Z')).toBe('3 days ago');
  expect(ago('2031-03-11T10:45:00Z', '2031-03-12T16:45:00Z')).toBe('a day ago');
  expect(ago(null, '2031-03-12T16:45:00Z')).toBeNull();
  expect(REFUSAL_KINDS.every(kind => shortReason(kind.reason) !== kind.reason.replaceAll('_', ' '))).toBe(true);
});

it('distinguishes a pending device review from a missing rule in short and full explanations', () => {
  expect(shortReason('device_review_pending')).toMatch(/screen.*review/i);
  expect(shortReason('device_review_pending')).not.toBe('device review pending');
  expect(refusalReason({ reason: 'device_review_pending' })).toContain('The screen contract is waiting for its review.');
  expect(shortReason('no_rule_for_route')).toMatch(/rule/i);
  expect(refusalReason({ reason: 'no_rule_for_route' })).toMatch(/no active rule/i);
  for (const reason of ['no_rule_for_route', null, undefined]) {
    expect(shortReason(reason)).not.toMatch(/pending|waiting for.*review/i);
    expect(refusalReason({ reason })).not.toMatch(/pending|waiting for.*review/i);
  }
  expect(refusalReason({})).toBe('Reason not recorded.');
});

it('shows the recorded reason and next step for each route in Warnings', () => {
  const legacy = REFUSAL_KINDS.find(row => row.reason === 'no_rule_for_route');
  const device = { ...legacy, route: 'POST /api/v1/admin/household/nfc' };
  const pending = { ...device, reason: 'device_review_pending', nextStep: 'Check the device review before activating the contract.' };
  const missing = { ...legacy, nextStep: 'Check whether the rule is active before declaring a new one.' };
  const report = refusalsFixture({ kinds: [pending, missing, { ...device, reason: null }] });
  home({ [REFUSALS]: report });
  const rows = [...block().querySelectorAll('li')].filter(row => row.querySelector('.access__row-why'));
  const forRoute = route => rows.filter(row => row.textContent.includes(route)).map(row => row.textContent);
  const deviceRows = forRoute(device.route);
  expect(deviceRows).toHaveLength(2);
  expect(deviceRows.filter(text => text.includes('The screen contract is waiting for its review.'))).toHaveLength(1);
  expect(deviceRows.find(text => text.includes(pending.nextStep))).toContain('The screen contract is waiting for its review.');
  expect(deviceRows.find(text => text.includes('Reason not recorded.'))).not.toMatch(/waiting for.*review|pending/i);
  const [uncovered] = forRoute(missing.route);
  expect(uncovered).toContain(missing.nextStep);
  expect(uncovered).not.toMatch(/waiting for.*review|pending/i);
});

// ---- A role given to a group ---------------------------------------------------
const GROUP = { id: 'policy.helpers', personIds: ['adult-two', 'adult-three'] };
const GROUP_ROW = { id: 'assignment.group.tutor', roleId: 'tutor', subject: { kind: 'group', id: GROUP.id }, resource: null };
const withGroup = () => {
  const policy = policyNow();
  return { [POLICY]: { ...policy, groups: [GROUP], assignments: [...policy.assignments, { ...GROUP_ROW, available: true }],
    derivedAssignments: GROUP.personIds.map(personId => ({ ...GROUP_ROW, personId, groupId: GROUP.id })) } };
};
it('makes the Warnings page of the four classes when the server classes them, each with its share and its next step', () => {
  setWarningClasses(true);
  home();
  const classes = within(block()).getByRole('group', { name: 'Warnings by what would stop them' });
  const rows = [...classes.querySelectorAll('details')];
  // What somebody can act on first, noise last, whatever order the server gave.
  expect(rows.map(row => row.querySelector('.access-classes__name').textContent)).toEqual(['Would be refused', 'Wrong declaration', 'Not identified', 'Noise']);
  const report = refusalsFixture({ limit: 500, classes: true });
  const total = report.classTotals.reduce((sum, row) => sum + row.count, 0);
  expect(total).toBe(report.refusals);
  const unidentified = report.classTotals.find(row => row.classification === 'identity_missing');
  expect(rows[2].querySelector('.access-classes__count').textContent).toBe(`${unidentified.count.toLocaleString()} requests, ${Math.round(100 * unidentified.count / total)}%`);
  expect(rows[2].querySelector('.access-classes__kinds').textContent).toBe(`${unidentified.kinds} warnings`);
  expect(rows[2].querySelector('.access-classes__means').textContent).toMatch(/nothing that says who or what sent it/);
  // The totals are the page: every class starts closed. A class whose warnings share one next step says it once.
  expect(rows.map(row => row.open)).toEqual([false, false, false, false]);
  expect(within(rows[0]).getAllByText(/^Next: Review who asked and what they requested\. Leave the refusal in place if it is intended\.$/)).toHaveLength(1);
  // The two lists by who and by API are not repeated beside the classes.
  expect(within(block()).queryByRole('heading', { name: /By who/ })).toBeNull();
});

it('names the first three who would be refused without a click, each the way to its warnings, then the way to the rest', () => {
  setWarningClasses(true);
  open(<WarningsPage />, '/admin/access/warnings?since=3d', '/admin/access/warnings');
  const report = refusalsFixture({ since: '3d', limit: 500, classes: true });
  const { callers } = callersOf(classesOf(report).find(row => row.classification === 'real_refusal'));
  const lines = within(screen.getByRole('list', { name: 'Would be refused: who asked most' })).getAllByRole('listitem');
  expect(lines).toHaveLength(Math.min(3, callers.length) + (callers.length > 3 ? 1 : 0));
  expect(lines[0].textContent).toContain(`${callers[0].count.toLocaleString()} request`);
  const [first] = callers;
  expect(new URLSearchParams(lines[0].querySelector('a').getAttribute('href').split('?')[1]).get('who')).toBe(`${first.callerKind}:${first.callerId ?? ''}`);
  // The period chosen stays, and pressing one shows its warnings alone.
  fireEvent.click(lines[0].querySelector('a'));
  expect(within(block()).getByRole('combobox', { name: 'Class' }).value).toBe('real_refusal');
  expect(asked().at(-1) + asked().at(-2)).toContain('since=3d');
  expect(within(block()).getByText(/^[\d,]+ requests? in \d+ warnings? match\.$/)).toBeTruthy();
});

it('counts who a class is about from what the report lists, and says at least when it left some out', () => {
  const row = (callerId, count, operationId, callerKind = 'service') => ({ callerKind, callerId, count, operationId, classification: 'real_refusal' });
  const listed = [row('relay', 5, 'a'), row('relay', 4, 'b'), row(null, 7, 'a', 'anonymous'), row('tablet', 6, 'a', 'screen'), row('one', 1, null, 'person')];
  expect(callersOf({ listed, kinds: 5 })).toEqual({ whole: true, callers: [
    { callerKind: 'service', callerId: 'relay', count: 9, apis: 2 }, { callerKind: 'anonymous', callerId: null, count: 7, apis: 1 },
    { callerKind: 'screen', callerId: 'tablet', count: 6, apis: 1 }, { callerKind: 'person', callerId: 'one', count: 1, apis: 0 }] });
  const show = kinds => {
    cleanup();
    open(<WarningsPage />, '/admin/access/warnings', '/admin/access/warnings', { [REFUSALS]: { ...refusalsFixture({ limit: 500, classes: true }), kinds: listed, classTotals: [{ classification: 'real_refusal', kinds, count: 23 }] } });
    return within(screen.getByRole('list', { name: 'Would be refused: who asked most' })).getAllByRole('listitem').map(line => line.textContent);
  };
  expect(show(5)).toEqual([expect.stringMatching(/relay9 requests, 2 APIs$/), 'Nobody signed in7 requests, 1 API', expect.stringMatching(/6 requests, 1 API$/), 'and 1 more']);
  // A list the server cut cannot say how many more there are.
  expect(show(9).slice(1)).toEqual(['Nobody signed inat least 7 requests, 1 API', expect.stringMatching(/at least 6 requests, 1 API$/), 'All 9 warnings']);
});

/** The page as narrow as a phone leaves it: jsdom lays nothing out, so the width is said. */
const onPhone = run => {
  const was = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 358, height: 0, top: 0, left: 0, right: 358, bottom: 0 });
  try { return run(); } finally { was.mockRestore(); }
};
const linesOf = row => [row.querySelector('.access-warning__name'), row.querySelector('.access-warning__count'), ...row.querySelectorAll('.access-warning__line')].map(line => line.textContent);

it('gives a warning three lines on a phone, a reason they share once above them, and the rest behind the tap', () => {
  setWarningClasses(true);
  onPhone(() => page(<OperationPage />, 'operation', 'media.queue.get'));
  expect(warn().querySelector('.access__rows--refusals')).toBeNull();
  cleanup();
  onPhone(() => page(<PrincipalPage kind="person" />, 'person', 'teen-one'));
  const rows = [...warn().querySelectorAll('.access__rows--lines > li')];
  expect(rows).toHaveLength(2);
  // On a person's page nobody needs telling who: the API with its count, then what it needs and how lately.
  expect(linesOf(rows[0])).toEqual([expect.stringMatching(/^[A-Z]+ \/api\/v1\//), expect.stringMatching(/^\d+ requests?$/), expect.stringMatching(/^needs [\w.]+ · .+$/)]);
  expect(within(warn()).getAllByText(/Signed in, without the permission\./)).toHaveLength(1);
  // One thing to press: the lines hold no link, and what opens has the first time and the ways on, each a full name for who listens.
  expect(rows[0].querySelector('details').open).toBe(false);
  expect(rows[0].querySelector('summary').querySelectorAll('a, button')).toHaveLength(0);
  expect(rows[0].querySelector('summary').textContent).not.toMatch(/first/i);
  expect(rows[0].querySelector('.access-warning__seen').textContent).toMatch(/^First .+, last .+$/);
  const ways = within(rows[0]).getAllByRole('link', { hidden: true });
  expect(ways.map(way => way.textContent)).toEqual(['Open the API', 'Open the permission']);
  expect(ways[0].getAttribute('aria-label')).toBe(`Open the API ${linesOf(rows[0])[0]}`);
});

it('says who, on which API and why on a phone where the warnings differ', () => {
  const at = '2031-03-12T16:40:00Z';
  const base = { count: 3, firstSeen: '2031-03-11T10:00:00Z', lastSeen: at };
  const kinds = [
    { ...base, callerKind: 'service', callerId: 'scheduler', operationId: 'media.queue.get', route: 'GET /api/v1/media/queue', permission: 'media.queue.read', reason: 'not_on_the_service_list' },
    { ...base, callerKind: 'anonymous', callerId: null, route: null, permission: null, reason: 'no_permission_for_topic' },
  ];
  onPhone(() => page(<PermissionPage />, 'permission', 'media.queue.write', { [REFUSALS]: { ...refusalsFixture({ limit: 500 }), until: '2031-03-12T16:46:00Z', kinds, total: 2, refusals: 6 } }));
  const rows = [...warn().querySelectorAll('.access__rows--lines > li')];
  expect(linesOf(rows[0]).slice(1)).toEqual(['3 requests', 'GET /api/v1/media/queue', 'not on its call list · 6 min ago']);
  expect(rows[0].querySelector('.access-warning__rest').textContent).toMatch(/The list is in code.*needs media\.queue\.read/);
  expect(linesOf(rows[1])).toEqual(['Nobody signed in', '3 requests', 'Live connections and messages, not named', 'the live topic has no permission · 6 min ago']);
  expect(within(rows[1]).queryAllByRole('link', { hidden: true })).toHaveLength(0);
});

it('says under the name of a person and a role how many warnings there are, leading to them, and nothing when there are none', () => {
  page(<PrincipalPage kind="person" />, 'person', 'teen-one');
  const jump = screen.getByRole('link', { name: '2 warnings, 16 requests' });
  expect(jump.closest('header')).toBeTruthy();
  expect(document.querySelector(jump.getAttribute('href'))).toBe(warn());
  cleanup();
  page(<RolePage />, 'role', 'member');
  expect(document.querySelector('.access-head__warnings').textContent).toMatch(/^\d+ warnings?, [\d,]+ requests?$/);
  cleanup();
  page(<PrincipalPage kind="person" />, 'person', 'teen-one', { [REFUSALS]: refusalsUnavailable('log_store_unreachable') });
  expect(document.querySelector('.access-head__warnings')).toBeNull();
  cleanup();
  // A screen's page is short enough to need no such line.
  page(<PrincipalPage kind="screen" />, 'screen', 'tablet-b');
  expect(document.querySelector('.access-head__warnings')).toBeNull();
});

it('falls back to who and which API when the server does not class its warnings, and names the classes on an entity’s page when it does', () => {
  home();
  expect(within(block()).queryByRole('group', { name: 'Warnings by what would stop them' })).toBeNull();
  expect(within(block()).getByRole('heading', { name: /By who/ })).toBeTruthy();
  cleanup();
  setWarningClasses(true);
  page(<PrincipalPage kind="person" />, 'person', 'teen-one');
  // All of one class is what the sentence already says.
  expect(warn().querySelector('.access__refusals-total').textContent).toBe('16 requests this person asked for would have been refused in the last 24 hours, in 2 warnings.');
  // A next step the rows share is said once above them.
  expect(within(warn()).getAllByText(/^Next: Review who asked/).length).toBe(1);
  // A class the report does not know is shown by its own word, not dropped.
  expect(classesOf({ classTotals: [{ classification: 'something_new', kinds: 1, count: 3 }], kinds: [] })[0]).toMatchObject({ classification: 'something_new', listed: [] });
  expect(classesOf({ kinds: [] })).toBeNull();
});

const sent = () => respond.mock.calls.filter(([path]) => path === 'api/v1/admin/access/preview').map(([, init]) => init.data.candidate);

it('takes a person out of a group that gives them a role, through the same preview', async () => {
  page(<PrincipalPage kind="person" />, 'person', 'adult-three', withGroup());
  respond.mockImplementation(async () => new Response(JSON.stringify({ digest: 'd', diff: { kind: 'saveGroup', groupChanges: [{ id: GROUP.id, added: [], removed: ['adult-three'] }] }, changes: [] }), { status: 200 }));
  const how = within(screen.getByRole('region', { name: 'Gets access through' }));
  expect(how.getByText(/through the group/).textContent).toBe('through the group policy.helpers');
  await click(screen.getByRole('button', { name: 'Edit' }));
  await click(how.getByRole('button', { name: 'Leave group policy.helpers, which gives role tutor' }));
  expect(sent()).toEqual([{ kind: 'saveGroup', group: { id: GROUP.id, personIds: ['adult-two'] }, householdId: 'home' }]);
  expect(screen.getByText('Change the group Helpers.')).toBeTruthy();
  expect(screen.getByText('Removes adult-three.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
});

it('takes a role away from a whole group on the role’s page', async () => {
  const { container } = page(<RolePage />, 'role', 'tutor', withGroup());
  respond.mockImplementation(async () => new Response(JSON.stringify({ digest: 'd', diff: { kind: 'revoke', assignmentChanges: [{ before: GROUP_ROW, after: null }] }, changes: [] }), { status: 200 }));
  const groups = within(screen.getByRole('region', { name: 'Made of' }));
  expect(groups.getByText('policy.helpers').closest('li').textContent).toMatch(/^Given to group/);
  await click(screen.getByRole('button', { name: 'Edit' }));
  for (const id of GROUP.personIds) expect(hrefs(container)).toContain(linkTo({ kind: 'person', id }));
  await click(groups.getByRole('button', { name: 'Take the role from group policy.helpers' }));
  expect(sent()).toEqual([{ kind: 'revoke', assignmentId: GROUP_ROW.id, householdId: 'home' }]);
  expect(screen.getByText('Take the role “Tutor” away from the group Helpers.')).toBeTruthy();
  cleanup();
  // A role given to no group has no such row.
  page(<RolePage />, 'role', 'helper');
  expect(screen.queryByText('Given to group')).toBeNull();
});

it('opens the list behind every figure under Not covered that has one, and names the ones that have none', async () => {
  open(<WarningsPage />);
  const part = within(screen.getByRole('region', { name: 'Not covered' }));
  // A figure stands in the part only when it opens the list of what it counted.
  const opens = Object.fromEntries([...screen.getByRole('region', { name: 'Not covered' }).querySelectorAll('dl.access__facts--figures > div')].map(row => {
    const way = row.querySelector('dd a, dd button');
    return [row.querySelector('dt').textContent, way ? way.getAttribute('href') ?? way.getAttribute('aria-controls') : null];
  }));
  expect(opens).toEqual({
    'APIs that check for themselves': 'self-checked',
    'APIs with a contract error': '#contract-errors',
    'No separate Warn decision': '#not-covered-requests',
    'Of these, no opening connection on record': '#not-covered-requests',
  });
  // What is counted without a list is a sentence that says so, never a bare figure.
  const said = [...screen.getByRole('region', { name: 'Not covered' }).querySelectorAll('.access-gaps li')].map(row => row.textContent);
  expect(said.some(line => /have no reviewed rule\. The server counts them when it starts and keeps no list of them\.$/.test(line))).toBe(true);
  expect(said.some(line => /^How many APIs are missing from the contracts is not known: the server could not survey every route\.$/.test(line))).toBe(true);
  expect(said.some(line => /already refused by a route .* The log keeps the total, not which APIs\.$/.test(line))).toBe(true);
  expect(said.some(line => /^Warnings broke on 2 requests, which were not checked\./.test(line))).toBe(true);
  expect(said.some(line => /^Read from 143 summaries of the warning log\./.test(line))).toBe(true);
  expect(document.getElementById('contract-errors')).toBeTruthy();
  expect(document.getElementById('not-covered-requests')).toBeTruthy();
  // The list is read only when it is asked for, and every API in it opens its page.
  expect(document.getElementById('self-checked')).toBeNull();
  await act(async () => { fireEvent.click(part.getByRole('button', { name: `APIs that check for themselves: ${fixtureModel.unchecked.routes}` })); });
  const list = within(screen.getByRole('list', { name: 'APIs that check for themselves' }));
  const links = list.getAllByRole('link');
  expect(links).toHaveLength(fixtureModel.unchecked.routes);
  expect(links[0].getAttribute('href')).toMatch(/^\/admin\/access\/operation\//);
});

it('states no figure twice on the Warnings page or the Overview', () => {
  // Every figure a person reads as a fact: the bold ones in the sentences and the values under labels.
  const figures = root => [...root.querySelectorAll('.access__refusals-total b, .access__refusals-judged, dl.access__facts--figures dd, .access-over__rows a, .access-over__kinds b')]
    // A year in a date is not a figure.
    .flatMap(node => node.textContent.match(/\d[\d,]{2,}/g) ?? []).filter(value => !/^\d{4},$/.test(value));
  const { container } = open(<WarningsPage />);
  const warned = figures(container);
  expect(warned.length).toBeGreaterThan(3);
  expect(warned.filter((value, index) => warned.indexOf(value) !== index)).toEqual([]);
  // A label and its value are said once.
  const pairs = [...container.querySelectorAll('dl > div')].map(row => `${row.querySelector('dt').textContent}: ${row.querySelector('dd').textContent}`);
  expect(new Set(pairs).size).toBe(pairs.length);
  // The mode is the Overview's to explain.
  expect(container.textContent).not.toMatch(/answered by the old checks/);
});

it('filters the warnings by who asked, by API and by class, from the address, and asks the log for that scope', async () => {
  setWarningClasses(true);
  open(<WarningsPage />, '/admin/access/warnings?who=screen:tablet-b', '/admin/access/warnings');
  expect(asked().some(path => /callerKind=screen&callerId=tablet-b/.test(path))).toBe(true);
  const filters = within(screen.getByRole('group', { name: 'Filter warnings' }));
  expect(filters.getByRole('combobox', { name: 'Who asked' }).value).toBe('screen:tablet-b');
  // A filtered page is the warnings themselves, each with why.
  expect(block().querySelectorAll('.access__rows--refusals > li').length).toBeGreaterThan(0);
  expect(block().querySelector('.access-classes')).toBeNull();
  // Clearing returns to the classes.
  await click(filters.getByRole('button', { name: 'Clear filters' }));
  expect(block().querySelector('.access-classes')).toBeTruthy();
  // A class alone narrows what is already read.
  await act(async () => { fireEvent.change(within(screen.getByRole('group', { name: 'Filter warnings' })).getByRole('combobox', { name: 'Class' }), { target: { value: 'real_refusal' } }); });
  expect(block().querySelector('.access-classes')).toBeNull();
  expect(block().querySelector('[role=status]').textContent).toMatch(/requests? in \d+ warnings? match\.$/);
});

const routeResponses = { http401: 0, http403: 2, http409: 4, other4xx: 1, http5xx: 3 };
function routeReport(alreadyRefusedByStatus) {
  return refusalsFixture({ notJudged: {
    alreadyRefused: 10, ...(alreadyRefusedByStatus === undefined ? {} : { alreadyRefusedByStatus }),
    alreadyRefusedRoutes: [{ id: 'status.ping', method: 'GET', path: '/api/v1/ping', count: 10 }],
  } });
}

async function openResponses() {
  const part = within(screen.getByRole('region', { name: 'Not covered' }));
  const figure = part.getByText('Already refused by a route').nextSibling;
  expect(figure.textContent).toContain('10');
  await click(within(figure).getByRole('button'));
  return part;
}

it('shows no redundant response table when there were no errors', () => {
  const counts = { http401: 0, http403: 0, http409: 0, other4xx: 0, http5xx: 0 };
  home({ [REFUSALS]: refusalsFixture({ notJudged: { alreadyRefused: 0, alreadyRefusedByStatus: counts } }) });
  const part = within(screen.getByRole('region', { name: 'Not covered' }));
  expect(part.getByText(/0 requests were already refused/i)).toBeTruthy();
  expect(part.queryByRole('table', { name: /HTTP responses/i })).toBeNull();
});

it('counts HTTP replies from routes separately from what Enforce would refuse', async () => {
  home({ [REFUSALS]: routeReport(routeResponses) });
  const part = await openResponses();
  expect(part.getByText(/route itself.*warnings did not check/i)).toBeTruthy();
  const table = within(part.getByRole('table', { name: /response|status/i }));
  const headings = table.getAllByRole('columnheader').map(cell => cell.textContent);
  expect(headings.join(' ')).toMatch(/status|code|HTTP/i);
  expect(headings.join(' ')).toMatch(/requests|count/i);
  const rows = table.getAllByRole('row').filter(row => within(row).queryAllByRole('cell').length);
  expect(rows).toHaveLength(5);
  for (const [code, label, count] of [
    [/\b401\b/, /unauthorized|authentication|sign.in/i, '0'],
    [/\b403\b/, /forbidden|access|permission/i, '2'],
    [/\b409\b/, /conflict/i, '4'],
    [/4xx/i, /other/i, '1'],
    [/5xx/i, /server/i, '3'],
  ]) {
    const row = table.getByRole('rowheader', { name: code }).closest('tr');
    expect(within(row).getByRole('cell', { name: label })).toBeTruthy();
    expect(within(row).getByRole('cell', { name: count })).toBeTruthy();
  }
  expect(part.getByRole('table', { name: /response|status/i }).textContent).not.toMatch(/proof|password|token|would refuse/i);
  expect(part.getByRole('list', { name: 'Already refused by a route' }).textContent).toContain('GET /api/v1/ping');
});

it.each([['an older report', undefined], ['an incomplete report', null]])(
  'keeps the route total and says the response breakdown is unknown for %s', async (_, breakdown) => {
    home({ [REFUSALS]: routeReport(breakdown) });
    const part = await openResponses();
    expect(part.queryByRole('table', { name: /response|status/i })).toBeNull();
    expect(part.getByText(/(?:response|status|code).*(?:unknown|unavailable|not recorded|not counted|not known)/i)).toBeTruthy();
    expect(part.getByRole('list', { name: 'Already refused by a route' }).textContent).toContain('GET /api/v1/ping');
  });

it('keeps household replies out of the warnings for a person or a role', () => {
  const overrides = { [REFUSALS]: routeReport(routeResponses) };
  page(<PrincipalPage kind="person" />, 'person', 'teen-one', overrides);
  expect(asked().at(-1)).toContain('callerKind=person&callerId=teen-one');
  expect(warn().textContent).not.toMatch(/\b409\b|already refused by a route/i);
  cleanup();
  page(<RolePage />, 'role', 'helper', overrides);
  expect(asked().at(-1)).toContain('role=helper');
  expect(warn().textContent).not.toMatch(/\b409\b|already refused by a route/i);
});

it('uses the whole household’s replies when the warning list is filtered by person', async () => {
  const filtered = routeReport({ ...routeResponses, http401: 4, http409: 0 });
  open(<WarningsPage />, '/admin/access/warnings?who=person:teen-one', '/admin/access/warnings', {
    [REFUSALS]: filtered,
    ['=' + REFUSALS + '?since=24h&limit=1']: routeReport(routeResponses),
  });
  expect(asked()).toContain(REFUSALS + '?since=24h&limit=1');
  expect(block().textContent).not.toMatch(/\b409\b|already refused by a route/i);
  const part = await openResponses();
  const row = within(part.getByRole('table', { name: /response|status/i })).getByRole('row', { name: /409/ });
  expect(within(row).getByText('4')).toBeTruthy();
});

it('opens the APIs behind the other Not covered counts when the server lists them, and never links one without a page', async () => {
  const report = refusalsFixture({ notJudged: { alreadyRefused: 9, alreadyRefusedRoutes: [{ id: 'status.ping', method: 'GET', path: '/api/v1/ping', count: 7 }], alreadyRefusedUnlisted: 2,
    failed: 2, failedRoutes: [{ id: null, method: 'POST', path: '/api/v1/unlisted', count: 2 }], failedUnlisted: 0 } });
  open(<WarningsPage />, '/admin/access/warnings', '/admin/access/warnings', {
    [REFUSALS]: report,
    'api/v1/admin/access/model': { ...fixtureModel, unchecked: { ...fixtureModel.unchecked, withoutRule: 3, withoutRuleRoutes: [{ id: 'status.ping', method: 'GET', path: '/api/v1/ping' }],
      undeclared: 1, undeclaredRoutes: [{ id: null, method: 'GET', path: '/api/v1/nowhere' }] } },
  });
  const part = within(screen.getByRole('region', { name: 'Not covered' }));
  const figureOf = label => part.getByText(label).nextSibling.querySelector('button');
  // A count the server lists is a figure that opens the list; the sentence that stood for it is gone.
  expect(part.queryByText(/keeps no list of them/)).toBeNull();
  await click(figureOf('APIs with no reviewed rule'));
  const noRule = within(part.getByRole('list', { name: 'APIs with no reviewed rule' }));
  expect(noRule.getByRole('link', { name: 'GET /api/v1/ping' }).getAttribute('href')).toBe('/admin/access/operation/status.ping');
  expect(part.getByText('2 more APIs are not listed.')).toBeTruthy();
  await click(figureOf('APIs missing from the contracts'));
  const missing = within(part.getByRole('list', { name: 'APIs missing from the contracts' }));
  expect(missing.getByText('GET /api/v1/nowhere')).toBeTruthy();
  expect(missing.queryByRole('link')).toBeNull();
  await click(figureOf('Already refused by a route'));
  expect(within(part.getByRole('list', { name: 'Already refused by a route' })).getByRole('link', { name: 'GET /api/v1/ping' })).toBeTruthy();
  expect(part.getByText(/^2 more requests are not in this list: on an API past the 100 it holds/)).toBeTruthy();
  await click(figureOf('Warnings broke on'));
  expect(within(part.getByRole('list', { name: 'Warnings broke on' })).queryByRole('link')).toBeNull();
});

it.each([['already-refused', 'alreadyRefused'], ['warnings-broke', 'failed']])(
  'closes the %s list when the shorter period has no rows', async (id, field) => {
    const report = (since, count) => refusalsFixture({ since, notJudged: {
      [field]: count, [field + 'Routes']: count ? [{ id: 'status.ping', method: 'GET', path: '/api/v1/ping', count }] : [],
    } });
    const { container } = open(<WarningsPage />, '/admin/access/warnings?since=3d', '/admin/access/warnings', {
      ['=' + REFUSALS + '?since=3d&limit=500']: report('3d', 3),
      [REFUSALS]: report('24h', 0),
    });
    await click(container.querySelector('button[aria-controls="' + id + '"]'));
    expect(container.querySelector('#' + id + ' li')).toBeTruthy();
    await click(within(block()).getByRole('radio', { name: '24 hours' }));
    expect(asked().at(-1)).toBe(REFUSALS + '?since=24h&limit=500');
    expect(container.querySelector('#' + id)).toBeNull();
  });

it.each([['no-rule', 'withoutRule'], ['undeclared', 'undeclared']])(
  'closes the %s list when a refreshed model has no rows', async (id, field) => {
    const snapshot = count => ({ ...fixtureModel, unchecked: { ...fixtureModel.unchecked,
      [field]: count, [field + 'Routes']: count ? [{ id: null, method: 'GET', path: '/api/v1/example' }] : [],
    } });
    const { container, rerender } = home({ [MODEL]: snapshot(1) });
    await click(container.querySelector('button[aria-controls="' + id + '"]'));
    expect(container.querySelector('#' + id + ' li')).toBeTruthy();
    resource.mockImplementation(fixtureResource({ [MODEL]: snapshot(0) }));
    rerender(inAdmin(<WarningsPage />, { at: '/admin/access/warnings', path: '/admin/access/warnings' }));
    expect(container.querySelector('#' + id)).toBeNull();
  });

it('makes the headline figures that the filters list open the filter that holds them', async () => {
  open(<WarningsPage />);
  const total = block().querySelector('.access__refusals-total');
  const who = within(total).getByRole('button', { name: /^Who asked: \d+$/ });
  await click(who);
  expect(document.activeElement).toBe(within(block()).getByRole('combobox', { name: 'Who asked' }));
  await click(within(total).getByRole('button', { name: /^API: \d+$/ }));
  expect(document.activeElement).toBe(within(block()).getByRole('combobox', { name: 'API' }));
});

it('shows a role the warnings from the people who have it, and does not blame the role', () => {
  page(<RolePage />, 'role', 'helper');
  expect(asked().at(-1)).toBe(`${REFUSALS}?since=24h&role=helper&limit=500`);
  expect(warn().querySelector('h2').textContent).toBe('Warnings from people with this role2');
  expect(within(warn()).getByText('They have the role now. It is not necessarily the cause.')).toBeTruthy();
  expect(warn().querySelector('.access__refusals-total').textContent).toBe('16 requests people with this role asked for would have been refused in the last 24 hours, in 2 warnings. They have the role now. It is not necessarily the cause.');
  // Each row says who asked and for what; somebody the log does not name is never counted.
  const rows = [...warn().querySelectorAll('.access__rows--refusals > li')];
  expect(rows.map(row => within(row).getByText('teen-one').closest('a').getAttribute('href'))).toEqual(rows.map(() => linkTo({ kind: 'person', id: 'teen-one' })));
  expect(within(warn()).queryByText('not recorded which')).toBeNull();
  cleanup();
  // A paired screen can be given a role too, and is then said to be among them.
  const report = refusalsFixture({ role: 'helper', limit: 500 });
  page(<RolePage />, 'role', 'helper', { [REFUSALS]: { ...report, callers: [...report.callers, { callerKind: 'screen', callerId: 'tablet-b', count: 2, kinds: 1 }] } });
  expect(warn().querySelector('h2').textContent).toMatch(/^Warnings from people and screens with this role/);
  cleanup();
  // Nobody has it, or nobody was warned about: one grey line.
  page(<RolePage />, 'role', 'tutor');
  expect(within(warn()).getByText('No warnings in the last 24 hours.')).toBeTruthy();
  expect(warn().querySelectorAll('p').length).toBe(1);
});

it('says on a role’s page what kept its warnings from being read', () => {
  const role = overrides => { cleanup(); page(<RolePage />, 'role', 'helper', overrides); return within(warn()); };
  // The server may not know a role this page was just given: said as that, not as a failure of the log.
  const missing = role({ [REFUSALS]: 404 });
  expect(missing.getByRole('status').textContent).toMatch(/^The server does not know this role yet/);
  expect(missing.queryByRole('alert')).toBeNull();
  fireEvent.click(missing.getByRole('button', { name: 'Ask again' }));
  expect(reload).toHaveBeenCalled();
  // Who has the role, or which screens are paired, could not be read: that is never shown as none.
  const failed = role({ [REFUSALS]: 503 });
  expect(failed.getByRole('alert').textContent).toMatch(/could not be read just now/);
  expect(failed.queryByText(/No warnings/)).toBeNull();
  expect(failed.getByRole('button', { name: 'Retry' })).toBeTruthy();
  expect(role({ [REFUSALS]: refusalsUnavailable('log_store_unreachable') }).getByRole('status').textContent).toMatch(/the log store did not answer/);
  const partial = role({ [REFUSALS]: refusalsFixture({ role: 'helper', limit: 500, notJudged: { complete: false } }) });
  expect(partial.getByText('The household’s warning log could not be read whole, so some of these may be missing.')).toBeTruthy();
  // The total is counted before the list is cut at 500, so what is left out is said.
  const cut = refusalsFixture({ role: 'helper', limit: 500 });
  expect(role({ [REFUSALS]: { ...cut, total: 640 } }).getByText(/^638 more warnings are not listed/)).toBeTruthy();
  // The household's own figures are not shown as if they were about this role.
  const whole = role({ [REFUSALS]: refusalsFixture({ role: 'helper', limit: 500, notJudged: { failed: 3, listWasFull: true } }) });
  expect(whole.getByText('The household’s list of warnings filled up in this period, so some of these may be missing.')).toBeTruthy();
  expect(whole.queryByText(/had no summary|were checked|58,220/)).toBeNull();
  // None listed from a log that was not read whole is not "none".
  const none = role({ [REFUSALS]: refusalsFixture({ kinds: [], notJudged: { complete: false } }) });
  expect(none.getByText('No warnings in the last 24 hours.')).toBeTruthy();
  expect(none.getByText(/could not be read whole/)).toBeTruthy();
  expect(role({ [REFUSALS]: refusalsFixture({ kinds: [], notJudged: { checked: 0, summaries: 0, gaps: [] } }) }).getByText('Nothing was checked in the household in the last 24 hours, so this says nothing about the people with this role.')).toBeTruthy();
  // While it is read, the page says so and shows no figure.
  cleanup();
  const answers = fixtureResource(SAVED, { reload });
  resource.mockImplementation(path => (path?.startsWith(REFUSALS) ? { data: null, loading: true, error: null, reload } : answers(path)));
  render(inAdmin(<RolePage />, { at: linkTo({ kind: 'role', id: 'helper' }), path: '/admin/access/role/:id' }));
  expect(within(warn()).getByRole('status').textContent).toBe('Reading the warning log…');
  expect(warn().querySelector('.access__count')).toBeNull();
});

it('says the requests of a screen raised a warning, not that all would be refused, when some are of another class', () => {
  const report = refusalsFixture({ callerKind: 'screen', callerId: 'tablet-b', limit: 500 });
  const mixed = { ...report, classTotals: [{ classification: 'real_refusal', kinds: 1, count: 5 }, { classification: 'noise', kinds: 1, count: 3 }] };
  page(<PrincipalPage kind="screen" />, 'screen', 'tablet-b', { ['=' + REFUSALS + '?since=24h&callerKind=screen&callerId=tablet-b&limit=500']: mixed });
  const said = warn().querySelector('.access__refusals-total').textContent;
  expect(said).toMatch(/this screen asked for raised a warning in the last 24 hours/);
  expect(said).toMatch(/: 5 would be refused, 3 noise\.$/);
  expect(said).not.toMatch(/would have been refused/);
});

it('draws no empty line where the server says nothing about what was checked', () => {
  home({ [REFUSALS]: { ...refusalsFixture(), notJudged: null } });
  for (const line of block().querySelectorAll('p')) expect(line.textContent.trim()).not.toBe('');
  expect(block().querySelector('.access__refusals-judged')).toBeNull();
  expect(block().querySelector('.access__refusals-total')).toBeTruthy();
});

// A label with its value, wherever the page sets the two side by side: a row of a list or a table, a term with its figure.
const pairsOn = root => [
  ...[...root.querySelectorAll('li, tbody tr')].map(row => row.textContent.replace(/\s+/g, ' ').trim()),
  ...[...root.querySelectorAll('dt')].map(term => `${term.textContent.trim()} ${term.nextElementSibling?.textContent.trim()}`),
].filter(pair => /\d/.test(pair));

it('says no label and value twice on Warnings, and nothing about the mode', () => {
  const { container } = home();
  const pairs = pairsOn(container);
  expect(pairs.length).toBeGreaterThan(3);
  expect(pairs.filter((pair, index) => pairs.indexOf(pair) !== index)).toEqual([]);
  expect(container.querySelector('.access-mode__means')).toBeNull();
  expect(container.textContent).not.toMatch(/answered by the old checks|logged as a warning\./);
});

it('says why Warn made no decision of its own, a row for each route and reason, and counts apart those with no opening connection on record', () => {
  const live = { route: null, operationId: null }, one = { route: 'GET /api/v1/hardware/sessions', operationId: 'hardware.sessions.get' };
  home({ [REFUSALS]: refusalsFixture({ limit: 500, notJudged: { unchecked: 100, uncheckedRoutes: [
    { ...one, reason: 'route_check', count: 60 }, { ...one, reason: null, count: 9 }, { ...live, reason: 'connection_check', count: 20 },
    { ...live, reason: 'missed_start', count: 5 }, { ...live, reason: 'unknown', count: 4 }, { ...live, count: 2 }] } }) });
  const list = document.getElementById('not-covered-requests');
  expect(list.querySelector('h3').textContent).toMatch(/^Requests and live messages without a separate Warn decision, in the last 24 hours/);
  expect([...list.querySelectorAll('li')].map(row => [row.querySelector('.access__row-main > .access__row-note:last-child').textContent, row.querySelector('.access__row-why').textContent])).toEqual([
    ['Checked by the API itself', '60 requests'], ['Reason not recorded', '9 requests'], ['Checked by the live connection', '20 requests'],
    ['No opening connection on record', '5 requests'], ['Reason not known', '4 requests'], ['Reason not recorded', '2 requests']]);
  const part = within(screen.getByRole('region', { name: 'Not covered' }));
  const figure = [...document.querySelectorAll('dl.access__facts--figures > div')].find(row => row.textContent.startsWith('Of these, no opening connection'));
  expect(figure.textContent).toContain('5 requests');
  expect(list.textContent).toContain('Some of the station’s own messages never open a connection, so this is not a fault by itself.');
  expect(document.body.textContent).not.toMatch(/missed|\blost\b/i);
  // The total is the summaries' own, and the APIs that have no rule stay a list of their own.
  expect(part.getByText('No separate Warn decision').nextSibling.textContent).toBe('100 requests');
  expect(part.queryByText(/APIs that are not covered/)).toBeNull();
});
