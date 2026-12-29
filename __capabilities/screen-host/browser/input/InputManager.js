import { KeyboardAdapter } from './adapters/KeyboardAdapter.js';
import { NumpadAdapter } from './adapters/NumpadAdapter.js';
import { RemoteAdapter } from './adapters/RemoteAdapter.js';
import { acquireGamepadInputHost } from './adapters/GamepadAdapter.js';
import { TouchAdapter } from './adapters/TouchAdapter.js';

export function createInputManager(actionBus, inputConfig, acceptKey) {
  const types = new Set(inputConfig?.types ?? [inputConfig?.type]);
  if (!actionBus || !inputConfig || !types.size) {
    return { adapter: null, ready: Promise.resolve(), isHealthy: () => false, destroy() {} };
  }

  // These devices all send keydown. Use one keymap and one listener, with
  // explicit bindings ahead of built-in navigation on mixed stations.
  const adapters = [];
  const selector = { keyboardId: inputConfig.keyboard_id };
  const navigation = types.has('remote') ? 'remote' : types.has('keyboard') ? 'keyboard' : undefined;
  if (types.has('numpad')) adapters.push(new NumpadAdapter(actionBus, selector));
  else if (types.has('remote')) adapters.push(new RemoteAdapter(actionBus, selector));
  else if (types.has('keyboard')) adapters.push(new KeyboardAdapter(actionBus));

  // Native controls own clicks. Station gestures use a single Pointer Events
  // path across all pointer classes, even when more than one is declared.
  if (types.has('touch') || types.has('mouse') || types.has('pointer')) adapters.push(new TouchAdapter());
  if (!adapters.length && !types.has('gamepad')) adapters.push(new KeyboardAdapter(actionBus));

  const controller = new AbortController();
  const lease = acquireGamepadInputHost(actionBus, { gamepadIndex: inputConfig.gamepad_index ?? null });
  function destroy() {
    if (controller.signal.aborted) return;
    controller.abort();
    for (const adapter of adapters) adapter.destroy();
    lease.release();
  }

  try {
    const options = { acceptKey, navigation, signal: controller.signal };
    const ready = Promise.all(adapters.map(adapter => adapter.attach(options)));
    return {
      adapter: adapters[0] ?? lease.adapter,
      ready,
      isHealthy: () => !controller.signal.aborted && adapters.every(adapter => adapter.isHealthy?.() ?? true),
      destroy,
    };
  } catch (error) {
    destroy();
    throw error;
  }
}
