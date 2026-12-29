/** A command only joins an explicitly replaceable display change. Ordered
 * controls have neither a join key nor a replacement group. */
export function admission(command, entries, last, now) {
  const { key, join, replace, urgent } = command;
  if (join) {
    const same = entries.find(entry => entry.join && entry.key === key);
    if (same) return { join: same };
    if (last?.key === key && now - last.at < 1500) return { previous: last.outcome };
  }
  if (urgent || entries[0]?.yields) return { cancel: entries };
  return { cancel: replace ? entries.slice(1).filter(entry => entry.replace === replace) : [] };
}

export function delivery(cue) {
  if (cue.kind === 'control') return { control: true, replace: cue.action === 'volume' ? 'volume' : null };
  return { urgent: cue.kind === 'stop' };
}
