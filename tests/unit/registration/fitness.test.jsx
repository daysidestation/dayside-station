// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { getModule, getModuleManifest } from '../../../__app_modules/wellness/fitness/browser/index.js';
import { getWidgetRegistry } from '../../../__capabilities/screen-host/browser/public.mjs';
import { getApp } from '../../../frontend/src/lib/appRegistry.js';
import { capabilities } from '../../../shared/registration/generated/catalog.mjs';
import { installWidgets } from '../../../frontend/src/composition/generated/widgets.mjs';
import { WidgetRegistry } from '../../../frontend/src/lib/widgets/WidgetRegistry.js';

it('keeps old game IDs and layout keys', () => {
  expect(getModule('cycle_game')).toBeDefined()
  expect(getModule('cycle_game')).toBe(getModule('fitness:cycle-game'))
  expect(getModuleManifest('cycle_game').id).toBe('cycle_game')
  expect(getWidgetRegistry().get('fitness:weight')).toBeDefined()
  expect(getApp('weekly-review').label).toBe('Weekly Review')
})

it('restricts generated game launches to Fitness', () => {
  expect(capabilities['fitness:cycle-game']?.launch.modes).toEqual(['fitness']);
  expect(getApp('fitness:cycle-game')).toBeNull();
});

it('installs isolated groups once and preserves gated game components', async () => {
  const registry = new WidgetRegistry();
  const register = vi.spyOn(registry, 'register');
  installWidgets(registry, 'fitness');
  installWidgets(registry, 'fitness');
  expect(register).toHaveBeenCalledTimes(30);
  expect(registry.has('weekly-review')).toBe(false);
  expect(registry.get('fitness:reflex-ball').name).toBe('SundayGatedGame');
  expect(registry.get('fitness:cycle-game')).toBe(getModule('cycle-game'));
  expect(registry.getMeta('fitness:cycle-game')).toBe(getModuleManifest('cycle_game'));
  installWidgets(registry, 'builtin');
  const count = register.mock.calls.length;
  installWidgets(registry, 'builtin');
  expect(register).toHaveBeenCalledTimes(count);
  expect(registry.get('weekly-review')).toBe((await getApp('weekly-review').component()).default);
});

it('keeps the legacy bank alias separate from the standalone Bank', () => {
  expect(getModule('bank')).toBe(getModule('fitness:bank'));
  expect(getApp('bank').param).toEqual({name:'person'});
  expect(getApp('fitness:bank')).toBeNull();
});

it('declares host services and dashboard inputs', () => {
  expect(capabilities['fitness:cycle-game'].launch.requires).toEqual(['workout']);
  expect(capabilities['fitness:upnext'].widget).toMatchObject({requires:['playback'], inputs:['dashboard']});
  expect(capabilities['weekly-review']).toMatchObject({
    launch: {key:'weekly-review'}, widget: {key:'weekly-review'},
  });
});
