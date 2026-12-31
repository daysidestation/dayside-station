import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { actionFixture } from './accessFixtures.js';
import { inAdmin } from './accessTestKit.jsx';
import { ACCESS_API } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import { useActionCatalog } from './useActionCatalog.js';

const read = vi.hoisted(() => vi.fn());
const check = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: read, daysideApiResponse: check }));

const person = { kind: 'person', id: 'lee', target: null };
const target = id => ({ ...person, target: { type: 'device', id } });
const paths = () => read.mock.calls.map(([path]) => path);
const calls = part => paths().filter(path => path.includes(part));
const status = () => screen.getByTestId('outcome').textContent;
let fixture;
beforeEach(() => {
  fixture = actionFixture();
  read.mockImplementation(fixture.read);
  check.mockResolvedValue({ status: 503, ok: false });
});
afterEach(() => {
  cleanup();
  read.mockReset();
  check.mockReset();
});

function Probe({ selection }) {
  const { catalog, coverage, readers, retry, incomplete, answer } = useActionCatalog(selection);
  const { leave, saved } = useAccessShell();
  return <>{readers}
    <output data-testid="count">{catalog?.permissions.length}</output>
    <output data-testid="outcome">{coverage.permission('nfc.tags.map').status}</output>
    <output data-testid="entry">{coverage.operation(fixture.entries[0]).status}</output>
    <output data-testid="review">{answer?.id}</output>
    {incomplete && <button onClick={retry}>Again</button>}
    <button onClick={() => leave(true)}>Handover</button>
    <button onClick={saved}>Saved</button>
  </>;
}
const open = (selection = person) => {
  const page = value => inAdmin(<Probe selection={value} />);
  const { rerender } = render(page(selection));
  return value => rerender(page(value));
};
const expectStatus = value => waitFor(() => expect(status()).toBe(value));
const retry = () => screen.findByRole('button', { name: 'Again' }, { timeout: 1500 });

it('reads the full outline once and one batch per channel, independent of permission count', async () => {
  const more = Array.from({ length: 350 }, (_, i) => ({ ...fixture.tree.permissions[0], id: 'tags.' + i, extra: 0 }));
  fixture.tree.permissions.push(...more);
  fixture.tree.groups[1].permissions += more.length;
  fixture.model.counts.permissions += more.length;
  open({ kind: 'everyone' });
  await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('356'));
  expect(calls('/permission-tree')).toHaveLength(1);
  expect(calls('/coverage/')).toHaveLength(0);
  expect(calls('/permissions/')).toHaveLength(0);
  expect(calls('/operation-tree')).toHaveLength(6);
  expect(calls('channel=http')).toContain(ACCESS_API + '/operation-tree?channel=http');
  expect(calls('query=')).toHaveLength(0);
});

it('splits a large HTTP group into its services and checks their totals', async () => {
  const items = Array.from({ length: 1001 }, (_, i) => ({ ...fixture.entries[0], id: 'tags.' + i, area: i ? 'a' : 'b' }));
  fixture.tree.permissions[0].extra = items.length;
  fixture.model.counts.apis += 997;
  read.mockImplementation(path => {
    if (!path.includes('channel=http')) return fixture.read(path);
    const service = new URLSearchParams(path.split('?')[1]).get('service');
    if (!service) return { total: 1001, groups: [{ ...fixture.tree.groups[1], operations: 1001,
      services: [{ id: 'a', operations: 1000 }, { id: 'b', operations: 1 }] }] };
    const matching = items.filter(row => row.area === service);
    return { total: matching.length, items: matching };
  });
  open();
  await expectStatus('depends');
  expect(calls('channel=http')).toHaveLength(3);
  expect(calls('service=a')).toHaveLength(1);
  expect(calls('service=b')).toHaveLength(1);
});

it.each(['truncated', 'missing group', 'missing channel', 'wrong partition'])('rejects an incomplete catalog with %s', async issue => {
  read.mockImplementation(path => {
    const data = fixture.read(path);
    if (issue === 'truncated' && path.includes('channel=spa')) return { ...data, items: data.items.slice(1) };
    if (issue === 'missing group' && path.endsWith('channel=http')) return { ...data, groups: [] };
    if (issue === 'missing channel' && path.includes('channel=ws')) return { total: 0, items: [] };
    if (issue === 'wrong partition' && path.includes('group=services')) return { ...data, items: data.items.map(row => ({ ...row, group: 'core' })) };
    return data;
  });
  open();
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  expect(screen.getByTestId('count').textContent).toBe('');
});

it.each([
  ['missing condition', row => { delete row.additionalActionConditions; }],
  ['missing secondary', row => { delete row.alsoNeeds; }],
  ['missing both', row => { delete row.alsoNeeds; delete row.additionalActionConditions; }],
  ['duplicate secondary', row => { row.alsoNeeds.push('nfc.tags.read'); }],
  ['primary as secondary', row => { row.alsoNeeds = [row.action]; row.additionalActionConditions = { [row.action]: 'tag_lookup' }; }],
  ['malformed secondary list', row => { row.alsoNeeds = 'nfc.tags.read'; }],
  ['unknown secondary', row => { row.alsoNeeds = ['missing.read']; row.additionalActionConditions = { 'missing.read': 'tag_lookup' }; }],
  ['unknown condition', row => { row.additionalActionConditions = { 'nfc.tags.read': 'unreviewed' }; }],
  ['condition on an unrelated action', row => { row.additionalActionConditions = { 'nfc.tags.remove': 'tag_lookup' }; }],
  ['empty condition map', row => { row.additionalActionConditions = {}; }],
  ['malformed condition map', row => { row.additionalActionConditions = ['tag_lookup']; }],
  ['missing primary', row => { row.action = 'missing.tap'; }],
  ['missing conditional count', (_row, permission) => { delete permission.conditionalExtra; }],
  ['wrong conditional count', (_row, permission) => { permission.conditionalExtra = 2; }],
  ['negative conditional count', (_row, permission) => { permission.conditionalExtra = -1; }],
  ['wrong mandatory count', (_row, permission) => { permission.extra = 0; }],
])('withholds coverage for a lookup with %s until a complete Retry', async (_issue, damage) => {
  const permission = fixture.tree.permissions[0];
  const entry = fixture.entries[0];
  Object.assign(permission, { extra: 1, conditionalExtra: 1 });
  entry.additionalActionConditions = { 'nfc.tags.read': 'tag_lookup' };
  const answer = fixture.coverage();
  answer.permissions[0] = { id: permission.id, status: 'covered' };
  answer.permissions[1] = { id: 'nfc.tags.read', status: 'not_covered' };
  answer.operations = [];
  let damaged = true;
  read.mockImplementation(path => {
    if (path.includes('/coverage/')) return answer;
    const data = fixture.read(path);
    if (!damaged) return data;
    if (path.endsWith('/permission-tree')) {
      const tree = structuredClone(data);
      damage(structuredClone(entry), tree.permissions[0]);
      return tree;
    }
    if (path.includes('channel=http') && data.items) {
      const batch = structuredClone(data);
      damage(batch.items.find(row => row.id === entry.id), { ...permission });
      return batch;
    }
    return data;
  });
  open();
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  expect(screen.getByTestId('entry').textContent).toBe('unknown');
  expect(screen.getByTestId('count').textContent).toBe('');
  expect(screen.getByTestId('review').textContent).toBe('');
  damaged = false;
  fireEvent.click(await retry());
  await expectStatus('covered');
  expect(screen.getByTestId('entry').textContent).toBe('covered');
  expect(screen.getByTestId('review').textContent).toBe(person.id);
  expect(calls('/coverage/')).toHaveLength(2);
});

it('keeps complete older rows without optional condition or outline counts', async () => {
  for (const row of fixture.tree.permissions) delete row.extra;
  open();
  await expectStatus('depends');
  expect(screen.getByTestId('entry').textContent).toBe('not_covered');
  expect(screen.queryByRole('button', { name: 'Again' })).toBeNull();
});

it('retains a separate mandatory check beside a lookup on the same request', async () => {
  const entry = fixture.entries[0];
  entry.alsoNeeds.push('nfc.tags.remove');
  entry.additionalActionConditions = { 'nfc.tags.read': 'tag_lookup' };
  fixture.tree.permissions[0].conditionalExtra = 1;
  const answer = fixture.coverage();
  answer.permissions[0] = { id: 'nfc.tags.map', status: 'covered' };
  answer.permissions[1] = { id: 'nfc.tags.read', status: 'not_covered' };
  answer.operations[0].missing = ['nfc.tags.remove'];
  read.mockImplementation(path => path.includes('/coverage/') ? answer : fixture.read(path));
  open();
  await expectStatus('covered');
  expect(screen.getByTestId('entry').textContent).toBe('not_covered');
  expect(screen.queryByRole('button', { name: 'Again' })).toBeNull();
});

it.each(['short', 'different', 'duplicate', 'wrong caller', 'wrong target'])('hides every decision for a %s answer', async issue => {
  const response = fixture.coverage();
  if (issue === 'short') response.permissions.pop();
  if (issue === 'different') response.permissions.at(-1).id = 'tags.other';
  if (issue === 'duplicate') response.permissions.at(-1).id = response.permissions[0].id;
  if (issue === 'wrong caller') response.id = 'somebody';
  if (issue === 'wrong target') response.target = { type: 'device', id: 'a', verified: true };
  read.mockImplementation(path => path.includes('/coverage/') ? response : fixture.read(path));
  open();
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  expect(screen.getByTestId('entry').textContent).toBe('unknown');
});

it('discards late results and clears the last answer immediately on a target, caller or save change', async () => {
  let resolve;
  const delayed = new Promise(done => { resolve = done; });
  read.mockImplementation(path => path.endsWith('targetId=b') ? delayed : fixture.read(path));
  const change = open(target('a'));
  await expectStatus('covered');
  change(target('b'));
  expect(status()).toBe('unknown');
  change({ kind: 'screen', id: 'hall', target: null });
  await expectStatus('depends');
  await act(async () => resolve(fixture.coverage(target('b'))));
  expect(status()).toBe('depends');
  fireEvent.click(screen.getByText('Saved'));
  expect(status()).toBe('unknown');
  await expectStatus('depends');
  expect(calls('/coverage/')).toHaveLength(4);
});

it('does not send a wider read on a malformed target', async () => {
  open({ ...person, target: { type: 'device', id: '' } });
  await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('6'));
  expect(calls('/coverage/')).toHaveLength(0);
  expect(status()).toBe('unknown');
});

it.each(['permission-tree', 'coverage'])('refreshes summary and %s once on drift, then allows an explicit retry', async part => {
  let drift = true;
  read.mockImplementation(path => {
    const data = fixture.read(path);
    return drift && path.includes('/' + part) ? { ...data, policyRevision: 6 } : data;
  });
  open();
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  expect(calls('/model')).toHaveLength(2);
  expect(calls('/' + part)).toHaveLength(2);
  drift = false;
  fireEvent.click(await retry());
  await expectStatus('depends');
});

it('clears a failed result and retries with a fresh answer', async () => {
  read.mockImplementation(path => {
    if (path.includes('/coverage/')) throw Object.assign(new Error('unavailable'), { status: 503 });
    return fixture.read(path);
  });
  open();
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  read.mockImplementation(fixture.read);
  fireEvent.click(await retry());
  await expectStatus('depends');
});

it.each([401, 403])('uses the frame lock after a %s and suppresses subsequent reads', async code => {
  read.mockImplementation(path => {
    if (path.includes('/coverage/')) throw Object.assign(new Error('refused'), { status: code });
    return fixture.read(path);
  });
  const change = open();
  await screen.findByRole('button', { name: 'Retry' }, { timeout: 1200 });
  const before = paths();
  change(target('b'));
  expect(paths()).toEqual(before);
  expect(status()).toBe('unknown');
});

it('stops reading once ownership changes', async () => {
  const change = open();
  await expectStatus('depends');
  fireEvent.click(screen.getByText('Handover'));
  const before = paths();
  change(target('a'));
  expect(paths()).toEqual(before);
  expect(status()).toBe('unknown');
});

it('does not loop when a 403 is followed by a successful check of the policy', async () => {
  check.mockResolvedValue({ status: 200, ok: true, json: async () => ({ canChange: true }) });
  read.mockImplementation(path => {
    if (path.includes('/coverage/')) throw Object.assign(new Error('refused'), { status: 403 });
    return fixture.read(path);
  });
  open();
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  expect(calls('/coverage/')).toHaveLength(1);
  expect(check).toHaveBeenCalledTimes(1);
});

it('does not reuse a successful coverage answer during a same-key refresh that fails', async () => {
  const { invalidateApiResources } = await import('../../../lib/hooks/useApiResource.js');
  open(target('a'));
  await expectStatus('covered');
  let reject;
  const delayed = new Promise((_, fail) => { reject = fail; });
  read.mockImplementation(path => path.includes('/coverage/') ? delayed : fixture.read(path));
  act(() => invalidateApiResources(path => path.includes('/coverage/')));
  expect(status()).toBe('unknown');
  await act(async () => reject(Object.assign(new Error('failed'), { status: 503 })));
  expect(status()).toBe('unknown');
  expect(await retry()).toBeTruthy();
});

it.each([
  [person, 'changed_while_reading'],
  [person, 'member_list_unavailable'],
  [{ kind: 'service', id: 'mail', target: null }, 'policy_unavailable'],
  [{ kind: 'screen', id: 'hall', target: null }, 'pairing_records_unreadable'],
])('offers one explicit retry for a complete failed review of %o with %s', async (selection, reason) => {
  const answer = fixture.coverage(selection);
  const permissions = answer.permissions.map(({ id }) => ({ id, status: 'unknown', reason }));
  read.mockImplementation(path => path.includes('/coverage/') ? {
    ...answer, reason, permissions, operations: [],
    counts: { unknown: permissions.length, covered: 0, not_covered: 0, depends: 0 },
  } : fixture.read(path));
  open(selection);
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  expect(screen.getByTestId('entry').textContent).toBe('unknown');
  expect(calls('/coverage/')).toHaveLength(1);
  read.mockImplementation(fixture.read);
  fireEvent.click(await retry());
  await expectStatus('depends');
  expect(calls('/coverage/')).toHaveLength(2);
});

it.each([
  [person, 'no_account', 'not_covered'],
  [{ kind: 'screen', id: 'hall', target: null }, 'not_paired', 'not_covered'],
  [person, null, 'not_reviewable'],
  [target('b'), null, 'target_unverified'],
])('recognizes a normal outcome for %o with %s and %s without a retry', async (selection, reason, result) => {
  const answer = fixture.coverage(selection);
  const unknown = result !== 'not_covered';
  const permissions = answer.permissions.map(({ id }) => unknown ? { id, status: 'unknown', reason: result } : { id, status: result });
  if (result === 'target_unverified') answer.target.verified = false;
  read.mockImplementation(path => path.includes('/coverage/') ? { ...answer, reason, permissions, operations: [] } : fixture.read(path));
  open(selection);
  await waitFor(() => expect(screen.getByTestId('review').textContent).toBe(selection.id));
  expect(calls('/coverage/')).toHaveLength(1);
  expect(status()).toBe(unknown ? 'unknown' : 'not_covered');
  expect(screen.queryByRole('button', { name: 'Again' })).toBeNull();
});

it('retains verified results on a partial screen review and still offers a retry for the unread areas', async () => {
  const selection = { kind: 'screen', id: 'hall', target: null };
  const answer = fixture.coverage(selection);
  answer.reason = 'pairing_records_unreadable';
  answer.permissions[0] = { id: 'nfc.tags.map', status: 'unknown', reason: answer.reason };
  answer.operations = [{ id: fixture.variant, status: 'covered' }];
  read.mockImplementation(path => path.includes('/coverage/') ? answer : fixture.read(path));
  open(selection);
  expect(await retry()).toBeTruthy();
  expect(status()).toBe('unknown');
  expect(screen.getByTestId('entry').textContent).toBe('covered');
  expect(calls('/coverage/')).toHaveLength(1);
});

it.each(['http', 'job'])('rejects a repeated variant at the %s page boundary even when totals agree', async channel => {
  const source = fixture.entries.find(row => row.channel === channel);
  const items = Array.from({ length: 1001 }, (_, i) => ({ ...source, id: 'tags~' + Math.min(i, 999) }));
  fixture.model.counts.apis += items.length - fixture.entries.filter(row => row.channel === channel).length;
  if (channel === 'http') fixture.tree.permissions[0].extra = items.length;
  read.mockImplementation(path => {
    const params = new URLSearchParams(path.split('?')[1]);
    if (params.get('channel') !== channel) return fixture.read(path);
    if (!params.has('rows')) return { total: items.length, groups: [{ id: source.group, operations: items.length,
      services: [{ id: source.area, operations: items.length }] }] };
    const offset = Number(params.get('offset'));
    return { total: items.length, items: items.slice(offset, offset + 1000) };
  });
  open();
  expect(await retry()).toBeTruthy();
  expect(calls('offset=1000')).toHaveLength(1);
  expect(status()).toBe('unknown');
  items.at(-1).id = 'tags~1000';
  fireEvent.click(await retry());
  await expectStatus('depends');
});
