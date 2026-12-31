import { changeStage, WAYS } from '../../portable/stageLedger.mjs';

const text = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit;
const volume = value => Number.isFinite(value) && value >= 0 && value <= 100;
const reject = code => ({ ok: false, code });

function readReport(body) {
  const { number, app, way, places, canShell, levels, answered, camera, mic, cameraFailed, voice } = body ?? {};
  if (!Number.isSafeInteger(number) || number < 0 || (app !== null && !text(app, 100)) || !WAYS.includes(way)) return null;
  const { main, compact } = places ?? {};
  if (![main, compact, canShell, answered, camera, mic, cameraFailed, voice].every(value => typeof value === 'boolean')) return null;
  if (!Array.isArray(levels) || levels.length > 8) return null;
  const sources = [];
  for (const level of levels) {
    const { id, label, value } = level ?? {};
    if (!text(id, 100) || !text(label, 300) || !volume(value) || sources.some(source => source.id === id)) return null;
    sources.push({ id, label, value });
  }
  return { number, app, way, places: { main, compact }, canShell, levels: sources, answered, camera, mic, cameraFailed, voice };
}

/** Only the authenticated record supplies the sender. Direct replies bypass topic publication. */
export function callMessages(lease, record, type, body, oversized, moveId) {
  const { callId, attemptId, topic } = lease;
  const { role, peerId } = record;
  const end = role === 'phone' ? 'caller' : 'called';
  const echoMove = type === 'stage.change' && (body?.do === 'place' || oversized)
    && text(moveId, 64) && /^[A-Za-z0-9_-]+$/.test(moveId);
  const stageNow = () => ({
    topic, callId, attemptId, type: 'stage.now', payload: lease.stage,
    ...(echoMove && { moveId }),
  });
  const relay = payload => ({ ok: true, message: { topic, callId, attemptId, role, peerId, type, payload } });

  if (oversized) {
    return { ...reject('MESSAGE_TOO_LARGE'), ...(type === 'stage.change' && { reply: stageNow() }) };
  }

  switch (type) {
    case 'stage.read':
      return { ok: true, reply: stageNow() };
    case 'stage.change': {
      const result = changeStage(lease.stage, end, body);
      if (!result.ok) return { ...result, reply: stageNow() };
      if (body.do === 'open') {
        const { opening } = result.stage.item;
        if (lease.openings.has(opening)) return { ...reject('ALREADY_OPEN'), reply: stageNow() };
        lease.openings.add(opening);
      }
      lease.stage = result.stage;
      return { ok: true, message: stageNow() };
    }
    case 'report': {
      if (end !== 'called') return reject('NOT_YOURS');
      const report = readReport(body);
      if (!report) return reject('INVALID_REPORT');
      if (lease.report && report.number <= lease.report.number) return reject('STALE_REPORT');
      lease.report = report;
      return relay(report);
    }
    case 'level.set': {
      if (end !== 'caller') return reject('NOT_YOURS');
      const { id, value } = body ?? {};
      if (!volume(value) || !lease.report?.levels.some(source => source.id === id)) return reject('INVALID_LEVEL');
      return relay({ id, value });
    }
    default:
      return reject('UNEXPECTED_SIGNAL');
  }
}
