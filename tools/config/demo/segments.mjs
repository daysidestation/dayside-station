/** Where each song starts and ends in the music box recordings: what Admin > Content > Segments edits. */
import fs from 'node:fs';
import path from 'node:path';
import { readContent } from './content.mjs';
import { round, writeYaml } from './household/files.mjs';
import { TRACKS, trackNotes } from './mediaTexts.mjs';
import { tuneBeats } from './tones.mjs';

const FOLDER = 'music/music-box';
const RECORDINGS = readContent('admin/segments');

/** Each song's start and end in seconds, in the order they play. The rest after a song belongs to neither. */
function songTimes(track) {
  let beat = 0;
  return Array.from({ length: track.rounds }, () => track.songs).flat().map((title) => {
    const notes = trackNotes({ songs: [title], rounds: 1 });
    const start = beat;
    beat += tuneBeats(notes);
    return [start, beat - notes.at(-1).beats].map((at) => round(at * 60 / track.bpm, 2));
  });
}

function filesFor({ recording, saved_as: name, rounds }) {
  const track = TRACKS.find(({ file }) => file === recording);
  const sure = rounds.flatMap(({ times }) => track.songs.map(() => (times === 'unset' ? null : times)));
  return {
    work: {
      title: track.title,
      groups: rounds.map(({ title }) => ({ title, segments: track.songs.map((song) => ({ name: song, kind: 'song' })) })),
    },
    times: {
      work: `music-box/${name}`,
      match: { contentId: `files:${recording}`, title: track.title },
      spans: songTimes(track).map((span, index) => (sure[index] ? span : null)),
      confidence: sure,
    },
  };
}

/** Written once: from then on the files belong to whoever edits them in Admin. */
export function seedSegments({ dataDir, dryRun = false }) {
  for (const recording of dryRun ? [] : RECORDINGS) {
    const { work, times } = filesFor(recording);
    for (const [tree, contents] of [['library', work], ['surround', times]]) {
      const file = path.join(dataDir, 'content', tree, FOLDER, `${recording.saved_as}.yml`);
      if (!fs.existsSync(file)) writeYaml(file, contents);
    }
  }
  return RECORDINGS.length;
}
