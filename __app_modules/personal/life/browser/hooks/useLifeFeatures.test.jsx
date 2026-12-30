import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { lifeModules, moduleForPath, useLifePreferences } from './useLifeFeatures.js';

afterEach(() => localStorage.clear());

it('assigns every landing page and detail route to one switch, leaving Notes outside Life', () => {
  for (const page of lifeModules.filter(item => item.href)) {
    expect(moduleForPath(page.href)).toBe(page.id);
    expect(moduleForPath(page.href + '/')).toBe(page.id);
  }
  expect(moduleForPath('/life/log/2026-09-30')).toBe('timeline');
  expect(moduleForPath('/life/log/category/fitness')).toBe('timeline');
  expect(moduleForPath('/life/plan/goals/g123')).toBe('goals');
  expect(moduleForPath('/life/ceremony/cycle_retro')).toBe('ceremonies');
  expect(moduleForPath('/life/notes')).toBeUndefined();
  expect(moduleForPath('/life/log/unrecognized')).toBeUndefined();
});

it('isolates choices between accounts, never replacing a valid page with tools alone', () => {
  const { result, rerender } = renderHook(account => useLifePreferences(account), { initialProps: 'first' });
  act(() => result.current.save(['goals']));
  expect(result.current.home).toBe('/life/plan/goals');
  act(() => result.current.save(['search', 'capture', 'notes']));
  expect(result.current.home).toBe('/life/plan/goals');
  rerender('second');
  expect(result.current.home).toBe('/life/now');
  act(() => result.current.save(['photos']));
  rerender('first');
  expect(result.current.modules.map(item => item.id)).toEqual(['goals']);
});

it('does not restore a disabled integration from browser preferences or a corrupt choice', () => {
  localStorage.setItem('life.modules.v1.local', 'broken');
  const { result, rerender } = renderHook(off => useLifePreferences(null, off));
  expect(result.current.home).toBe('/life/now');
  act(() => result.current.save(['journal']));
  rerender([{ id: 'journalist' }, { id: 'notes' }, { id: 'triage' }]);
  expect(result.current.home).toBe('/life/now');
  for (const id of ['notes', 'journal', 'triage']) expect(result.current.allowed.map(item => item.id)).not.toContain(id);
  rerender([]);
  expect(result.current.home).toBe('/life/log/journal');
});

it('keeps action and retrospective bookmarks separate and carries forward only relevant preferences', () => {
  expect(moduleForPath('/life/now')).toBe('now');
  expect(moduleForPath('/life/now/triage')).toBe('triage');
  expect(moduleForPath('/life/lately')).toBe('lately');
  localStorage.setItem('life.modules.v1.reader', JSON.stringify(['lately', 'triage']));
  localStorage.setItem('life.modules.v1.writer', JSON.stringify(['journal']));
  const { result, rerender } = renderHook(account => useLifePreferences(account), { initialProps: 'reader' });
  expect(result.current.home).toBe('/life/now');
  act(() => result.current.save(['lately', 'triage']));
  rerender('writer');
  expect(result.current.home).toBe('/life/log/journal');
  rerender('reader');
  expect(result.current.home).toBe('/life/lately');
  expect(result.current.enabled('now')).toBe(false);
});
