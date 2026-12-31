/**
 * Lays a copied text out in Markdown. Only this code writes the Markdown, from pieces of the text itself, so no word can be
 * added or changed. What a line *is* cannot be told by rule: that is asked elsewhere, as one small question for each line.
 */
export const KINDS = Object.freeze({
  heading: 'A title or section name that stands above the lines after it.',
  item: 'One entry of a list, such as an ingredient, a thing to do, a step or a product, next to other entries like it.',
  speaker: 'Only the name of a person, perhaps with a time, that says who wrote the lines after it.',
  text: 'A sentence or paragraph of running text, or anything else that stands by itself.',
  rest: 'The rest of a sentence that the line before it began and did not finish.',
});

const LONG = 240, PARAGRAPH = 60;
const BULLET = /^[•·▪◦‣–*-]\s+/, NUMBER = /^(\d{1,3})[.)]\s+/;
const STAMP = /^\W{0,3}(?:[\p{L}]+\.?,?\s+)?\d{1,2}[:.]\d\d(?:\s*[ap]\.?m\.?)?\W{0,3}$/iu;
const UNFINISHED = /[^.!?…:;]$/, WRAPPED = 40;
const MARKDOWN = /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||!\[|-{3,}$)/;

const escaped = text => text.replace(/[\\`*_[\]<>#|~]/g, '\\$&').replace(/^(\d+)([.)]\s)/, '$1\\$2').replace(/^([-+]\s)/, '\\$1');
const sentencesOf = text => text.split(/(?<=[.!?…]["'”’)]?)\s+/u);

/**
 * A messaging page says each message twice: for a screen reader with its sender and time, and as it is shown. Copied, that is
 * `Message from Ann, Hello, Monday, 7:25 PM. Hello`. Answers the parts between the repetitions, or null where there are not two.
 */
function messagesIn(text) {
  // Without two times of day there are no two messages, and a long text need not be compared with itself.
  if ((text.match(/\d:\d\d/g) ?? []).length < 2) return null;
  const words = [...text.matchAll(/[\p{L}\p{N}]+(?:[':.’][\p{L}\p{N}]+)*/gu)].map(({ 0: word, index }) => ({ word: word.toLowerCase(), from: index, to: index + word.length }));
  const parts = [];
  let done = 0;
  for (let shown = 1; shown < words.length; shown += 1) {
    if (!/[.\n]\s*[^\p{L}\p{N}]*$/u.test(text.slice(words[shown - 1].to, words[shown].from))) continue;
    let best = null;
    for (let said = Math.max(done, shown - 400); said < shown; said += 1) {
      let length = 0;
      while (said + length < shown && words[shown + length]?.word === words[said + length].word) length += 1;
      const stamp = shown - said - length;
      // Between them stands when it was sent, and nothing else.
      if (length && stamp > 0 && stamp <= 9 && /\d:\d\d/.test(text.slice(words[said + length].from, words[shown - 1].to)) && !(best?.length >= length)) best = { said, length };
    }
    if (!best) continue;
    const { said, length } = best, last = words[shown + length - 1].to, mark = /^[^\p{L}\p{N}\s]+/u.exec(text.slice(last))?.[0] ?? '';
    parts.push({ before: text.slice(done ? parts.at(-1).end : 0, words[said].from), words: text.slice(words[shown].from, last) + mark,
      when: text.slice(words[said + length].from, words[shown - 1].to), end: last + mark.length });
    done = shown + length;
    shown = done - 1;
  }
  return parts.length > 1 ? { parts, after: text.slice(parts.at(-1).end) } : null;
}

function chat({ parts, after }, escaped) {
  const TIME = /^.*\d:\d\d(?:\s*[ap]\.?m\.?)?/is;
  const lines = [];
  for (const { before, words, when } of parts) {
    // The name is what stands last. What comes before it is a message that is said once, or a time that is said again.
    const pieces = before.split(/\n+|(?<=[.!?])\s+/).map(piece => piece.trim()).filter(Boolean);
    const name = (pieces.pop() ?? '').replace(TIME, '').replace(/^[\s,•]+|[\s,:•]+$/g, '').replace(/^message from\s+/i, '');
    const kept = pieces.filter(piece => piece.replace(TIME, '').trim() || !TIME.test(piece)).join(' ');
    if (kept) lines.push(escaped(kept));
    lines.push(`${name ? `**${escaped(name)}** ` : ''}(${escaped(when)}): ${escaped(words.replace(/\s*\n\s*/g, ' '))}`);
  }
  const left = after.trim();
  return [...lines, ...(left && !/^.{0,12}\d:\d\d.{0,4}$/s.test(left) ? [escaped(left.replace(/\s*\n\s*/g, ' '))] : [])].join('\n\n');
}

/** Whether a text is messages that the page says twice. */
export const isChat = text => messagesIn(text) !== null;

/**
 * What there is to decide about a text: `{ markdown }` when it is nothing, else `{ lines, breaks }`. `lines` are asked for their
 * kind (KINDS), those in `asked`. `sentences` are those of the long lines; each in `breaks` is asked whether a new paragraph starts with it.
 * `written`: the text is Markdown already, so its own marks stay.
 */
export function readText(text, { written = false } = {}) {
  if (written && text.includes('```')) return { markdown: text };
  const messages = messagesIn(text);
  if (messages) return { markdown: chat(messages, written ? line => line : escaped) };
  const pieces = [];
  let apart = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line) { apart = true; continue; }
    const cells = raw.replace(/^\n+|\s+$/g, '').split('\t').map(cell => cell.trim());
    const piece = { line, apart };
    if (written && MARKDOWN.test(line)) piece.kind = 'written';
    else if (cells.length > 1) Object.assign(piece, { kind: 'row', cells });
    else if (BULLET.test(line)) Object.assign(piece, { kind: 'item', marked: true, line: line.replace(BULLET, '') });
    else if (NUMBER.test(line)) Object.assign(piece, { kind: 'item', marked: true, number: NUMBER.exec(line)[1], line: line.replace(NUMBER, '') });
    else if (STAMP.test(line)) piece.kind = 'stamp';
    else if (!apart && /^\p{Ll}/u.test(line) && pieces.length && !pieces.at(-1).marked && pieces.at(-1).line.length >= WRAPPED && UNFINISHED.test(pieces.at(-1).line)) piece.kind = 'rest';
    else if (line.length > LONG) { piece.kind = 'text'; piece.sentences = sentencesOf(line); }
    pieces.push(piece);
    apart = false;
  }
  const sentences = [], breaks = [];
  for (const piece of pieces) piece.sentences?.forEach((sentence, at) => { if (at) breaks.push(sentences.length); sentences.push(sentence); });
  return { pieces, written, lines: pieces.map(({ line }) => line), asked: pieces.flatMap(({ kind }, at) => (kind ? [] : [at])), sentences, breaks };
}

const table = rows => {
  const wide = Math.max(...rows.map(row => row.length));
  const line = cells => `| ${Array.from({ length: wide }, (_, at) => cells[at] ?? '').join(' | ')} |`;
  return [line(rows[0]), line(Array(wide).fill('---')), ...rows.slice(1).map(line)].join('\n');
};

/** The Markdown of a text that `readText` read. `kinds[at]` is what line `at` is; `starts[n]` whether a paragraph starts at `breaks[n]`. */
export function writeText({ pieces, written }, { kinds = {}, starts = [] } = {}) {
  const words = written ? line => line : escaped;
  const all = pieces.map((piece, at) => ({ ...piece, kind: piece.kind ?? kinds[at] ?? 'text' }));
  // One entry is no list, and nothing stands under a last heading.
  all.forEach((piece, at) => {
    if (pieces[at].kind) return;
    const beside = [all[at - 1], all[at + 1]].filter(other => other?.kind === 'item');
    if (piece.kind === 'item' && (!beside.length || beside.some(({ marked }) => marked))) piece.kind = 'text';
    if (piece.kind === 'heading' && (at === all.length - 1 || all[at + 1].kind === 'rest')) piece.kind = 'text';
    if (piece.kind === 'rest' && (!at || !['text', 'item', 'rest'].includes(all[at - 1].kind))) piece.kind = 'text';
  });
  const blocks = [];
  let asked = 0, last = null, before = null;
  for (const piece of all) {
    const { kind, line } = piece, open = blocks.at(-1);
    if (kind === 'rest') open.lines[open.lines.length - 1] += ` ${words(line)}`;
    else if (kind === 'row' && last === 'row') open.rows.push(piece.cells.map(words));
    else if (kind === 'row') blocks.push({ rows: [piece.cells.map(words)] });
    else if (kind === 'item' || kind === 'written') {
      const entry = kind === 'written' ? line : `${piece.number ? `${piece.number}.` : '-'} ${words(line)}`;
      if (last === kind && !(kind === 'written' && piece.apart) && Boolean(piece.number) === Boolean(before.number)) open.lines.push(entry); else blocks.push({ lines: [entry] });
    } else if (kind === 'heading') blocks.push({ lines: [`## ${words(line)}`] });
    // When it was said stands beside who said it.
    else if (kind === 'stamp' && last === 'speaker') open.lines[open.lines.length - 1] += ` (${words(line)})`;
    else if (kind === 'speaker') blocks.push({ lines: [`**${words(line)}**`] });
    else if (piece.sentences) {
      let paragraph = piece.sentences[0];
      for (const sentence of piece.sentences.slice(1)) {
        if (starts[asked] && paragraph.length >= PARAGRAPH) { blocks.push({ lines: [words(paragraph)] }); paragraph = sentence; } else paragraph += ` ${sentence}`;
        asked += 1;
      }
      blocks.push({ lines: [words(paragraph)] });
    } else if (last === 'text' && !piece.apart && line.length < 60 && open.lines.at(-1).length < 60) open.lines[open.lines.length - 1] += `  \n${words(line)}`;
    else blocks.push({ lines: [words(line)] });
    last = kind === 'rest' ? last : kind;
    before = piece;
  }
  return blocks.map(({ rows, lines }) => (rows ? table(rows) : lines.join('\n'))).join('\n\n');
}
