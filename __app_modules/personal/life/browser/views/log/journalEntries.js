export function entriesFrom(markdown) {
  return markdown.split(/^## /m).slice(1).map(section => {
    const [date, ...lines] = section.split('\n');
    return { date, entries: lines.join('\n').split(/^\* /m).map(line => line.trim()).filter(Boolean) };
  });
}
