import { expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { setToken } from '../../../../frontend/src/lib/auth.js';
import { useHealthRefresh } from './useHealthRefresh.js';

const refused = () => Object.assign(new Error('HTTP 401'), { status: 401 });
const answer = { items: [] };
const setup = first => {
  let renders = 0;
  const reload = vi.fn();
  const view = renderHook(({ make }) => {
    renders += 1;
    if (renders > 50) throw new Error('renders without end');
    return useHealthRefresh({ active: true, key: 'a', resource: make(), reload, poll: reload });
  }, { initialProps: { make: first } });
  return { ...view, reload, renders: () => renders };
};
const failing = () => ({ data: null, error: refused(), loading: false, revalidating: false });

it('the same refusal in a new Error each time changes nothing further', () => {
  const { result, rerender, renders } = setup(failing);
  expect(result.current).toEqual({ ready: false, signInNeeded: true });
  const settled = renders();
  expect(settled).toBeLessThanOrEqual(3);
  for (let i = 0; i < 5; i += 1) rerender({ make: failing });
  expect(renders()).toBe(settled + 5);
  expect(result.current.signInNeeded).toBe(true);
});

it('a second refusal after an answer counts again', () => {
  const { result, rerender } = setup(failing);
  rerender({ make: () => ({ data: null, error: null, loading: true, revalidating: false }) });
  expect(result.current.signInNeeded).toBe(true); // until there is an answer
  rerender({ make: () => ({ data: answer, error: null, loading: false, revalidating: false }) });
  expect(result.current).toEqual({ ready: true, signInNeeded: false });
  rerender({ make: () => ({ data: answer, error: refused(), loading: false, revalidating: false }) });
  expect(result.current).toEqual({ ready: false, signInNeeded: true });
});

it('the same answer in a new object each time changes nothing further', () => {
  const answered = () => ({ data: { items: [] }, error: null, loading: false, revalidating: false });
  const { result, rerender, renders } = setup(answered);
  expect(result.current).toEqual({ ready: true, signInNeeded: false });
  const settled = renders();
  expect(settled).toBeLessThanOrEqual(3);
  for (let i = 0; i < 5; i += 1) rerender({ make: answered });
  expect(renders()).toBe(settled + 5);
  expect(result.current.ready).toBe(true);
});

it('a sign-in asks once, and its answer counts once', () => {
  const { result, rerender, renders, reload } = setup(failing);
  act(() => setToken('signed-in'));
  expect(reload).toHaveBeenCalledTimes(1);
  rerender({ make: () => ({ data: null, error: null, loading: true, revalidating: false }) });
  const before = renders();
  rerender({ make: () => ({ data: answer, error: null, loading: false, revalidating: false }) });
  expect(result.current).toEqual({ ready: true, signInNeeded: false });
  expect(renders()).toBe(before + 2); // the answer itself and the one change it makes
  act(() => setToken('signed-in-again'));
  expect(reload).toHaveBeenCalledTimes(1);
  localStorage.removeItem('ds_token');
});
