/** What an empty search says: the words, and where it looked (one wording, dock and phone). */
export function nothingFound(words, { scope = null, pick = null } = {}) {
  if (!scope && pick) return `Nothing called “${words}” that ${pick.said} can take.`;
  return `Nothing for “${words}” in ${scope ?? 'the library'}`;
}
