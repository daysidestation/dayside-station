export function parseCard({ id, text, alt }, src) {
  const beat = { id, references: [] };
  const lines = [],
    options = [];
  let poll = false,
    key;
  for (const line of text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const ref = line.match(/^(?:reference\s*[:|]?\s*)?(SC|PX|WP)\b[\s:|]+(.+)/i);
    const answer = line.match(/^KEY\b[\s:|]*([A-Z])\s*$/i);
    const option = line.match(/^([A-Z])[.):|\s-]+(.+)/i);
    if (ref)
      beat.references.push({
        id: id + '-' + beat.references.length,
        code: ref[1].toUpperCase(),
        query: ref[2].trim(),
      });
    else if (answer) {
      if (key !== undefined) throw Error('Keep only one private KEY line');
      key = answer[1].toUpperCase().charCodeAt(0) - 65;
    } else if (/\bKEY\b/i.test(line)) throw Error('Correct the private KEY line before importing');
    else if (/^POLL\b/i.test(line)) {
      poll = true;
      lines.push(line.replace(/^POLL\b[\s:|]*/i, ''));
    } else if (poll && option) {
      if (option[1].toUpperCase().charCodeAt(0) !== 65 + options.length)
        throw Error('List options in order starting at A');
      options.push(option[2].trim());
    } else lines.push(line);
  }
  const content = lines.join('\n').trim();
  if (poll) {
    if (!content || options.length < 2 || (key !== undefined && key >= options.length))
      throw Error('Check question, options and private key');
    return {
      ...beat,
      use: 'choice@1',
      response: 'each',
      with: { prompt: content, options },
      answerKey: key,
    };
  }
  if (key !== undefined) throw Error('Add POLL and lettered choices or remove the key');
  if (src) {
    if (!alt?.trim()) throw Error('Describe the drawing for the audience');
    return { ...beat, use: 'image@1', with: { src, alt } };
  }
  if (!content) throw Error('Add a transcription or select artwork');
  return { ...beat, use: 'text@1', with: { text: content } };
}

export function insertCard(beats, card, index, mode, src) {
  const old = beats.find((b) => b.id === card.id);
  if (old && mode !== 'move' && mode !== 'replace') throw Error('Duplicate marked card');
  const next = beats.filter((b) => b.id !== card.id);
  const replacing = old && mode === 'replace';
  const slide = old && !replacing ? old : parseCard(card, src);
  if (replacing && old.narration) slide.narration = old.narration;
  if(index==null && !old && /^paper-a/.test(card.id)) {
    const after=next.findIndex(b=>b.id.slice(0,20)===card.id.slice(0,20) && b.id>card.id);
    if(after>=0)index=after;
  }
  next.splice(index ?? (replacing ? beats.indexOf(old) : next.length), 0, slide);
  return next;
}
