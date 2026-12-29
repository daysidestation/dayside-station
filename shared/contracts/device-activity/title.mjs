export const joinParts = parts => parts.filter(value => value != null && value !== '').join(' · ');
const renderers = {
  'call.session@1': (p,label) => joinParts([label,p.phase,p.audio && 'Audio' || null,p.video && 'Video' || null]),
  'scene.display@1': (p,label) => joinParts([label,p.paused ? 'Paused' : null]),
  'fitness.workout@1': p => {
    const n = p.riderCount ?? p.participants?.length;
    return joinParts(['Workout', p.exercise || (n == null ? null : n + (n === 1 ? ' rider' : ' riders'))]);
  },
  'media.playback@1': (p, label) => p.currentItem?.title || p.currentItem?.contentId || label,
  'piano.practice@1': p => joinParts([p.instrument, p.voice, p.exercise, p.performing ? 'Performing' : null]),
  'piano.studio@1': p => joinParts(['Studio', p.recording ? 'Recording' : null]),
  'game.session@1': p => p.title,
  'reading.session@1': (p, label) => p.title ?? label,
  'agenda.session@1': (p, label) => joinParts([label, p.step]),
  'art.display@1': (p, label) => joinParts([p.title ?? label, p.artist]),
  'media.slideshow@1': (p, label) => p.title ?? label,
};

/** What an activity is, in a few words. The pages, the monitor and the terminal all say it with these; the phone keeps the same list
 * (DeviceActivities.java), held to it by reader-cases.json. */
export function activityTitle(entry) {
  const render = renderers[entry.schema + '@' + entry.version];
  return render ? render(entry.payload, entry.label) : entry.label;
}
