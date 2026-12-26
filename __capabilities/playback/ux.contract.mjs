// Portable policy. The caller supplies parsed YAML and facts about the target,
// never facts inferred from which buttons the view happened to render.
export function singleRepeatableItem({ currentItem, queue, config, state }, supportsRepeat) {
  if (!currentItem || currentItem.isLive || !supportsRepeat || config?.locked?.includes('repeat')) return false;
  if (!['playing', 'paused', 'buffering', 'stalled'].includes(state)) return false;
  const items = queue?.items ?? [];
  return items.length === 0 || (items.length === 1 && items[0].contentId === currentItem.contentId);
}

const conditions = { singleRepeatableItem };

export function playbackRequirements(contract, surface, target, snapshot, supportsRepeat) {
  if (!surface.targets.includes(target) || !contract.targets.includes(target)) {
    throw new Error(`Unregistered playback target: ${target}`);
  }
  if (typeof supportsRepeat !== 'boolean') throw new Error('Missing target repeat support');
  const required = {};
  for (const [name, rule] of Object.entries(contract.controls)) {
    const direct = rule.directOrMenu.includes(surface.profile);
    const delegated = rule.mayOpenSameSession.includes(surface.profile);
    if (direct === delegated || !contract.profiles.includes(surface.profile)) {
      throw new Error(`Missing or conflicting ${name} policy for ${surface.profile}`);
    }
    if (conditions[rule.when](snapshot, supportsRepeat)) {
      required[name] = { mayDelegate: delegated, enable: rule.enable, disable: rule.disable };
    }
  }
  return required;
}
