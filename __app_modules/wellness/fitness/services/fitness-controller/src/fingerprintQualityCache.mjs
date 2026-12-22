// Scoring every stored template against every other takes the reader box a few
// seconds (bozorth3 over all scans), and the fingerprint manager asks for it on
// every list load. The answer only changes when the store does, so keep the last
// one keyed by the store's contents (file names, sizes, mtimes) and recompute
// only when that key moves. `warm()` starts the recompute right after an enroll
// or delete so the manager's next list load finds it ready.

/**
 * @param {object} deps
 * @param {() => Promise<object>} deps.compute - runs the scorer; resolves { qualities } on success
 * @param {() => Promise<string>} deps.signature - a key that changes whenever the store does
 */
export function createQualityCache({ compute, signature }) {
  let cached = null; // { sig, value }
  let inflight = null; // { sig, promise }

  async function get() {
    const sig = await signature();
    if (cached && cached.sig === sig) return cached.value;
    if (inflight && inflight.sig === sig) return inflight.promise;
    const promise = Promise.resolve()
      .then(compute)
      .then((value) => {
        if (value?.qualities) cached = { sig, value };
        return value;
      })
      .finally(() => { if (inflight?.promise === promise) inflight = null; });
    inflight = { sig, promise };
    return promise;
  }

  function warm() {
    get().catch(() => {});
  }

  return { get, warm };
}

/** Key for a template store directory: every .tpl's name, size and mtime. */
export async function templateStoreSignature(dir, { readdir, stat }) {
  let names;
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith('.tpl')).sort();
  } catch (err) {
    if (err?.code === 'ENOENT') return 'empty';
    throw err;
  }
  const parts = await Promise.all(names.map(async (n) => {
    try {
      const s = await stat(`${dir}/${n}`);
      return `${n}:${s.size}:${s.mtimeMs}`;
    } catch {
      return `${n}:gone`;
    }
  }));
  return parts.join('|');
}
