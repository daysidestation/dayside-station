// Pure, DOM-free MusicXML → note-list parser for loop bricks. Runs identically
// in Node (manifest builder) and the browser (lazy audition load). The brick
// format is machine-generated and highly regular, so a targeted element scan is
// deterministic — this is NOT a general MusicXML parser.
//
// Output note shape matches useLoopLibrary.loadNotes / harmonicTimeline /
// loopScheduler: { ppq, timeSig:[beats,beatType], notes:[{ticks,durationTicks,midi}] }.

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Absolute MIDI number from a <pitch> block (C4 → 60). */
function pitchToMidi(step, octave, alter) {
  return (octave + 1) * 12 + LETTER_PC[step] + alter;
}

/** First integer value of <tag>…</tag> in a block, or null. */
function firstInt(block, tag) {
  const m = block.match(new RegExp(`<${tag}>(-?\\d+)</${tag}>`));
  return m ? parseInt(m[1], 10) : null;
}

// Only a single numeric meter and resolution at the start of a bar can
// be represented here. Reject mid-bar changes and additive meters.
function measureTiming(body) {
  const firstEvent = body.search(/<(note|backup|forward)\b/);
  const timing = new Map();
  for (const match of body.matchAll(/<(divisions|beats|beat-type)\b[^>]*>([^<]*)<\/\1>/g)) {
    const [, name, value] = match;
    if (firstEvent >= 0 && match.index > firstEvent) return null;
    if (timing.has(name) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) return null;
    timing.set(name, Number(value));
  }
  if (/<senza-misura\b/.test(body)) return null;
  return timing;
}

/**
 * Parse a loop brick or a passage of MusicXML into a flat, tempo-free note list in ticks.
 * @param {string} xml raw MusicXML text
 * @param {{start:number,end:number}} [passage] one-based inclusive bar range in one part
 * @returns {{ppq:number, timeSig:[number,number], notes:Array<{ticks:number,durationTicks:number,midi:number}>}|null}
 *   A missing measure or unsupported timing in a requested passage returns null.
 */
export function musicXmlToNotes(xml, passage) {
  if (passage && (!Number.isInteger(passage.start) || !Number.isInteger(passage.end)
    || passage.start < 1 || passage.start > passage.end)) return null;
  if (typeof xml !== 'string' || xml.length === 0) {
    return passage ? null : { ppq: 4, timeSig: [4, 4], notes: [] };
  }
  // Bricks use a single tick resolution. For score passages, carry timing
  // through preceding bars and normalize each selected bar to quarter notes.
  const initial = passage ? '' : xml;
  let divisions = firstInt(initial, 'divisions') || 4;
  let beats = firstInt(initial, 'beats') || 4;
  let beatType = firstInt(initial, 'beat-type') || 4;
  const ppq = passage ? 1 : divisions;
  let timeSig = [beats, beatType];
  let ordinal = 0;

  const notes = [];
  const openTies = new Map(); // midi → index in `notes` of an open tied note

  const measureRe = /<measure\b[^>]*>([\s\S]*?)<\/measure>/g;
  let measureStart = 0;
  let mm;
  while ((mm = measureRe.exec(xml)) !== null) {
    const body = mm[1];
    if (passage) {
      ordinal++;
      if (ordinal > passage.end) break;
      const timing = measureTiming(body);
      if (!timing) return null;
      divisions = timing.get('divisions') ?? divisions;
      beats = timing.get('beats') ?? beats;
      beatType = timing.get('beat-type') ?? beatType;
      if (ordinal < passage.start) continue;
      if (ordinal === passage.start) timeSig = [beats, beatType];
    }
    let cursor = 0;
    let prevStart = 0; // start tick of the last non-chord note (for <chord/>)

    const elemRe = /<(note|backup|forward)\b[^>]*>([\s\S]*?)<\/\1>/g;
    let em;
    while ((em = elemRe.exec(body)) !== null) {
      const tag = em[1];
      const block = em[2];
      const duration = firstInt(block, 'duration') || 0;

      if (tag === 'backup') { cursor -= duration; continue; }
      if (tag === 'forward') { cursor += duration; continue; }

      const isChord = /<chord\s*\/>/.test(block);
      const isRest = /<rest\s*\/?>/.test(block);
      const start = isChord ? prevStart : cursor;
      const ticks = measureStart + start * ppq / divisions;
      const durationTicks = duration * ppq / divisions;

      if (!isRest) {
        const stepM = block.match(/<step>([A-G])<\/step>/);
        const octM = block.match(/<octave>(-?\d+)<\/octave>/);
        if (stepM && octM) {
          const alter = firstInt(block, 'alter') || 0;
          const midi = pitchToMidi(stepM[1], parseInt(octM[1], 10), alter);
          const tieStop = /<tie type="stop"\s*\/>/.test(block);
          const tieStart = /<tie type="start"\s*\/>/.test(block);
          if (tieStop && openTies.has(midi)) {
            const idx = openTies.get(midi);
            notes[idx].durationTicks = ticks + durationTicks - notes[idx].ticks;
            if (!tieStart) openTies.delete(midi);
          } else {
            notes.push({ ticks, durationTicks, midi });
            if (tieStart) openTies.set(midi, notes.length - 1);
          }
        }
      }
      if (!isChord) { prevStart = start; cursor += duration; }
    }
    measureStart += ppq * (4 / beatType) * beats;
  }
  if (passage && ordinal < passage.end) return null;
  return { ppq, timeSig, notes };
}

/** Flatten a brick's <miscellaneous-field> elements into a name→value map. */
export function readBrickMeta(xml) {
  const meta = {};
  if (typeof xml !== 'string') return meta;
  const re = /<miscellaneous-field name="([^"]+)">([\s\S]*?)<\/miscellaneous-field>/g;
  let m;
  while ((m = re.exec(xml)) !== null) meta[m[1]] = m[2];
  return meta;
}

export default { musicXmlToNotes, readBrickMeta };
