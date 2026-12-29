// Compare relative names only. The returned ID always comes from the permitted catalog.
function parts(text) {
  const value = text.trim().replace(/^\.\//, '').toLowerCase();
  if (/[\\:%|\x00-\x1f]/.test(value)) return null;
  const segments = value.split('/');
  if (segments.some(s => !s || s === '.' || s === '..')) return null;
  const name = segments.pop();
  if (segments[0] === 'video') segments.shift();
  if (segments[0] === 'clips') segments.shift();
  const dot = name.lastIndexOf('.');
  return { folder: segments.join('/'), name, stem: dot > 0 ? name.slice(0, dot) : name, ext: dot > 0 ? name.slice(dot) : '' };
}

export function matchClips(text, authorizedClips, take = 50) {
  const query = parts(text ?? '');
  if (!query || take <= 0) return [];
  const seen = new Set();
  const groups = { exact: [], stem: [], suggestion: [] };
  for (const clip of authorizedClips) {
    const contentId = typeof clip === 'string' ? clip : clip.contentId ?? clip.id;
    if (!contentId?.startsWith('files:') || seen.has(contentId)) continue;
    const path = contentId.slice('files:'.length);
    const file = parts(path);
    if (!file || (query.folder && file.folder !== query.folder)) continue;
    if (query.ext && query.ext !== file.ext) continue;
    let match;
    if (query.name === file.name) match = 'exact';
    else if (query.stem === file.stem) match = 'stem';
    else if (query.stem + 's' === file.stem || file.stem + 's' === query.stem) match = 'suggestion';
    else continue;
    seen.add(contentId);
    groups[match].push({ contentId, title: path.split('/').pop(), match });
  }
  return [...groups.exact, ...groups.stem, ...groups.suggestion].slice(0, take);
}
