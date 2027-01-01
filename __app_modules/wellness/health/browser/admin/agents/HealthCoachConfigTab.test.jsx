import { Profiler } from 'react';
import { changeResourceSession } from '#frontend/lib/resourceSession.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { DaysideAPI } from '../../../../../../frontend/src/lib/api.mjs';
import HealthCoachConfigTab from './HealthCoachConfigTab.jsx';

vi.mock('../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
const goals = { weight: { target_lbs: 180 }, other: 'preserve' };
const program = { program: { id: 'original' }, other: 'preserve' };
const missing = Object.assign(new Error('File not found'), { status: 404, body: { code: 'NOT_FOUND' } });
const base = '/api/v1/admin/health-coach/members/alex/config';
function mount() {
  render(<MantineProvider><HealthCoachConfigTab userId="alex" /></MantineProvider>);
}
beforeEach(() => { DaysideAPI.mockReset(); });
afterEach(cleanup);

it('blocks an unconfirmed document, preserves the other draft through Retry, and accepts a documented missing file', async () => {
  let recovered = false;
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return { units: { mass: 'lb' } };
    if (path.endsWith('/program-state')) return { parsed: program };
    if (!recovered) throw Object.assign(new Error('Denied'), { status: 403 });
    throw missing;
  });
  mount();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Denied');
  expect(screen.queryByLabelText('Weight target (lbs)')).toBeNull();
  fireEvent.change(screen.getByLabelText('Program ID'), { target: { value: 'unsaved' } });
  recovered = true;
  fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
  const weight = await screen.findByLabelText('Weight target (lbs)');
  expect(weight).toHaveValue('');
  expect(screen.getByLabelText('Program ID')).toHaveValue('unsaved');
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  expect(DaysideAPI.mock.calls.every(([, , method]) => method !== 'PUT')).toBe(true);
});

it('keeps a program read failure out of Clear and Save while goals remain available', async () => {
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return { units: { mass: 'lb' } };
    if (path.endsWith('/goals')) return { parsed: goals };
    throw Object.assign(new Error('Unexpected 404'), { status: 404, body: { code: 'ROUTE_NOT_FOUND' } });
  });
  mount();
  expect(await screen.findByRole('alert')).toHaveTextContent('Unexpected 404');
  expect(screen.queryByRole('button', { name: 'Clear Program' })).toBeNull();
  expect(await screen.findByLabelText('Weight target (lbs)')).toHaveValue('180');
});

it('keeps a malformed successful read out of the editor and preserves a confirmed missing program default', async () => {
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/goals')) return { raw: 'weight: [', parsed: null };
    throw missing;
  });
  mount();
  expect(await screen.findByRole('alert')).toHaveTextContent('does not contain a configuration object');
  expect(screen.queryByLabelText('Weight target (lbs)')).toBeNull();
  expect(screen.getByText('No active program (ad-hoc mode)')).toBeVisible();
});

it('retains edits made during a save and preserves other document fields in both writes', async () => {
  let settle;
  DaysideAPI.mockImplementation((path, body, method) => method === 'PUT'
    ? new Promise(resolve => { settle = resolve; })
    : Promise.resolve({ parsed: path.endsWith('/goals') ? goals : program }));
  mount();
  const weight = await screen.findByLabelText('Weight target (lbs)');
  const save = screen.getByRole('button', { name: 'Save Goals' });
  fireEvent.change(weight, { target: { value: '170' } });
  fireEvent.click(save);
  expect(DaysideAPI).toHaveBeenCalledWith(base + '/goals', { parsed: { ...goals, weight: { target_lbs: 170 } } }, 'PUT');
  fireEvent.change(weight, { target: { value: '165' } });
  await act(async () => { settle({ ok: true }); });
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(DaysideAPI).toHaveBeenCalledWith(base + '/goals', { parsed: { ...goals, weight: { target_lbs: 165 } } }, 'PUT');
  await act(async () => { settle({ ok: true }); });
  expect(save).toBeDisabled();
});

it('retains a failed clear and any local edits, then clears only the program on success', async () => {
  let rejectClear = true;
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (method !== 'PUT') return { parsed: path.endsWith('/goals') ? goals : program };
    if (rejectClear) throw new Error('Clear refused');
    return { ok: true };
  });
  mount();
  const id = await screen.findByLabelText('Program ID');
  fireEvent.change(id, { target: { value: 'pending edits' } });
  fireEvent.click(screen.getByRole('button', { name: 'Clear Program' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Clear refused');
  expect(screen.getByLabelText('Program ID')).toHaveValue('pending edits');
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  rejectClear = false;
  fireEvent.click(screen.getByRole('button', { name: 'Clear Program' }));
  expect(await screen.findByText('No active program (ad-hoc mode)')).toBeVisible();
  expect(DaysideAPI).toHaveBeenLastCalledWith(base + '/program-state', { parsed: { ...program, program: null } }, 'PUT');
});

it('a household set to kilograms reads and types the weight target in kilograms, and saves pounds', async () => {
  const { resetApiResourceCache } = await import('../../../../../../frontend/src/lib/hooks/useApiResource.js');
  resetApiResourceCache();
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (path === 'api/v1/health/context') return { userId: 'alex', densityLevels: [], densityRevision: 'r', units: { mass: 'kg' } };
    if (method === 'PUT') return { parsed: body?.parsed ?? body };
    if (path.endsWith('/goals')) return { parsed: goals };
    return { parsed: program };
  });
  mount();
  const weight = await screen.findByLabelText('Weight target (kg)');
  expect(weight).toHaveValue('81.6');
  expect(screen.queryByLabelText('Weight target (lbs)')).toBeNull();

  fireEvent.change(weight, { target: { value: '80' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save Goals' })); });
  const put = DaysideAPI.mock.calls.find(([, , method]) => method === 'PUT');
  expect(JSON.stringify(put[1])).toContain('"target_lbs":176.37');
  expect(JSON.stringify(put[1])).toContain('"other":"preserve"');
  resetApiResourceCache();
});

it('holds just the weight field through a failed unit read and retry', async () => {
  const { resetApiResourceCache } = await import('../../../../../../frontend/src/lib/hooks/useApiResource.js');
  resetApiResourceCache();
  const first = Promise.withResolvers();
  const retry = Promise.withResolvers();
  let reads = 0;
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return (++reads === 1 ? first : retry).promise;
    return { parsed: path.endsWith('/goals') ? goals : program };
  });
  mount();
  const calories = await screen.findByLabelText('Daily calorie target');
  fireEvent.change(calories, { target: { value: '2200' } });
  expect(screen.queryByLabelText(/Weight target/)).toBeNull();
  await act(async () => first.reject(new Error('offline')));
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }));
  expect(screen.queryByLabelText(/Weight target/)).toBeNull();
  await act(async () => retry.resolve({ units: { mass: 'kg' } }));
  expect(screen.getByLabelText('Weight target (kg)')).toHaveValue('81.6');
  expect(calories).toHaveValue('2200');
  resetApiResourceCache();
});

it('keeps an unclaimed Health disk unit out of the editor while the live context is pending', async () => {
  const { registerResourcePersistence } = await import('../../../../../../frontend/src/lib/hooks/useApiResource.js');
  const path = 'api/v1/health/context';
  const scope = registerResourcePersistence({
    prefixes: ['api/v1/health/'],
    store: { load: async () => ({ owner: 'previous', entries: [{ path, value: { units: { mass: 'kg' } } }] }) },
  });
  const held = Promise.withResolvers();
  DaysideAPI.mockImplementation(async url => url === path ? held.promise : { parsed: url.endsWith('/goals') ? goals : program });
  try {
    await scope.ready;
    mount();
    await screen.findByLabelText('Daily calorie target');
    expect(screen.queryByLabelText(/Weight target/)).toBeNull();
    await act(async () => held.resolve({ units: { mass: 'lb' } }));
    expect(screen.getByLabelText('Weight target (lbs)')).toHaveValue('180');
  } finally {
    cleanup();
    scope.dispose();
  }
});

const info = vi.hoisted(() => vi.fn());
vi.mock('#frontend/lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ info, debug() {}, warn() {} }),
}));
const completions = id => info.mock.calls.filter(([event, data]) =>
  event === 'ui.loading.complete' && data.componentId === id).map(([, data]) => data);

it('finishes independent configuration reads and settles a null context with a retry', async () => {
  const { resetApiResourceCache } = await import('#frontend/lib/hooks/useApiResource.js');
  resetApiResourceCache();
  info.mockClear();
  const held = Promise.withResolvers();
  let unit = null;
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return unit;
    return path.endsWith('/goals') ? { parsed: goals } : held.promise;
  });
  mount();
  await screen.findByLabelText('Daily calorie target');
  await act(async () => held.resolve({ parsed: program }));
  const clocks = completions('ConfigDocument');
  expect(clocks.map(c => c.outcome)).toEqual(['loaded', 'loaded']);
  expect(new Set(clocks.map(c => c.waitId)).size).toBe(2);
  expect(completions('GoalsForm').map(c => c.outcome)).toEqual(['failed']);
  unit = { units: { mass: 'kg' } };
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }));
  await screen.findByLabelText('Weight target (kg)');
  expect(completions('GoalsForm').map(c => c.outcome)).toEqual(['failed', 'loaded']);
  resetApiResourceCache();
});

it('retains a draft through a failed recheck but removes it on refusal', async () => {
  const { pollApiResources } = await import('#frontend/lib/hooks/useApiResource.js');
  let status;
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return { units: { mass: 'lb' } };
    if (path.endsWith('/program-state')) return { parsed: program };
    if (status) throw Object.assign(new Error('unavailable'), { status });
    return { parsed: goals };
  });
  info.mockClear();
  mount();
  const calories = await screen.findByLabelText('Daily calorie target');
  fireEvent.change(calories, { target: { value: '2200' } });
  status = 500;
  await act(async () => pollApiResources(path => path.endsWith('/goals')));
  expect(await screen.findByRole('status')).toHaveTextContent(/refresh/);
  expect(screen.getByLabelText('Daily calorie target')).toHaveValue('2200');
  expect(completions('ConfigDocument').at(-1)).toMatchObject({ waitType: 'refresh', outcome: 'failed' });
  status = 403;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('alert');
  expect(screen.queryByLabelText('Daily calorie target')).toBeNull();
});

it('cancels only the still-pending document when the editor closes', async () => {
  const goalsRead = Promise.withResolvers();
  DaysideAPI.mockImplementation(async path => path.endsWith('/goals') ? goalsRead.promise : { parsed: program });
  info.mockClear();
  mount();
  await screen.findByLabelText('Program ID');
  cleanup();
  await act(async () => goalsRead.resolve({ parsed: goals }));
  expect(completions('ConfigDocument').map(c => c.outcome)).toEqual(['loaded', 'cancelled']);
});

it.each(['default', 'existing'])('retains edited %s goals through a held recheck, failure and recovery', async source => {
  const { pollApiResources } = await import('#frontend/lib/hooks/useApiResource.js');
  const next = Promise.withResolvers();
  const retry = Promise.withResolvers();
  let reads = 0;
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return { units: { mass: 'lb' } };
    if (path.endsWith('/program-state')) return { parsed: program };
    if (++reads === 1) {
      if (source === 'default') throw missing;
      return { parsed: goals };
    }
    return reads === 2 ? next.promise : retry.promise;
  });
  info.mockClear();
  mount();
  const calories = await screen.findByLabelText('Daily calorie target');
  fireEvent.change(calories, { target: { value: '2000' } });
  const check = () => {
    expect(screen.getByLabelText('Daily calorie target')).toBe(calories);
    expect(calories).toHaveValue('2000');
    expect(screen.getByRole('button', { name: 'Save Goals' })).toBeEnabled();
  };
  await act(async () => pollApiResources(path => path.endsWith('/goals')));
  expect(reads).toBe(2);
  check();
  await act(async () => {
    if (source === 'default') next.reject(Object.assign(new Error('Offline'), { status: 500 }));
    else next.resolve({ parsed: [] });
  });
  expect(screen.getByRole('status')).toHaveTextContent(/refresh/);
  check();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
  expect(reads).toBe(3);
  check();
  await act(async () => retry.resolve({ parsed: goals }));
  expect(screen.queryByRole('status')).toBeNull();
  check();
  expect(completions('ConfigDocument').filter(c => c.waitType === 'refresh').map(c => c.outcome))
    .toEqual(['failed', 'loaded']);
});

it('discards the confirmed default and its edits on a coded refusal, including through retry', async () => {
  const { pollApiResources } = await import('#frontend/lib/hooks/useApiResource.js');
  let reads = 0;
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return { units: { mass: 'lb' } };
    if (path.endsWith('/program-state')) return { parsed: program };
    if (++reads === 2) throw Object.assign(new Error('Denied'), { body: { code: 'authorization_denied' } });
    throw missing;
  });
  mount();
  fireEvent.change(await screen.findByLabelText('Daily calorie target'), { target: { value: '2000' } });
  await act(async () => pollApiResources(path => path.endsWith('/goals')));
  expect(screen.queryByLabelText('Daily calorie target')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByLabelText('Daily calorie target')).toHaveValue('');
});

it('retires an edited default and a late refresh when changing members', async () => {
  const { pollApiResources } = await import('#frontend/lib/hooks/useApiResource.js');
  const old = Promise.withResolvers(), next = Promise.withResolvers();
  let reads = 0;
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/health/context')) return { units: { mass: 'lb' } };
    if (path.endsWith('/program-state')) return { parsed: program };
    if (path.includes('/second/')) return next.promise;
    if (++reads === 1) throw missing;
    return old.promise;
  });
  const editor = userId => <MantineProvider><HealthCoachConfigTab userId={userId} /></MantineProvider>;
  const view = render(editor('first'));
  fireEvent.change(await screen.findByLabelText('Daily calorie target'), { target: { value: '2000' } });
  await act(async () => pollApiResources(path => path.endsWith('/goals')));
  expect(reads).toBe(2);
  view.rerender(editor('second'));
  expect(screen.queryByLabelText('Daily calorie target')).toBeNull();
  await act(async () => old.resolve({ parsed: goals }));
  expect(screen.queryByLabelText('Daily calorie target')).toBeNull();
  await act(async () => next.resolve({ parsed: { nutrition: { daily_calories: 1800 } } }));
  expect(screen.getByLabelText('Daily calorie target')).toHaveValue('1800');
});

it('retires both drafts on the first same-member session commit despite a pending save and poll', async () => {
  const { pollApiResources } = await import('#frontend/lib/hooks/useApiResource.js');
  const save = Promise.withResolvers(), late = Promise.withResolvers();
  const nextGoals = Promise.withResolvers(), nextProgram = Promise.withResolvers();
  let switched = false, polling = false;
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (method === 'PUT') return save.promise;
    if (path.endsWith('/health/context')) return { units: { mass: switched ? 'kg' : 'lb' } };
    if (switched) return path.endsWith('/goals') ? nextGoals.promise : nextProgram.promise;
    if (polling) return late.promise;
    if (path.endsWith('/goals')) throw missing;
    return { parsed: program };
  });

  const commits = [];
  const observe = () => {
    if (switched) commits.push({
      editors: document.querySelectorAll('input').length,
      shapes: document.querySelectorAll('[aria-label="Loading configuration"]').length,
    });
  };
  render(<MantineProvider><Profiler id="config" onRender={observe}>
    <HealthCoachConfigTab userId="same" />
  </Profiler></MantineProvider>);
  fireEvent.change(await screen.findByLabelText('Daily calorie target'), { target: { value: '2100' } });
  fireEvent.change(screen.getByLabelText('Program ID'), { target: { value: 'private edit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Goals' }));
  const oldSave = screen.getByRole('button', { name: 'Save' });
  polling = true;
  await act(async () => pollApiResources(path => path.endsWith('/program-state')));
  expect(screen.getByLabelText('Program ID')).toHaveValue('private edit');
  act(() => {
    switched = true;
    changeResourceSession();
    // An already dispatched event can run before React commits the replacement.
    oldSave.click();
  });
  expect(commits[0]).toEqual({ editors: 0, shapes: 2 });
  expect(DaysideAPI.mock.calls.filter(([, , method]) => method === 'PUT')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
  await act(async () => nextProgram.resolve({ parsed: { program: { id: 'new' } } }));
  await act(async () => late.resolve({ parsed: program }));
  expect(screen.getByLabelText('Program ID')).toHaveValue('new');
  expect(screen.queryByLabelText('Daily calorie target')).toBeNull();
  await act(async () => nextGoals.resolve({ parsed: { nutrition: { daily_calories: 1900 } } }));
  await act(async () => save.reject(new Error('previous save failed')));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByLabelText('Daily calorie target')).toHaveValue('1900');
  expect(screen.getByLabelText('Weight target (kg)')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save Goals' })).toBeDisabled();
});
