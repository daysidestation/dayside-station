/** Every address-bar and popup command the selected features brought */
export const commandsOf = features => features.flatMap(f => f.commands ?? []);
const usable = command => command.available !== false;

export const defaultCommand = (commands, code) =>
  commands.find(c => c.code === code && usable(c)) ?? commands.find(c => c.fallback && usable(c)) ?? commands.find(usable) ?? null;

/** `n fix the tap` is command n. Text without a known code goes to the default command. */
export function parse(input, commands, defaultCode) {
  const text = input.trim();
  const [, code, rest = ''] = text.match(/^(\S+)(?:\s+([\s\S]*))?$/) ?? [];
  const named = commands.find(c => c.code === code?.toLowerCase());
  return named ? { command: named, text: rest } : { command: defaultCommand(commands, defaultCode), text };
}

export function describe({ command, text }) {
  if (!command) return 'Nothing to run';
  const label = command.label + (usable(command) ? '' : ' (not available yet)');
  return text ? label + ': ' + text : label;
}

/** Answers false when the text went nowhere: none given, a placeholder command, or no station. */
export async function runCommand(parsed, context) {
  if (!parsed.text || !parsed.command || !usable(parsed.command)) return false;
  return await parsed.command.run(parsed.text, context) !== false;
}
