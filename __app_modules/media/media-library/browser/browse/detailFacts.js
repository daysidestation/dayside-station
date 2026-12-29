// The facts beside an item's details (2026-12-25): what the file offers and
// who made it, each as a label and a value. Only what the info says; a fact
// it does not carry has no row.
const listOf = (value) => (Array.isArray(value) ? value : []);

const LAYOUTS = [[/^7\.1/, '7.1'], [/^5\.1/, '5.1'], [/^stereo/i, 'stereo'], [/^mono/i, 'mono']];

function streamsOf(item) {
  const part = listOf(listOf(item?.metadata?.Media)[0]?.Part)[0];
  return listOf(part?.Stream);
}

const unique = (values) => values.filter((value, index) => value && values.indexOf(value) === index);

/** "Français 5.1", "English commentary". */
function audioName(stream) {
  const language = stream.language || stream.languageTag || null;
  if (!language) return null;
  if (/commentary/i.test(String(stream.title ?? ''))) return `${language} commentary`;
  const layout = LAYOUTS.find(([pattern]) => pattern.test(String(stream.audioChannelLayout ?? '')))?.[1];
  return layout ? `${language} ${layout}` : language;
}

/** "1080p", "4K", or null. */
function pictureOf(item) {
  const resolution = String(listOf(item?.metadata?.Media)[0]?.videoResolution ?? '').toLowerCase();
  if (!resolution) return null;
  if (resolution === '4k') return '4K';
  return /^\d+$/.test(resolution) ? `${resolution}p` : resolution.toUpperCase();
}

/** "Nov 6, 2026", or null. */
function addedOn(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * @returns {Array<{key: string, label: string, value: string}>}
 */
export function detailFacts(item) {
  if (!item) return [];
  const m = item.metadata ?? {};
  const streams = streamsOf(item);
  const audio = unique(streams.filter((s) => s.streamType === 2).map(audioName));
  const subtitles = unique(streams.filter((s) => s.streamType === 3).map((s) => s.language || s.languageTag || null));
  const score = Number(m.rating);
  const facts = [
    ['genre', listOf(m.genres).length > 1 ? 'Genres' : 'Genre', listOf(m.genres).slice(0, 3).join(', ')],
    ['rated', 'Rated', m.contentRating ? String(m.contentRating) : ''],
    ['audio', 'Audio', audio.slice(0, 4).join(', ')],
    ['subtitles', 'Subtitles', subtitles.slice(0, 6).join(', ')],
    ['picture', 'Picture', pictureOf(item) ?? ''],
    ['score', 'Score', Number.isFinite(score) && score > 0 ? `${score % 1 ? score.toFixed(1) : score} out of 10` : ''],
    ['studio', 'Studio', m.studio ? String(m.studio) : ''],
    ['collection', 'Collection', m.parentType === 'collection' && m.parentTitle ? String(m.parentTitle) : ''],
    ['added', 'Added', addedOn(m.addedAt) ?? ''],
  ];
  return facts.filter(([, , value]) => value).map(([key, label, value]) => ({ key, label, value }));
}

// The facts that say something without their label, in the order they are said.
const BRIEF = ['genre', 'rated', 'picture', 'score', 'studio'];

/**
 * One line for the folded facts (a phone): "1080p · 9.1 out of 10 · TS Productions".
 * Up to three values that need no label; none of those, the first fact with its label.
 */
export function briefFacts(facts) {
  const list = listOf(facts);
  const said = BRIEF.map((key) => list.find((fact) => fact.key === key)?.value).filter(Boolean).slice(0, 3);
  if (said.length) return said.join(' · ');
  return list[0] ? `${list[0].label} ${list[0].value}` : '';
}

/** What a collection's rows are called on its details page: "Seasons", "Episodes", "Tracks". */
export function contentsHeading(item, rows) {
  const types = new Set(listOf(rows).map((row) => String(row?.type ?? row?.metadata?.type ?? '').toLowerCase()));
  if (types.size === 1) {
    const [type] = types;
    const known = { season: 'Seasons', episode: 'Episodes', track: 'Tracks', album: 'Albums', movie: 'Films', show: 'Shows' }[type];
    if (known) return known;
  }
  const units = item?.terms?.units;
  return typeof units === 'string' && units && types.size <= 1 ? units.charAt(0).toUpperCase() + units.slice(1) : 'Inside';
}
