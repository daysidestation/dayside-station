/**
 * What a published session does not know. Installed phone apps, kiosks and older pages require
 * `config.volume` to be a number and drop the whole report without it, so an unread level keeps
 * a number for them beside `config.volumeKnown: false`. Read a level through here, never the field.
 */
export function reportedVolume(config) {
  return typeof config?.volume === 'number' && Number.isFinite(config.volume) && config.volumeKnown !== false
    ? config.volume : null;
}

/** The two config fields for a level that was read, or null for one that was not. */
export function volumeFields(level) {
  return level === null ? { volume: 50, volumeKnown: false } : { volume: level };
}
