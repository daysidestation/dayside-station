import { PhoneResolver } from '../domain/services/PhoneResolver.mjs';

const PRINTABLE_TYPES = new Set(['album', 'book', 'audiobook', 'collection', 'playlist', 'show', 'season', 'movie', 'episode', 'track']);
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const PLEX_ID = /^plex:\d+$/;
const DEFAULT_GRIDS = {
  featured: { cols: 2, rows: 3, aspect: 1.7, gap: 12 },
  dense: { cols: 3, rows: 24, aspect: 6, gap: 5 },
  grouped: { cols: 1, rows: 24, aspect: 17, gap: 4 },
};

function selectReader(phone, sheetId) {
  const readers = Object.entries(phone?.locations || {}).filter(([, reader]) => (
    reader.catalog?.enabled === true && reader.catalog.sheet_id === sheetId
  ));
  if (readers.length > 1) throw new Error(`Several phone readers declare listening book "${sheetId}"`);
  return readers[0] ?? null;
}

function sheetSpec(reader) {
  const { catalog } = reader;
  return {
    title: catalog.title ?? 'Listening book',
    blocks: [{
      id: 'guide', title: 'How to listen', source: 'phone.guide', grid: { cols: 1, rows: 24 },
      cell: { kind: 'dial-number', style: 'guide', aspect: 25, gap_pt: 2 },
    }, ...catalog.sections.map((section) => {
      const grid = DEFAULT_GRIDS[section.style];
      const cols = section.columns ?? grid.cols;
      const aspect = section.style === 'grouped' && cols > 1 ? 10 : grid.aspect;
      return {
        id: section.id, title: section.title, source: 'phone.catalog', divider: true,
        start_new_page: section.start_new_page,
        grid: { cols, rows: section.rows ?? grid.rows },
        cell: { kind: 'dial-number', style: section.style, aspect, gap_pt: grid.gap, show: section.show },
      };
    })],
  };
}

function uniqueCodes(phone, reader) {
  return [...new Set([...Object.keys(reader.overrides ?? {}), ...Object.keys(phone.codes ?? {})])]
    .sort(collator.compare);
}

function isPlayablePlexIntent(intent) {
  return intent?.action === 'play' && PLEX_ID.test(intent.content) && Boolean(intent.target);
}

function selectSectionEntries(section, onlyIds, approved, aliases, resolve) {
  const onlyAliases = section.alias_codes && new Set(section.alias_codes.map(String));
  const labelFilter = section.print_labels && new Set(section.print_labels.map((label) => label.toLowerCase()));
  const itemTypes = section.expand_album_tracks ? ['track'] : section.item_types;
  const entries = [];
  for (const item of approved) {
    const id = item.ratingKey;
    if (onlyIds && !onlyIds.has(id)) continue;
    if (itemTypes && !itemTypes.includes(item.type)) continue;
    if (labelFilter && !item.labels?.some((label) => labelFilter.has(label.toLowerCase()))) continue;

    const listed = aliases.get(item.id) || [];
    const requested = onlyAliases ? listed.filter((alias) => onlyAliases.has(alias)) : null;
    if (item.type === 'track' && !onlyIds?.has(id) && !requested?.length) continue;
    if (requested) {
      for (const alias of requested) entries.push({ item, dial: alias });
      continue;
    }
    const raw = resolve(id);
    const dial = raw?.content === item.id ? id : listed[0];
    if (dial) entries.push({ item, dial });
  }
  return entries;
}

function commandLabel(command, presets) {
  switch (command.action) {
    case 'volume': return `${command.preset[0].toUpperCase()}${command.preset.slice(1)} volume (${presets[command.preset]}%)`;
    case 'next': return 'Next item';
    case 'previous': return 'Previous item';
    case 'seek-forward': return `Forward ${command.seconds} seconds`;
    case 'seek-back': return `Back ${command.seconds} seconds`;
    default: return command.action;
  }
}

function guide(reader, firstCode) {
  const prefix = reader.listen?.prefix ?? '';
  const speaker = reader.catalog.speaker_label || reader.target;
  const lines = [
    { label: 'Pick up the handset, dial the number in this book, then press #.' },
    { label: `Playback starts on ${speaker}.` },
    { label: 'Use the wall switch to turn the speaker on or off.' },
  ];
  if (firstCode) lines.splice(1, 0, { code: `${firstCode}#`, label: 'Try this number' });
  if (prefix) lines.push({ label: `The reader prefix ${prefix} is already included in the printed numbers.` });
  const targets = reader.parameters?.[0]?.values || {};
  for (const [selector, target] of Object.entries(targets)) {
    const label = Object.hasOwn(reader.catalog.destination_labels ?? {}, target) ? reader.catalog.destination_labels[target] : target;
    lines.push({ code: `*${selector}`, label: `Before #, add this suffix to play on ${label}.` });
  }
  for (const [sequence, command] of Object.entries(reader.commands ?? {})) {
    lines.push({ code: `${prefix}${sequence}#`, label: commandLabel(command, reader.volume_presets) });
  }
  return lines;
}

/** Read-only configuration and providers for Printable Sheets. There is no dispatch port. */
export function createPhoneListeningBook({
  getPhoneRegistry, contentIdResolver, listCandidates, lookupItem, listTracks = async () => [], createGate, loadArtwork = async () => null, logger = {},
}) {
  function config(sheetId) {
    const selected = selectReader(getPhoneRegistry(), sheetId);
    return selected ? sheetSpec(selected[1]) : null;
  }

  async function build(sheetId) {
    const phone = getPhoneRegistry();
    const selected = selectReader(phone, sheetId);
    if (!selected) throw new Error(`unknown sheet "${sheetId}"`);
    const [location, reader] = selected;
    const resolve = (value) => {
      // A book lasts across times and users. Bindings that can change with
      // context cannot safely promise a fixed title for their number.
      const entry = reader.overrides?.[value] ?? phone.codes?.[value];
      if (entry?.when || entry?.variants?.length) return null;
      const intent = PhoneResolver.resolve({ location, value, registry: phone, contentIdResolver });
      return isPlayablePlexIntent(intent) ? intent : null;
    };

    const aliases = new Map();
    const candidateIds = new Set();
    const sectionIds = new Map();
    if (reader.media_policy) {
      if (reader.catalog.sections.some(({ include_ids, alias_codes }) => !include_ids && !alias_codes)) {
        for (const id of await listCandidates(reader.media_policy)) candidateIds.add(id);
      }
      for (const alias of uniqueCodes(phone, reader)) {
        const intent = resolve(alias);
        if (!intent || intent.phoneContentSource === 'direct') continue;
        if (!aliases.has(intent.content)) aliases.set(intent.content, []);
        aliases.get(intent.content).push(alias);
        candidateIds.add(intent.content);
      }
      for (const section of reader.catalog.sections) {
        if (!section.include_ids) continue;
        const ids = new Set();
        for (const id of section.include_ids.map(String)) {
          if (section.expand_album_tracks) {
            try {
              for (const track of await listTracks(id)) {
                if (/^\d+$/.test(String(track))) ids.add(String(track));
              }
            } catch {
              logger.debug?.('phone.catalog.album-unavailable', { id });
            }
          } else {
            ids.add(id);
          }
        }
        sectionIds.set(section.id, ids);
        for (const id of ids) candidateIds.add(`plex:${id}`);
      }
    }

    const gate = createGate();
    const approved = [];
    for (const id of candidateIds) {
      if (typeof id !== 'string' || !PLEX_ID.test(id)) continue;
      try {
        const item = await lookupItem(id);
        if (!item || item.source !== 'plex' || item.id !== id || item.playable === false || !PRINTABLE_TYPES.has(item.type)) continue;
        if ((await gate.decide(item, reader.media_policy)).effect === 'allow') approved.push(item);
      } catch {
        logger.debug?.('phone.catalog.item-unavailable', { id });
      }
    }
    approved.sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.ratingKey, b.ratingKey));
    const sections = new Map(reader.catalog.sections.map((section) => [section.id, selectSectionEntries(section, sectionIds.get(section.id), approved, aliases, resolve)]));
    return { reader, sections, artwork: new Map() };
  }

  function snapshot(sheetId, state) {
    if (!state) return build(sheetId);
    if (!state.has(build)) state.set(build, build(sheetId));
    return state.get(build);
  }

  function picture(book, item) {
    if (!book.artwork.has(item.id)) {
      book.artwork.set(item.id, Promise.resolve().then(() => loadArtwork(item)).catch(() => null));
    }
    return book.artwork.get(item.id);
  }

  async function sectionItems(_, { sheetId, blockId, state }) {
    const book = await snapshot(sheetId, state);
    const section = book.reader.catalog.sections.find(({ id }) => id === blockId);
    if (!section) throw new Error(`unknown phone catalog section "${blockId}"`);
    const prefix = book.reader.listen?.prefix ?? '';
    const artwork = section.show.artwork ?? section.style === 'featured';
    const sourceEntries = book.sections.get(blockId);
    const groupBy = section.group_by ?? (section.style === 'grouped' ? 'artist' : null);
    const groupLabel = (item) => item[groupBy] || 'Other selections';
    const albumKey = (item) => String(item.parentRatingKey ?? item.album ?? '');
    const keepAlbumsTogether = groupBy === 'album' || (section.album_gap_pt ?? 0) > 0;
    const entries = groupBy ? [...sourceEntries].sort(({ item: a }, { item: b }) => (
      collator.compare(groupLabel(a), groupLabel(b)) ||
      (groupBy === 'album' ? 0 : keepAlbumsTogether ? collator.compare(a.album || '', b.album || '') : 0) ||
      (keepAlbumsTogether ? collator.compare(albumKey(a), albumKey(b)) || (a.discIndex ?? 0) - (b.discIndex ?? 0) ||
        (a.trackIndex ?? 0) - (b.trackIndex ?? 0) : 0)
    )) : sourceEntries;
    const out = [];
    let lastGroup;
    let lastAlbum;
    for (const { item, dial } of entries) {
      const group = groupLabel(item);
      const album = albumKey(item);
      const newGroup = groupBy && group !== lastGroup;
      if (newGroup) {
        let cover = null;
        if (artwork) {
          const imageKey = groupBy === 'album' ? item.parentRatingKey
            : item.type === 'track' ? item.grandparentRatingKey : item.parentRatingKey;
          if (imageKey) cover = await picture(book, { id: `plex:${imageKey}`, ratingKey: String(imageKey) });
          cover ??= await picture(book, item);
        }
        out.push({ kind: 'group', label: group, cover,
          layout: { fullWidth: true, keepWithNext: true, keepTogether: groupBy === 'album', gapBeforePt: lastGroup ? 6 : 0 },
        });
        lastGroup = group;
      }
      const layout = !newGroup && lastAlbum !== undefined && album !== lastAlbum && section.album_gap_pt
        ? { gapBeforePt: section.album_gap_pt } : undefined;
      out.push({
        code: prefix + dial, label: item.title || `Plex ${item.ratingKey}`, artist: item.artist,
        album: item.album, cover: artwork && !groupBy ? await picture(book, item) : null,
        ...(layout ? { layout } : {}),
      });
      lastAlbum = album;
    }
    return out;
  }

  async function guideItems(_, { sheetId, state }) {
    const { reader, sections } = await snapshot(sheetId, state);
    const first = [...sections.values()].find((entries) => entries.length)?.[0];
    const firstCode = first ? (reader.listen?.prefix ?? '') + first.dial : null;
    return guide(reader, firstCode);
  }

  return { config, providers: { 'phone.catalog': sectionItems, 'phone.guide': guideItems } };
}
