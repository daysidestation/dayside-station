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

  async function writeMaster(change) {
    // Domain apps own their mounted device mix independently of power.
    if (disposed || (canControl ? !allowed() : !mix?.domain || !device)) return 'denied';
    if (!device || !mix?.apply || mix.deviceId !== deviceId) return 'unsupported';
    if (!change) return 'failed';
    try {
      const ack = await mix.apply({ channel: 'master', ...change }, 'local-touch');
      if (ack?.ok) return 'ok';
      if (ack?.code === 'UNSUPPORTED') return 'unsupported';
      return ack?.code === 'MIX_LOCKED' ? 'denied' : 'failed';
    } catch { return 'failed'; }
  }

  const ports = {
    async power(state) {
      if (!allowed()) return 'denied';
      if (capability !== 'ok') return capability;
      return (await requestPower(state)).result;
    },
    setVolume(level) {
      return writeMaster(Number.isFinite(level) ? { level: Math.round(Math.max(0, Math.min(1, level)) * 100) } : null);
    },
    mute(muted) {
      return writeMaster(typeof muted === 'boolean' ? { muted } : null);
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
