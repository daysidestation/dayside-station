const ATTRIBUTE_ORDER = [
  'divisions', 'key', 'time', 'staves', 'part-symbol', 'instruments',
  'clef', 'staff-details', 'transpose', 'measure-style',
];

const empty = (error) => ({ musicXml: null, originalMeasureIndices: [], inheritedTempoMap: [], error });
const directChildren = (element, name) => [...(element?.children ?? [])].filter((child) => child.localName === name);
const attributeKey = (element) => `${element.localName}:${element.getAttribute('number') ?? ''}`;

function effectiveAttributes(document, measures, start) {
  const state = new Map();
  for (const measure of measures.slice(0, start)) {
    for (const attributes of directChildren(measure, 'attributes')) {
      for (const child of attributes.children) state.set(attributeKey(child), child.cloneNode(true));
    }
  }
  if (!state.size) return null;
  const attributes = document.createElement('attributes');
  for (const name of ATTRIBUTE_ORDER) {
    for (const child of state.values()) if (child.localName === name) attributes.appendChild(child);
  }
  return attributes;
}

function effectiveTempo(measures, start) {
  let bpm = null;
  for (const measure of measures.slice(0, start)) {
    for (const sound of measure.getElementsByTagName('sound')) {
      const candidate = Number(sound.getAttribute('tempo'));
      if (Number.isFinite(candidate) && candidate > 0) bpm = candidate;
    }
  }
  return bpm;
}

function tempoDirection(document, bpm) {
  if (!bpm) return null;
  const direction = document.createElement('direction');
  const directionType = document.createElement('direction-type');
  const metronome = document.createElement('metronome');
  const beatUnit = document.createElement('beat-unit');
  const perMinute = document.createElement('per-minute');
  beatUnit.textContent = 'quarter';
  perMinute.textContent = String(bpm);
  metronome.append(beatUnit, perMinute);
  directionType.appendChild(metronome);
  const sound = document.createElement('sound');
  sound.setAttribute('tempo', String(bpm));
  direction.append(directionType, sound);
  return direction;
}

function removeForcedBreaks(measure) {
  for (const print of measure.getElementsByTagName('print')) {
    print.removeAttribute('new-system');
    print.removeAttribute('new-page');
  }
}

function addForcedSystemBreak(document, measure) {
  let print = directChildren(measure, 'print')[0];
  if (!print) {
    print = document.createElement('print');
    measure.insertBefore(print, measure.firstChild);
  }
  print.setAttribute('new-system', 'yes');
}

/** Build a self-contained MusicXML document for one inclusive canonical measure range. */
export function excerptMusicXml(musicXml, range, { systemBreakBefore = null } = {}) {
  if (typeof musicXml !== 'string' || !musicXml.trim()) return empty('invalid-xml');
  const document = new DOMParser().parseFromString(musicXml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) return empty('invalid-xml');

  const parts = [...document.getElementsByTagName('part')];
  if (!parts.length) return empty('invalid-xml');
  const firstMeasures = directChildren(parts[0], 'measure');
  const normalized = range == null ? { start: 0, end: firstMeasures.length - 1 } : range;
  if (!Number.isInteger(normalized.start) || !Number.isInteger(normalized.end)
    || normalized.start < 0 || normalized.end < normalized.start) return empty('passage-empty');
  const last = Math.min(normalized.end, firstMeasures.length - 1);
  const originalMeasureIndices = Array.from(
    { length: Math.max(0, last - normalized.start + 1) },
    (_, offset) => normalized.start + offset,
  );
  if (!originalMeasureIndices.length) return empty('passage-empty');

  let inheritedBpm = null;
  for (const part of parts) {
    const measures = directChildren(part, 'measure');
    const inherited = effectiveAttributes(document, measures, normalized.start);
    const bpm = effectiveTempo(measures, normalized.start);
    if (inheritedBpm == null && bpm != null) inheritedBpm = bpm;
    const selected = measures.slice(normalized.start, normalized.end + 1);
    for (const measure of measures) if (!selected.includes(measure)) measure.remove();
    if (!selected.length) continue;
    const first = selected[0];
    const direction = tempoDirection(document, bpm);
    if (direction) first.insertBefore(direction, first.firstChild);
    if (inherited) first.insertBefore(inherited, first.firstChild);
    for (const measure of selected) removeForcedBreaks(measure);
    if (Number.isInteger(systemBreakBefore) && systemBreakBefore > 0 && systemBreakBefore < selected.length) {
      addForcedSystemBreak(document, selected[systemBreakBefore]);
    }
  }

  return {
    musicXml: new XMLSerializer().serializeToString(document),
    originalMeasureIndices,
    inheritedTempoMap: inheritedBpm == null ? [] : [{ onsetQuarter: 0, bpm: inheritedBpm }],
    error: null,
  };
}

function staffCount(part) {
  const declared = Math.max(0, ...[...part.getElementsByTagName('staves')].map((node) => Number(node.textContent) || 0));
  const used = Math.max(0, ...[...part.querySelectorAll('note > staff')].map((node) => Number(node.textContent) || 0));
  return Math.max(1, declared, used);
}

function remapNumberedChildren(attributes, name, mapping) {
  for (const child of directChildren(attributes, name)) {
    const oldNumber = Number(child.getAttribute('number') || 1);
    if (!mapping.has(oldNumber)) child.remove();
    else child.setAttribute('number', String(mapping.get(oldNumber)));
  }
}

/** Remove unrequested score staves/parts before engraving, returning the original staff mapping. */
export function selectMusicXmlParts(musicXml, requestedParts) {
  if (!Array.isArray(requestedParts) || !requestedParts.length) {
    return { musicXml, originalStaffIndices: null, error: null };
  }
  const document = new DOMParser().parseFromString(musicXml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) {
    return { musicXml: null, originalStaffIndices: [], error: 'invalid-xml' };
  }
  const selectedCodes = new Set(requestedParts);
  const originalStaffIndices = [];
  let globalOffset = 0;

  for (const part of [...document.getElementsByTagName('part')]) {
    const count = staffCount(part);
    const selectedLocal = Array.from({ length: count }, (_, index) => index + 1)
      .filter((local) => selectedCodes.has(partIdForStaff(globalOffset + local - 1)));
    if (!selectedLocal.length) {
      const id = part.getAttribute('id');
      part.remove();
      for (const definition of [...document.getElementsByTagName('score-part')]) {
        if (definition.getAttribute('id') === id) definition.remove();
      }
      globalOffset += count;
      continue;
    }

    const mapping = new Map(selectedLocal.map((oldNumber, index) => [oldNumber, index + 1]));
    for (const local of selectedLocal) originalStaffIndices.push(globalOffset + local - 1);
    if (selectedLocal.length !== count) {
      for (const measure of directChildren(part, 'measure')) {
        for (const note of directChildren(measure, 'note')) {
          const oldNumber = Number(note.querySelector(':scope > staff')?.textContent || 1);
          if (!mapping.has(oldNumber)) note.remove();
          else {
            const staff = note.querySelector(':scope > staff');
            if (staff) staff.textContent = String(mapping.get(oldNumber));
          }
        }
        for (const direction of directChildren(measure, 'direction')) {
          const staff = direction.querySelector(':scope > staff');
          if (!staff) continue;
          const oldNumber = Number(staff.textContent || 1);
          if (!mapping.has(oldNumber)) direction.remove();
          else staff.textContent = String(mapping.get(oldNumber));
        }
        for (const attributes of directChildren(measure, 'attributes')) {
          for (const staves of directChildren(attributes, 'staves')) staves.textContent = String(selectedLocal.length);
          remapNumberedChildren(attributes, 'clef', mapping);
          remapNumberedChildren(attributes, 'staff-details', mapping);
        }
      }
    }
    globalOffset += count;
  }

  if (!document.getElementsByTagName('part').length) {
    return { musicXml: null, originalStaffIndices: [], error: 'parts-empty' };
  }
  return { musicXml: new XMLSerializer().serializeToString(document), originalStaffIndices, error: null };
}
import { partIdForStaff } from '../../../performance/partIdentity.js';

/**
 * THE PASSAGE'S FIRST NOTE, IN QUARTERS FROM THE EXCERPT'S START, ACROSS EVERY PART AND STAFF —
 * read before a step selects its hand, so a left-hand step can be counted in with the passage's
 * count (its pickup rest included), not one of its own. Rests, grace notes and chord members do
 * not advance or start anything; `backup`/`forward` move the voice clock. Null when nothing sounds.
 *
 * @param {string} musicXml an excerpt from `excerptMusicXml`
 * @returns {number|null}
 */
export function firstSoundingOnsetQuarter(musicXml) {
  if (typeof musicXml !== 'string' || !musicXml) return null;
  let document;
  try { document = new DOMParser().parseFromString(musicXml, 'application/xml'); } catch { return null; }
  if (!document || document.getElementsByTagName('parsererror').length) return null;
  const number = (element, name) => Number(directChildren(element, name)[0]?.textContent);
  let first = null;
  for (const part of document.getElementsByTagName('part')) {
    let divisions = 1;
    let barStart = 0;
    for (const measure of directChildren(part, 'measure')) {
      let clock = 0;
      let longest = 0;
      for (const node of [...measure.children]) {
        if (node.localName === 'attributes') {
          const d = number(node, 'divisions');
          if (d > 0) divisions = d;
        } else if (node.localName === 'backup') {
          clock -= number(node, 'duration') || 0;
        } else if (node.localName === 'forward') {
          clock += number(node, 'duration') || 0;
        } else if (node.localName === 'note') {
          if (directChildren(node, 'grace').length) continue;
          // A chord member sounds with the note before it: it neither starts earlier nor advances.
          if (directChildren(node, 'chord').length) continue;
          const duration = number(node, 'duration') || 0;
          if (!directChildren(node, 'rest').length) {
            const at = barStart + clock / divisions;
            if (first == null || at < first) first = at;
          }
          clock += duration;
        }
        longest = Math.max(longest, clock);
      }
      barStart += longest / divisions;
    }
  }
  return first;
}

// The steps a key signature alters, in the order it adds them.
const SHARP_STEPS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_STEPS = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
// What follows <accidental> in a <note>, in schema order: a new accidental goes before the first of these.
const AFTER_ACCIDENTAL = new Set(['time-modification', 'stem', 'notehead', 'notehead-text', 'staff', 'beam', 'notations', 'lyric', 'play', 'listen']);

const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** The key a reminded note is matched by: excerpt measure index, staff (0-based across parts), onset in its bar, pitch. */
export const remindedKey = (measure, staff, at, midi) => `${measure}|${staff}|${Math.round(at * 1000) / 1000}|${midi}`;

/**
 * ROOM FOR THE KEY REMINDER. Every note whose alteration comes from the key signature ALONE (an F sharp in G major,
 * with no accidental written and none needed in its bar) is written with its accidental (`<accidental>sharp`), the way
 * a courtesy accidental is written. The engraver then makes room for one before each of those notes exactly as it
 * would for a printed accidental, at the size it prints them; the passage hides that glyph and the reminder
 * (KeyAccidentalLayer) is drawn in its place. Pitches are not touched: only the spelling the engraver shows, so what
 * is asked and graded is the same note.
 *
 * A note that carries an accidental of its own is the score's: written in the document (any sharp, flat or natural),
 * or taken from an accidental written earlier in its bar, staff and octave (the F sharps after an F natural).
 * It is left as engraved, solid, and is not reminded. `reminded` lists the notes that were spelled for the reminder,
 * keyed by `remindedKey`, so the passage pulses those and no others.
 *
 * @param {string|null} musicXml
 * @param {number} keyFifths the key signature the reminder is for
 * @returns {{musicXml: string|null, reminded: Set<string>}} unreadable input comes back unchanged, with none reminded
 */
export function keyReminderSpelling(musicXml, keyFifths) {
  const reminded = new Set();
  const fifths = Math.trunc(Number(keyFifths));
  if (typeof musicXml !== 'string' || !musicXml || !Number.isFinite(fifths) || fifths === 0) return { musicXml, reminded };
  let document;
  try { document = new DOMParser().parseFromString(musicXml, 'application/xml'); } catch { return { musicXml, reminded }; }
  if (!document || document.getElementsByTagName('parsererror').length) return { musicXml, reminded };
  const steps = new Set(fifths > 0 ? SHARP_STEPS.slice(0, Math.min(fifths, 7)) : FLAT_STEPS.slice(0, Math.min(-fifths, 7)));
  const alter = fifths > 0 ? 1 : -1;
  const name = fifths > 0 ? 'sharp' : 'flat';
  const number = (element, tag) => Number(directChildren(element, tag)[0]?.textContent);
  let staffBase = 0;
  for (const part of document.getElementsByTagName('part')) {
    let divisions = 1;
    let staves = 1;
    directChildren(part, 'measure').forEach((measure, measureIndex) => {
      let clock = 0;
      let previousOnset = 0;
      // The pitches the bar has written an accidental on (or altered off the key), per staff and octave.
      const changed = new Map();
      for (const node of [...measure.children]) {
        if (node.localName === 'attributes') {
          if (number(node, 'divisions') > 0) divisions = number(node, 'divisions');
          if (number(node, 'staves') > 0) staves = number(node, 'staves');
        } else if (node.localName === 'backup') {
          clock -= number(node, 'duration') || 0;
        } else if (node.localName === 'forward') {
          clock += number(node, 'duration') || 0;
        } else if (node.localName === 'note') {
          const grace = directChildren(node, 'grace').length > 0;
          const chord = directChildren(node, 'chord').length > 0;
          const onset = chord ? previousOnset : clock;
          if (!chord && !grace) { previousOnset = clock; clock += number(node, 'duration') || 0; }
          const pitch = directChildren(node, 'pitch')[0];
          if (!pitch) continue;
          const step = directChildren(pitch, 'step')[0]?.textContent?.trim();
          const octave = number(pitch, 'octave');
          const written = Number(directChildren(pitch, 'alter')[0]?.textContent ?? 0);
          const staff = (number(node, 'staff') || 1) - 1;
          const slot = `${staff}|${step}${octave}`;
          const inKey = steps.has(step) ? alter : 0;
          // Once the bar has written an accidental on this pitch, its alteration is the bar's, not the key's alone.
          const touched = changed.has(slot);
          const own = directChildren(node, 'accidental').length > 0;
          if (written !== inKey || own) changed.set(slot, written);
          if (grace || own || touched || !steps.has(step) || written !== alter) continue;
          const accidental = document.createElementNS(node.namespaceURI, 'accidental');
          accidental.textContent = name;
          node.insertBefore(accidental, [...node.children].find((child) => AFTER_ACCIDENTAL.has(child.localName)) ?? null);
          const midi = 12 * (octave + 1) + STEP_PC[step] + written;
          reminded.add(remindedKey(measureIndex, staffBase + staff, onset / divisions, midi));
        }
      }
    });
    staffBase += staves;
  }
  return { musicXml: reminded.size ? new XMLSerializer().serializeToString(document) : musicXml, reminded };
}
