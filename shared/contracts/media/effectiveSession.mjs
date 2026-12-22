// Only explicit item windows change clocks. Chapters and content IDs never do.
const positive = value => Number.isFinite(value) && value > 0;
const text = value => typeof value === 'string' && value.trim();
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function recordingDuration(item) {
  if (Number.isFinite(item.source?.positionSeconds)) return item.source.durationSeconds;
  const catalog = item.contentTimeline?.expectedEndSeconds ?? item.clipSource?.duration;
  if (Number.isFinite(catalog)) return catalog;
  // Legacy videoRules entries carry the indexed excerpt's length in
  // duration. Without catalog information the recording length is unknown.
  const { index, total, start, end } = item.segment ?? {};
  if (Number.isInteger(index) && index >= 0 && Number.isInteger(total) && index < total
      && item.duration === end - start) return undefined;
  return item.duration;
}

export function itemWindow(item) {
  const timeline = item?.contentTimeline;
  const { start, end } = item?.segment ?? {
    start: timeline?.clipStartSeconds, end: timeline?.clipEndSeconds,
  };
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;
  const duration = recordingDuration(item);
  if (Number.isFinite(duration) && end > duration) return null;
  return { start, end };
}

export function toSourceSeconds(item, seconds) {
  const bounds = itemWindow(item);
  return bounds ? clamp(bounds.start + seconds, bounds.start, bounds.end) : seconds;
}

// Absolute requests use effective seconds. Relative requests start from the
// live renderer, avoiding drift since the most recent published observation.
export function rendererSeek(item, seconds, nativePosition) {
  const bounds = itemWindow(item);
  if (!bounds) return nativePosition === undefined ? seconds : nativePosition + seconds;
  const { rendererStartSeconds, contentStartSeconds } = item.contentTimeline ?? {};
  const offset = Number.isFinite(rendererStartSeconds) && Number.isFinite(contentStartSeconds)
    ? contentStartSeconds - rendererStartSeconds : 0;
  const relative = nativePosition === undefined ? 0 : nativePosition + offset - bounds.start;
  return Math.max(0, toSourceSeconds(item, relative + seconds) - offset);
}

function successors({queue, config, controls}) {
  const {items, currentIndex, executionOrder} = queue ?? {};
  const current = items?.[currentIndex];
  if (!current) return [];
  if (config?.repeat === 'one') return [current];
  if (controls?.stopAfterCurrent || controls?.sleepTimer?.mode === 'atEnd') return [];
  let future;
  if (Array.isArray(executionOrder)) {
    if (executionOrder[0] !== current.queueItemId) return [];
    const byId = new Map(items.map(item => [item.queueItemId, item]));
    future = [];
    for (let i = 1; i < executionOrder.length; i++) {
      const visit = byId.get(executionOrder[i]);
      if (!visit) return future;
      future.push(visit);
    }
  } else {
    const rest = items.slice(currentIndex + 1);
    future = rest.filter(item => item.priority === 'upNext');
    if (!config?.shuffle) future.push(...rest.filter(item => item.priority !== 'upNext'));
  }
  if ((config?.repeat === 'all' || controls?.endOfQueue === 'repeat')
      && (Array.isArray(executionOrder) || items.length === 1 || !config?.shuffle)) future.push(...items);
  return future;
}

function preview(item) {
  const {contentId, queueItemId, title, thumbnail} = item;
  return {contentId, ...(queueItemId && {queueItemId}), ...(text(title) && {title}), ...(text(thumbnail) && {thumbnail})};
}

function projectItem(item, bounds, positionSeconds) {
  const { start, end } = bounds;
  const { description, clipSource, ...rest } = item;
  const original = clipSource ?? item;
  const source = { contentId: original.contentId, positionSeconds };
  const duration = recordingDuration(item);
  if (positive(duration)) source.durationSeconds = duration;
  for (const key of ['title','artist','album','description']) {
    if (text(original[key])) source[key] = original[key];
  }
  if (text(original.thumbnail)) source.art = original.thumbnail;
  const segment = { ...item.segment, start, end };
  return { ...rest, source, segment, duration:end - start,
    ...(text(segment.title) && {title:segment.title}),
    ...(text(segment.description) && {description:segment.description}) };
}

// Both transports omit unset fields and keep guests anonymous.
function publicSession(raw) {
  if (!raw) return raw;
  const out = {...raw};
  if (out.filter == null) delete out.filter;
  if (out.audience == null) delete out.audience;
  else if (out.audience.people?.some(person => person?.guest && 'name' in person)) {
    out.audience = {...out.audience, people:out.audience.people.map(person => {
      if (!person.guest) return person;
      const { name, ...guest } = person;
      return guest;
    })};
  }
  return out;
}

// Legacy playback transports and seekAbs use recording seconds, including
// when the selected input was already projected for an activity reader.
export function legacySnapshot(raw) {
  return publicSession(sourceSession(raw));
}

// The owner capture remains absolute for recovery, persistence and moves.
// This projection is serializable and safe to apply again on activity reads.
export function effectiveSession(raw) {
  const out = publicSession(raw);
  if (!out) return out;
  let item = raw.currentItem;
  if (!item) return out;
  // Older bridges published the window only in the queue. Match the
  // occurrence if known and never infer bounds from the content id.
  const entry = raw.queue?.items?.[raw.queue.currentIndex];
  const occurrence = item.queueItemId ?? raw.meta?.playbackOwner?.queueItemId;
  if (!item.segment && entry?.segment && entry.contentId === item.contentId
      && (!occurrence || occurrence === entry.queueItemId)) {
    item = { ...item, segment:entry.segment, title:entry.title ?? item.title,
      queueItemId:entry.queueItemId, clipSource:entry.clipSource };
  }
  const bounds = itemWindow(item);
  if (bounds && !Number.isFinite(item.source?.positionSeconds)) {
    out.currentItem = projectItem(item, bounds, raw.position);
    out.position = clamp(raw.position - bounds.start, 0, bounds.end - bounds.start);
  }
  delete out.remainingSeconds;
  delete out.etaSeconds;
  if (positive(out.currentItem.duration) && !item.isLive) {
    out.remainingSeconds = Math.max(0, out.currentItem.duration - out.position);
    if (raw.state === 'playing' && positive(raw.config?.playbackRate)) {
      out.etaSeconds = out.remainingSeconds / raw.config.playbackRate;
    }
  }
  delete out.upNext;
  delete out.nextFeatured;
  const future = successors(raw);
  if (future[0]) out.upNext = preview(future[0]);
  const featured = future.find(entry => entry.queueRole !== 'break');
  if (featured) out.nextFeatured = preview(featured);
  return out;
}

export function playbackContexts(snapshot) {
  const item = snapshot.currentItem;
  const result = [];
  const add = (schema,payload) => result.push({schema,version:1,payload});
  if (item?.segment && Number.isFinite(item.source?.positionSeconds)) {
    add('source',item.source);
    const {start,end,description} = item.segment;
    add('segment',{startSeconds:start,endSeconds:end,...(text(item.title) && {title:item.title}),
      ...(text(description) && {description})});
  }
  if (text(item?.showId)) add('episode',{showId:item.showId,...(text(item.seasonId) && {seasonId:item.seasonId}),
    ...(Number.isSafeInteger(item.series?.episode) && item.series.episode > 0 && {episode:item.series.episode})});
  if (snapshot.audience) add('audience',{people:snapshot.audience.people});
  return result;
}

// Fleet moves may advance position since publication. Invert the current
// effective spot instead of reusing the older absolute observation.
export function sourceSession(snapshot) {
  const item = snapshot?.currentItem;
  if (!Number.isFinite(item?.source?.positionSeconds) || !itemWindow(item)) return snapshot;
  const { source, duration, ...currentItem } = item;
  const { positionSeconds, durationSeconds, art, ...recording } = source;
  currentItem.clipSource = { ...recording, thumbnail: art, duration: durationSeconds };
  if (positive(durationSeconds)) currentItem.duration = durationSeconds;
  const { remainingSeconds, etaSeconds, upNext, nextFeatured, ...owner } = snapshot;
  return { ...owner, currentItem, position: toSourceSeconds(item, snapshot.position) };
}
