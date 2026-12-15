import { pianoToolResponse } from './pianoPageTools.js';

/**
 * The tablet's Bluetooth, through the piano page tools of the DaysideStation
 * Android app (`bluetoothState`, `bluetoothCommand`). An accepted command must be
 * verified by a later state read.
 */
export function createBluetoothClient({ timeoutMs = 8000 } = {}) {
  async function request(action, body, { signal } = {}) {
    let timer;
    let cancel;
    const stopped = new Promise((_, reject) => {
      cancel = () => reject(new DOMException('Aborted', 'AbortError'));
      timer = setTimeout(() => reject(Object.assign(new Error('Bluetooth request timed out. Try again.'), { code: 'timeout' })), timeoutMs);
      signal?.addEventListener('abort', cancel, { once: true });
    });
    try {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const call = body === undefined
        ? pianoToolResponse('bluetoothState', [])
        : pianoToolResponse('bluetoothCommand', [action, body]);
      let response;
      try {
        response = await Promise.race([call, stopped]);
      } catch (error) {
        if (error?.code === 'timeout' || error?.name === 'AbortError') throw error;
        throw Object.assign(new Error('Couldn’t reach the tablet Bluetooth service.'), { code: 'unreachable' });
      }
      let result;
      try { result = await response.json(); } catch { throw new Error('Invalid Bluetooth response'); }
      if (!response.ok || result?.ok === false) {
        const error = new Error(result?.error || `Bluetooth request failed (${response.status})`);
        error.code = result?.code || 'request_failed';
        throw error;
      }
      if (result?.ok !== true || (body === undefined && (!result.adapter || !Array.isArray(result.devices)))) {
        throw new Error('Invalid Bluetooth response');
      }
      if (body !== undefined && result.accepted !== true) {
        throw Object.assign(new Error('Bluetooth command was not accepted.'), { code: 'not_accepted' });
      }
      return result;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }
  return {
    state: (options) => request('', undefined, options),
    command: (action, body = {}, options) => request(action, body, options),
  };
}
