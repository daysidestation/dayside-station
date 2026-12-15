// @vitest-environment dayside-dom
import { describe, it, expect } from 'vitest';
import { stripLeftHand, scoreForHands } from './scoreHands.js';
import { parseMusicXml } from '../../../../../../../__capabilities/music-notation/browser/parseMusicXml.js';

const note = (step, octave, dur, staff, { chord = false, rest = false, type = 'quarter' } = {}) => `
      <note>${chord ? '<chord/>' : ''}${rest ? '<rest/>' : `<pitch><step>${step}</step><octave>${octave}</octave></pitch>`}
        <duration>${dur}</duration><voice>${staff === 2 ? 5 : 1}</voice><type>${type}</type><staff>${staff}</staff></note>`;

const grand = (measures, { staves = 2 } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">${measures.map((body, i) => `
    <measure number="${i + 1}">${i === 0 ? `
      <attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>${staves}</staves><clef number="1"><sign>G</sign><line>2</line></clef>${staves === 2 ? '<clef number="2"><sign>F</sign><line>4</line></clef>' : ''}</attributes>
      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>100</per-minute></metronome></direction-type><staff>1</staff><sound tempo="100"/></direction>
      <direction placement="below"><direction-type><dynamics><p/></dynamics></direction-type><staff>2</staff></direction>` : ''}${body}
    </measure>`).join('')}
  </part>
</score-partwise>`;

const rh = note('C', 5, 1, 1) + note('D', 5, 1, 1) + note('E', 5, 1, 1) + note('F', 5, 1, 1);
const lh = '<backup><duration>4</duration></backup>' + note('C', 3, 2, 2, { type: 'half' }) + note('E', 3, 1, 2) + note('G', 3, 1, 2, { chord: true }) + note('G', 2, 1, 2);

const staffNumbers = (xml) => [...new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('staff')].map((s) => s.textContent);

describe('stripLeftHand', () => {
  it('removes the bass staff and keeps every treble note in place', () => {
    const xml = grand([rh + lh, rh + lh]);
    const out = stripLeftHand(xml);
    expect(out.stripped).toBe(true);
    const parsed = parseMusicXml(out.xml);
    const notes = parsed.parts[0].measures.flatMap((m) => m.notes ?? []);
    const pitched = notes.filter((n) => n.midi != null);
    expect(pitched.length).toBe(8);
    expect(pitched.every((n) => n.staff === 1)).toBe(true);
    expect(pitched.map((n) => n.midi).slice(0, 4)).toEqual([72, 74, 76, 77]);
    expect(staffNumbers(out.xml).every((s) => s === '1')).toBe(true);
    expect(out.xml).toContain('<staves>1</staves>');
    expect(out.xml).not.toContain('clef number="2"');
    expect(out.xml).not.toContain('<dynamics>');
    expect(out.xml).toContain('per-minute'); // the tempo, on the top staff, survives
    expect(out.xml.startsWith('<?xml')).toBe(true);
    // The backup / forward pair the left hand left behind cancels out.
    expect(out.xml).not.toContain('<backup>');
    expect(out.xml).not.toContain('<forward>');
  });

  it('keeps later treble voices on time after a bass passage', () => {
    // RH voice 1, LH, then a second RH voice entering on beat 3 after a backup.
    const v2 = '<backup><duration>2</duration></backup>' + note('A', 4, 2, 1, { type: 'half' });
    const out = stripLeftHand(grand([rh + lh + v2]));
    const parsed = parseMusicXml(out.xml);
    const a4 = parsed.parts[0].measures[0].notes.find((n) => n.midi === 69);
    expect(a4.onset ?? a4.onsetQuarter ?? a4.beat).toBeDefined();
    const onset = a4.onsetQuarter ?? a4.onset;
    expect(onset).toBe(2);
  });

  it('keeps a treble note on its beat when the hand crosses into the bass staff', () => {
    // Voice 1 plays its first beat down on staff 2, then comes back up (Clair de Lune, m. 1).
    const crossed = note('C', 3, 1, 2) + note('C', 5, 1, 1) + note('D', 5, 2, 1, { type: 'half' });
    const out = stripLeftHand(grand([crossed]));
    expect(out.xml).not.toContain('xmlns="http://www.w3.org/1999/xhtml"');
    const notes = parseMusicXml(out.xml).parts[0].measures[0].notes.filter((n) => n.midi != null);
    expect(notes.map((n) => [n.midi, n.onsetQuarter])).toEqual([[72, 1], [74, 2]]);
  });

  it('treats an untagged chord note as being on its voice\'s staff', () => {
    const untagged = note('G', 3, 4, 2, { type: 'whole' }) + note('D', 4, 4, 2, { chord: true, type: 'whole' }).replace('<staff>2</staff>', '');
    const out = stripLeftHand(grand([rh + '<backup><duration>4</duration></backup>' + untagged]));
    const midis = parseMusicXml(out.xml).parts[0].measures[0].notes.filter((n) => n.midi != null).map((n) => n.midi);
    expect(midis).toEqual([72, 74, 76, 77]);
  });

  it('promotes a treble member of a chord headed in the bass', () => {
    const cross = note('C', 3, 4, 2, { type: 'whole' }) + note('E', 5, 4, 1, { chord: true, type: 'whole' });
    const out = stripLeftHand(grand([cross]));
    const doc = new DOMParser().parseFromString(out.xml, 'application/xml');
    const notes = [...doc.getElementsByTagName('note')];
    expect(notes).toHaveLength(1);
    expect(notes[0].getElementsByTagName('chord')).toHaveLength(0);
  });

  it('leaves a one-staff score, a bass-only tune and junk untouched', () => {
    const single = grand([rh], { staves: 1 });
    expect(stripLeftHand(single)).toEqual({ xml: single, stripped: false });
    const bassOnly = grand([note('C', 3, 4, 2, { type: 'whole' })]);
    expect(stripLeftHand(bassOnly).stripped).toBe(false);
    expect(stripLeftHand('not xml').stripped).toBe(false);
    expect(stripLeftHand('').stripped).toBe(false);
  });

  it('only strips for hands: right', () => {
    const xml = grand([rh + lh]);
    expect(scoreForHands(xml, 'both')).toEqual({ xml, stripped: false });
    expect(scoreForHands(xml, 'right').stripped).toBe(true);
  });
});
