// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useCallPlace, useFullscreenView, useHasCallPlace } from './callPlaces.js';

it('shows the caller in the best place, and above a view that covers the menu and the sidebar', () => {
  const at = (type, kind) => renderHook(() => useCallPlace(type, { kind })).result;
  const float = at('card', 'float'), rail = at('card', 'rail'), main = at('main');
  const room = renderHook(() => useHasCallPlace('main')).result;
  expect([float.current, rail.current, main.current, room.current]).toEqual([false, true, true, true]);
  const game = renderHook(({ on }) => useFullscreenView(on), { initialProps: { on: true } });
  expect([float.current, rail.current, main.current, room.current]).toEqual([true, false, false, false]);
  game.rerender({ on: false });
  expect([float.current, rail.current, main.current, room.current]).toEqual([false, true, true, true]);
});
