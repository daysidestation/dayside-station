export function missingCards({ packet, beats = [], pendingCards = [] }) {
  if (!packet || packet.style === 'placement' || packet.closed) return [];
  const present = new Set([...beats, ...pendingCards].map((b) => b.id));
  return Array.from({ length: packet.count }, (_, i) => i + 1).filter(
    (n) =>
      !packet.omitted?.includes(n) &&
      ![...present].some(
        (id) => /^paper-a[0-9a-f]/.test(id) && id.slice(8) === packet.batch + n.toString(16).padStart(2, '0'),
      ),
  );
}
