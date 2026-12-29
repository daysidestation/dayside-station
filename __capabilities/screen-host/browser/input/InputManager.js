// frontend/src/screen-framework/input/InputManager.js
import { KeyboardAdapter } from './adapters/KeyboardAdapter.js';
import { NumpadAdapter } from './adapters/NumpadAdapter.js';
import { RemoteAdapter } from './adapters/RemoteAdapter.js';
import { acquireGamepadInputHost } from './adapters/GamepadAdapter.js';
import { TouchAdapter } from './adapters/TouchAdapter.js';

export function createInputManager(actionBus, inputConfig, acceptKey) {
  if (!actionBus || !inputConfig) {
    return { adapter: null, ready: Promise.resolve(), destroy() {} };
  }

  const type = inputConfig?.type;
  const keyboard_id = inputConfig?.keyboard_id;
  let adapter;

  switch (type) {
    case 'numpad':
      adapter = new NumpadAdapter(actionBus, { keyboardId: keyboard_id });
      break;
    case 'remote':
      adapter = new RemoteAdapter(actionBus, { keyboardId: keyboard_id });
      break;
    case 'gamepad':
      break;
    case 'touch':
      adapter = new TouchAdapter();
      break;
    case 'keyboard':
    default:
      adapter = new KeyboardAdapter(actionBus);
      break;
  }

  const controller = new AbortController();
  // Share a single hotplug listener alongside any configured primary input.
  const gamepadLease = acquireGamepadInputHost(actionBus, { gamepadIndex: inputConfig.gamepad_index ?? null });
  if (type === 'gamepad') adapter = gamepadLease.adapter;
  let ready;
  try {
    const options = { acceptKey, signal: controller.signal };
    ready = Promise.resolve(type === 'gamepad' ? undefined : adapter.attach(options));
  } catch (error) {
    gamepadLease.release();
    throw error;
  }

  return {
    adapter,
    ready,
    destroy() {
      if (controller.signal.aborted) return;
      controller.abort();
      if (type !== 'gamepad') adapter.destroy();
      gamepadLease.release();
    },
  };
}
