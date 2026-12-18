import { describe, expect, it } from 'vitest';
import { preludeFromScore } from './ScorePassage.jsx';

const note = (step, octave, staff = 1, extra = '') => `<note>${extra}<pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>4</duration><type>quarter</type><staff>${staff}</staff></note>`;
const bar = (n, body, attrs = '') => `<measure number="${n}">${attrs}${body}</measure>`;
const attrs = '<attributes><divisions>4</divisions><time><beats>2</beats><beat-type>4</beat-type></time><staves>2</staves></attributes>';
const xml = (bars) => `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${bars}</part></score-partwise>`;

const score = xml([
  bar(1, note('C', 4) + note('D', 4) + '<backup><duration>8</duration></backup>' + note('C', 3, 2) + note('G', 2, 2), attrs),
  bar(2, note('E', 4) + note('F', 4)),
  bar(3, note('G', 4) + note('A', 4)),
].join(''));

describe('preludeFromScore', () => {
  it('lists every sounding onset before the target bar, in order, both hands', () => {
    expect(preludeFromScore(score, 2)).toEqual([{ midis: [48, 60] }, { midis: [43, 62] }, { midis: [64] }, { midis: [65] }]);
  });

  it('keeps only the active parts', () => {
    expect(preludeFromScore(score, 2, ['rh']).flatMap((step) => step.midis)).toEqual([60, 62, 64, 65]);
  });

  it('has none for a passage that starts at the first bar, or a score it cannot read', () => {
    expect(preludeFromScore(score, 0)).toEqual([]);
    expect(preludeFromScore('<nope', 2)).toEqual([]);
  });
});
