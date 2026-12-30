/**
 * What a published session does not know. Installed phone apps, kiosks and older pages require
 * `config.volume` to be a number and drop the whole report without it, so an unread level keeps
 * a number for them beside `config.volumeKnown: false`. A position works the same way with
 * `positionKnown: false`: 0 stands in for it, and resuming from that would lose someone's place.
 * Read both through here, never the fields.
 */
export function reportedVolume(config) {
  return typeof config?.volume === 'number' && Number.isFinite(config.volume) && config.volumeKnown !== false
    ? config.volume : null;
}

/** The two config fields for a level that was read, or null for one that was not. */
export function volumeFields(level) {
  return level === null ? { volume: 50, volumeKnown: false } : { volume: level };
}

export function reportedPosition(snapshot) {
  return typeof snapshot?.position === 'number' && Number.isFinite(snapshot.position) && snapshot.positionKnown !== false
    ? snapshot.position : null;
}

/** The snapshot fields for a position in seconds, or null for one that was not read. */
export function positionFields(seconds) {
  return seconds === null ? { position: 0, positionKnown: false } : { position: seconds };
}
