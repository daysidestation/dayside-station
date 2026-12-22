const isMemo = e => e?.type === 'voice_memo' || e?.type === 'voice_memo_start';
const text = m => m?.transcript || m?.transcriptPreview;
const legacyKey = m => m?.timestamp != null && text(m) ? JSON.stringify([m.timestamp, text(m)]) : null;

export function discarded(decision) {
  return Boolean(decision?.deleted || decision?.replacedBy);
}

function reviewed(data, decision) {
  if (!decision?.kept) return data;
  const { reviewReason, reviewUntil, ...kept } = data;
  return kept;
}

// Keep the incoming event order. Only import missing memo events from disk,
// inserting them by timestamp without sorting unrelated client events.
export function reconcileMemoEvents(session, decisions = {}, previous = {}) {
  const events = [...(session.timeline?.events || [])];
  const summaries = [...(session.summary?.voiceMemos || [])];
  const key = e => e.data?.memoId || legacyKey({ ...e.data, timestamp: e.timestamp });
  const known = new Set(events.filter(isMemo).map(e => e.type + key(e)));
  for (const e of previous.timeline?.events || []) {
    if (!isMemo(e) || known.has(e.type + key(e))) continue;
    const index = events.findIndex(other => other?.timestamp > e.timestamp);
    events.splice(index < 0 ? events.length : index, 0, e);
  }

  const candidates = new Map();
  const contents = [];
  for (const e of events) {
    if (e?.type !== 'voice_memo') continue;
    const m = e.data || {};
    const signature = legacyKey({ ...m, timestamp: e.timestamp });
    if (signature) candidates.set(signature, candidates.has(signature) ? null : m.memoId);
    if (text(m)) contents.push(e);
  }
  const identify = m => m.memoId || candidates.get(legacyKey(m));
  const present = new Set(summaries.map(m => identify(m) || legacyKey(m)));
  for (const m of previous.summary?.voiceMemos || []) {
    if (!present.has(identify(m) || legacyKey(m))) summaries.push(m);
  }
  const seen = new Set();
  const voiceMemos = [];
  for (const m of summaries) {
    const id = identify(m);
    if (id && (discarded(decisions[id]) || seen.has(id))) continue;
    if (id) seen.add(id);
    voiceMemos.push(id ? reviewed({ ...m, memoId: id }, decisions[id]) : m);
  }
  // An append creates a summary and turns off history's timeline fallback.
  // Carry forward even captures predating IDs. Count equal legacy entries
  // without assigning an ambiguous timestamp/text pair to a specific ref.
  const unmatched = new Map();
  for (const m of voiceMemos) {
    if (m.memoId) continue;
    const signature = legacyKey(m);
    unmatched.set(signature, (unmatched.get(signature) || 0) + 1);
  }
  for (const e of contents) {
    const memoId = e.data.memoId;
    if (memoId) {
      if (seen.has(memoId) || discarded(decisions[memoId])) continue;
      seen.add(memoId);
    } else {
      const signature = legacyKey({ ...e.data, timestamp: e.timestamp });
      if (unmatched.get(signature)) {
        unmatched.set(signature, unmatched.get(signature) - 1);
        continue;
      }
    }
    const memo = reviewed({
      ...(memoId ? { memoId } : {}), timestamp: e.timestamp, transcript: text(e.data),
      durationSeconds: e.data.durationSeconds ?? e.data.duration_seconds ?? 0,
      ...(e.data.reviewReason ? { reviewReason: e.data.reviewReason } : {}),
    }, decisions[memoId]);
    const index = voiceMemos.findIndex(other => (other.timestamp ?? other.createdAt) > e.timestamp);
    voiceMemos.splice(index < 0 ? voiceMemos.length : index, 0, memo);
  }

  function filterEvents(list) {
    const used = new Set();
    return list.flatMap(e => {
      const id = e?.data?.memoId;
      if (!isMemo(e) || !id) return [e];
      if (discarded(decisions[id]) || used.has(e.type + id)) return [];
      used.add(e.type + id);
      return [{ ...e, data: reviewed(e.data, decisions[id]) }];
    });
  }
  const result = { ...session };
  if (session.metadata || Object.keys(decisions).length) {
    result.metadata = { ...session.metadata };
    delete result.metadata.memoDecisions;
    if (Object.keys(decisions).length) result.metadata.memoDecisions = decisions;
  }
  if (events.some(isMemo)) result.timeline = { ...session.timeline, events: filterEvents(events) };
  if (Array.isArray(session.events)) result.events = filterEvents(session.events);
  if (voiceMemos.length || session.summary?.voiceMemos) result.summary = { ...session.summary, voiceMemos };
  return result;
}
