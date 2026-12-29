import { SheetMusicScoreReader } from '../adapters/SheetMusicScoreReader.mjs';
import { instructionScores, pianoInstruction } from '../application/PianoInstruction.mjs';

export function createPianoInstruction(deps) {
  const { mediaBasePath } = deps;
  const pianoScoreReader = deps.pianoScoreReader ?? (mediaBasePath && new SheetMusicScoreReader({ mediaDir: mediaBasePath }));
  const scores = instructionScores({ ...deps, pianoScoreReader });
  const activities = new Map(['piano.exercise', 'piano.passage'].map(provider =>
    [provider, pianoInstruction({ ...deps, scores, provider })]));
  return { scores, activities };
}
