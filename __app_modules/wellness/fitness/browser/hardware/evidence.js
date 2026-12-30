export const antRole = snapshot => snapshot?.roles.find(role => role.kind === 'ant-receiver' && role.expected > 0);

export function observation(previous, snapshot, now) {
  const { revision, ageMs } = snapshot;
  const at = now - ageMs;
  const boot = revision.slice(0, revision.lastIndexOf('.'));
  const sequence = Number(revision.slice(boot.length + 1));
  const retired = new Set(previous?.retired);
  if (retired.has(boot) || (previous?.boot === boot && sequence < previous.sequence)) return previous;
  if (previous && previous.boot !== boot) retired.add(previous.boot);
  const same = revision === previous?.snapshot.revision;
  const role = antRole(snapshot);
  const healthy = role?.state === 'ready' && role.usable === role.expected && ageMs < 30000;
  const warning = !role ? null : ageMs >= 30000 || role.state === 'unknown' ? 'Receivers not checked'
    : !role.usable ? 'No receiver working' : !healthy ? role.usable + ' of ' + role.expected + ' receivers working'
    : previous?.warning && (!previous.healthy || same || previous.boot !== boot) ? previous.warning : null;
  return { snapshot, boot, sequence, retired, healthy, warning, at: same ? Math.min(at, previous.at) : at };
}

export function tick(report, now, offline = false) {
  if (!report) return null;
  const age = Math.max(0, now - report.at);
  offline = offline || report.snapshot.offline || age >= 60000;
  const stale = offline || age >= 30000;
  const warning = !antRole(report.snapshot) ? null
    : offline ? 'Hardware not updating'
    : stale ? 'Receivers not checked' : report.warning;
  return { ...report, now, age, stale, offline, warning,
    suppressLoss: stale || antRole(report.snapshot)?.state === 'unknown' || antRole(report.snapshot)?.usable === 0,
    healthy: !stale && report.healthy };
}

// Display only. A strap can be heard while its beat counter has stopped advancing.
export function riderSignal(device, now, staleMs, suppressLoss) {
  if (!device) return null;
  const elapsed = now - device.lastSeen;
  if (elapsed >= staleMs) {
    const bluetooth = /^(bluetooth|ble)(?:$|[-_])/i.test(device.transport || device.profile || '');
    if (!bluetooth && suppressLoss) return { label: '' };
    return { label: 'No signal', seconds: Math.floor(elapsed / 1000) };
  }
  if (!(device.heartRate > 0) || now - (device.beatAdvancedAt ?? now) >= staleMs ||
      now - (device.lastHeartRateAt ?? now) >= staleMs) return { label: 'No reading' };
  return null;
}
