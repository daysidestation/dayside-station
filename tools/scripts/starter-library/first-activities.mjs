const topics = ['cover', 'games', 'household', 'money', 'personal'];
const fields = ['title', 'text', 'description'];

export function activityPages(source) {
  if (!Array.isArray(source) || source.length !== topics.length) {
    throw new Error('Expected five activity pages');
  }
  return topics.map((topic, position) => {
    const index = position + 1;
    const page = source[position];
    if (page?.topic !== topic) throw new Error(`Expected ${topic} on page ${index}`);
    for (const key of Object.keys(page)) {
      if (key !== 'topic' && !fields.includes(key)) throw new Error(`Unexpected ${key} on page ${index}`);
    }
    for (const field of fields) {
      const value = page[field];
      if (typeof value !== 'string' || !value.trim() || /[<>@]|\w+:\/\/|www\.|mailto:|javascript:/i.test(value)) {
        throw new Error(`Expected plain ${field} on page ${index}`);
      }
    }
    const { title, text, description } = page;
    if (description.trim() === text.trim() || description.trim() === title.trim()) {
      throw new Error(`Expected a separate visual description on page ${index}`);
    }
    return { index, topic, title, text, description };
  });
}
