/**
 * How well a call's sound travels, read from the connection's own counters every few seconds.
 * `sample` answers what changed for the worse since the last one, or null; `summary` says how the whole call was.
 */
export const SAMPLE_MS = 10_000;
const POOR_LOSS = 5, POOR_RTT_MS = 400;
const round = (value, to = 1) => (Number.isFinite(value) ? Math.round(value / to) * to : null);

export function createCallQuality() {
  let last = null, was = 'good';
  const worst = { lossPct: 0, rttMs: 0, jitterMs: 0 };
  let samples = 0, poor = 0, heard = false, spoken = false, seen = 0, shown = 0;
  return {
    sample(report) {
      let received = null, rttMs = null, sending = null, pictures = 0, sent = 0;
      for (const row of report.values()) {
        if (row.type === 'inbound-rtp' && row.kind === 'audio') received = row;
        if (row.type === 'media-source' && row.kind === 'audio') sending = row;
        if (row.type === 'inbound-rtp' && row.kind === 'video') pictures += row.framesDecoded ?? 0;
        if (row.type === 'outbound-rtp' && row.kind === 'video') sent += row.framesSent ?? 0;
        if (row.type === 'candidate-pair' && row.nominated && Number.isFinite(row.currentRoundTripTime)) rttMs = row.currentRoundTripTime * 1000;
      }
      const now = { lost: received?.packetsLost ?? 0, packets: received?.packetsReceived ?? 0 };
      // A connection made again counts from zero.
      const before = last && now.packets >= last.packets ? last : { lost: 0, packets: 0 };
      last = now;
      const lost = Math.max(0, now.lost - before.lost), got = now.packets - before.packets;
      const lossPct = lost + got ? (100 * lost) / (lost + got) : 0;
      samples += 1;
      // Energy adds up over the call, so one look at the end is enough to tell silence from a voice.
      heard ||= (received?.totalAudioEnergy ?? 0) > 1e-4;
      spoken ||= (sending?.totalAudioEnergy ?? 0) > 1e-4;
      // Pictures decoded from the other end, and sent to it, by the connection that carried the most.
      seen = Math.max(seen, pictures); shown = Math.max(shown, sent);
      worst.lossPct = Math.max(worst.lossPct, lossPct);
      worst.rttMs = Math.max(worst.rttMs, rttMs ?? 0);
      worst.jitterMs = Math.max(worst.jitterMs, (received?.jitter ?? 0) * 1000);
      const is = got === 0 && samples > 1 ? 'nothing-received' : lossPct > POOR_LOSS ? 'loss' : rttMs > POOR_RTT_MS ? 'slow' : 'good';
      if (is !== 'good') poor += 1;
      const changed = is !== was;
      was = is;
      return changed ? { state: is, lossPct: round(lossPct, 0.1), rttMs: round(rttMs) } : null;
    },
    summary: () => ({ samples, poor, heard, spoken, picturesIn: seen, picturesOut: shown, worstLossPct: round(worst.lossPct, 0.1), worstRttMs: round(worst.rttMs), worstJitterMs: round(worst.jitterMs) }),
  };
}
