export function decide(needs, checks, available) {
  if (!checks.valid) return 'invalid';
  const permissions = [checks.access, checks.supervised, checks.room];
  if (!checks.enabled || permissions.includes(false)) return 'denied';
  if (permissions.some(value => value !== true)) return 'pending';
  return needs.requires.every(name => available.includes(name)) ? 'ready' : 'unavailable';
}

export function select(needs, bindings) {
  const entries = [...needs.requires, ...needs.optional]
    .filter(name => Object.hasOwn(bindings, name))
    .map(name => [name, bindings[name]]);
  return Object.freeze(Object.fromEntries(entries));
}
