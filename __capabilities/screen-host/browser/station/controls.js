const pendingPower = new Set();

function failure(error) {
  const status = error?.status;
  const result = status === 401 || status === 403 ? 'denied'
    : status === 409 ? 'busy' : status === 404 ? 'unsupported' : 'failed';
  return {
    ok: false, result, code: error?.body?.code ?? error?.code ?? result,
    error: error?.body?.error ?? error?.error ?? error?.message ?? null,
  };
}

export function bindControls({ deviceId, api, mix, canControl }) {
  const device = typeof deviceId === 'string' && deviceId.trim() && !deviceId.startsWith('browser:')
    && deviceId !== '.' && deviceId !== '..';
  const path = device && api ? `api/v1/device/${encodeURIComponent(deviceId)}` : null;
  let disposed = false;
  let capability = 'unsupported';
  let timer;
  let finish;
  const ready = new Promise(resolve => { finish = resolve; });
  const allowed = () => !disposed && canControl?.() === true;
  const canPower = () => allowed() && capability === 'ok';

  async function check(attempt) {
    if (!path || !allowed()) return finish();
    try {
      const info = await api(path);
      if (!allowed() || info?.ok === false || (info?.id != null && info.id !== deviceId)) {
        capability = 'denied';
      } else {
        capability = info?.capabilities?.deviceControl === true ? 'ok' : 'unsupported';
      }
    } catch (error) {
      if (!allowed()) return finish();
      capability = failure(error).result;
      if (capability === 'failed' && attempt < 5) {
        timer = setTimeout(() => check(attempt + 1), 5000 * (attempt + 1));
        return;
      }
    }
    finish();
  }
  check(0);

  async function requestPower(state) {
    if (!allowed() || capability === 'denied') return { ok: false, result: 'denied' };
    if (!path || (state !== 'on' && state !== 'off')) return { ok: false, result: 'unsupported' };
    if (pendingPower.has(deviceId)) return { ok: false, result: 'busy' };
    pendingPower.add(deviceId);
    try {
      const response = await api(`${path}/${state}`);
      return response?.ok === false ? failure(response) : { ok: true, result: 'ok' };
    } catch (error) {
      return failure(error);
    } finally {
      pendingPower.delete(deviceId);
    }
  }

  // The owner retains all gain, storage and lock policy. Read its live state
  // for each operation, including a mute change made by another controller.
  const ports = {
    async power(state) {
      if (!allowed()) return 'denied';
      if (capability !== 'ok') return capability;
      return (await requestPower(state)).result;
    },
    async setVolume(level) {
      if (!allowed()) return 'denied';
      if (!device || !mix?.setMaster) return 'unsupported';
      if (!Number.isFinite(level)) return 'failed';
      try {
        await mix.setMaster(Math.max(0, Math.min(1, level)));
        return 'ok';
      } catch { return 'failed'; }
    },
    async mute(value) {
      if (!allowed()) return 'denied';
      if (!device || !mix?.toggleMute || typeof mix.muted !== 'boolean') return 'unsupported';
      if (typeof value !== 'boolean') return 'failed';
      try {
        if (mix.muted !== value) await mix.toggleMute();
        return 'ok';
      } catch { return 'failed'; }
    },
  };

  return {
    ports, ready, canPower,
    // Only the session owner receives this port. An existing cast can end
    // before the offer check completes. The server still enforces /off.
    powerOff: () => requestPower('off'),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      finish();
    },
  };
}
