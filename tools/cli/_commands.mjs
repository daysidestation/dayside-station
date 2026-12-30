// The dispatcher and the operator inventory read this same installed registry.
export const KNOWN_SUBCOMMANDS = Object.freeze(['system', 'ha', 'content', 'memory', 'finance', 'concierge', 'health', 'life', 'packs', 'connections', 'device']);

export function loadCommand(name) {
  if (!KNOWN_SUBCOMMANDS.includes(name)) throw new Error('Unknown subcommand');
  return import(`./commands/${name}.mjs`);
}
