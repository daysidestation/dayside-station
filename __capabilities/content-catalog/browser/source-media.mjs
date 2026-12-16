/**
 * The content sources whose items are audio, for a surface that must guess an
 * item's kind from its content id alone (a payload with no declared media
 * type). A declared `mediaType` always wins over this list.
 */
export const AUDIO_SOURCES = Object.freeze(['audio', 'music', 'podcast', 'audiobook', 'libby', 'hymn', 'primary', 'singalong']);

const AUDIO = new Set(AUDIO_SOURCES);

/** 'audio' when `source` (a content id's prefix, any case) is an audio source, else null. */
export function sourceMediaKind(source) {
  return AUDIO.has(String(source ?? '').toLowerCase()) ? 'audio' : null;
}
