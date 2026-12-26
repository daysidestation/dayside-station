// Portable policy. The caller supplies parsed YAML and facts about the target,
// never facts inferred from which buttons the view happened to render.
export function singleRepeatableItem({ currentItem, queue, config, state }, supportsRepeat) {
  if (!currentItem || currentItem.isLive || !supportsRepeat || config?.locked?.includes('repeat')) return false;
  if (!['playing', 'paused', 'buffering', 'stalled'].includes(state)) return false;
  const items = queue?.items ?? [];
  return items.length === 0 || (items.length === 1 && items[0].contentId === currentItem.contentId);
}

// Audio is a format. The published kind distinguishes music from spoken audio.
export function isMusicPlayback(snapshot) {
  const item = snapshot?.currentItem;
  const row = snapshot?.queue?.items?.[snapshot.queue.currentIndex];
  const entry = row?.contentId === item?.contentId ? row : null;
  const kind = item?.terms?.kind ?? entry?.terms?.kind;
  if (kind) return kind === 'music';
  const type = item?.type ?? entry?.type ?? item?.metadata?.type;
  if (['podcast', 'book', 'audiobook', 'episode'].includes(type)) return false;
  return [type, item?.mediaType, item?.format].some(value => ['music', 'song', 'track', 'album'].includes(value))
    || Boolean(item?.artist || item?.album || entry?.artist || entry?.album);
}

export function adjustableNonMusic(snapshot) {
  return Boolean(snapshot?.currentItem && !snapshot.currentItem.isLive &&
    !snapshot.config?.locked?.includes('rate') && !isMusicPlayback(snapshot));
}

export function multipleItems(snapshot) {
  return (snapshot?.queue?.items?.length ?? 0) > 1;
}

const conditions = {
  seekable: (snapshot, support) => support.seek && !!snapshot.currentItem && !snapshot.currentItem.isLive,
  singleRepeatableItem: (snapshot, support) => singleRepeatableItem(snapshot, support.repeat),
  adjustableNonMusic: (snapshot, support) => support.rate && adjustableNonMusic(snapshot),
  multipleItems: (snapshot, support) => support.queue && multipleItems(snapshot),
  editableQueue: (snapshot, support) => support.queue && support.queueEdit &&
    multipleItems(snapshot) && !snapshot.config?.locked?.includes('queueEdit'),
};

export function playbackRequirements(contract, surface, target, snapshot, support) {
  if (!surface.targets.includes(target) || !contract.targets.includes(target)) {
    throw new Error(`Unregistered playback target: ${target}`);
  }
  for (const key of ['repeat', 'rate', 'queue', 'queueEdit', 'seek']) {
    if (typeof support?.[key] !== 'boolean') throw new Error(`Missing target ${key} support`);
  }
  const policy = surface.policy && contract.policies[surface.policy];
  if (surface.policy && !policy) throw new Error(`Unknown playback policy: ${surface.policy}`);
  const required = {};
  for (const [name, rule] of Object.entries(contract.controls)) {
    const direct = rule.directOrMenu.includes(surface.profile);
    const delegated = rule.mayOpenSameSession.includes(surface.profile);
    if (direct === delegated || !contract.profiles.includes(surface.profile)) {
      throw new Error(`Missing or conflicting ${name} policy for ${surface.profile}`);
    }
    if (policy?.optional?.includes(name)) continue;
    const permission = policy?.permission?.[name];
    if (permission && support.permissions?.[permission] !== true) continue;
    if (conditions[rule.when](snapshot, support)) {
      const { when, directOrMenu, mayOpenSameSession, ...obligation } = rule;
      required[name] = { mayDelegate: delegated, ...obligation };
      if (policy?.via?.[name]) required[name].via = policy.via[name];
    }
  }
  return required;
}
