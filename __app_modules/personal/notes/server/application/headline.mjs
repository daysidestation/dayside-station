const LONGEST = 100;

/** The title in what a model answered: its first line without quotes or marks, or null for none. */
export function headline(answer) {
  const line = String(answer ?? '').split(/[\r\n]+/).map(one => one.trim()).find(Boolean) ?? '';
  const words = line.replace(/^(title:\s*)?["'“‘*#\s]+|["'”’*.\s]+$/gi, '').replace(/\s+/g, ' ');
  return !words || /^none$/i.test(words) ? null : Array.from(words).slice(0, LONGEST).join('');
}
