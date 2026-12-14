/**
 * Resolve a completed, unframed phone dial against the reader's rules.
 * A reserved dial matches an exact command. Content uses a reader override,
 * household alias, or opt-in direct Plex rating key in that order.
 *
 * Layer: DOMAIN service (2_domains/trigger/services). Stateless.
 * @module domains/trigger/services/PhoneResolver
 */
import { expandShorthand } from "./NfcResolver.mjs";
import { matches } from './BindingConditions.mjs';

const FIELDS = new Set(['action', 'target', 'content', 'note', 'when', 'variants']);

export function parsePhoneDial(value) {
  if (typeof value !== 'string' || !/^\d+(?:\*\d+)*$/.test(value)) return null;
  const [base, ...parameters] = value.split('*');
  return { base, parameters };
}

function resolveCommand(reader, location, value) {
  if (!Object.hasOwn(reader.commands || {}, value)) return null;
  const { action, preset, seconds } = reader.commands[value];
  const params = {};
  if (preset) params.level = reader.volume_presets[preset];
  if (seconds) params.seconds = seconds;
  return { target: reader.target, location, action, params, phoneCommand: true };
}

function chooseContentBinding(reader, sharedCodes, base) {
  if (Object.hasOwn(reader.overrides || {}, base)) return { entry: reader.overrides[base], source: 'reader' };
  if (Object.hasOwn(sharedCodes || {}, base)) return { entry: sharedCodes[base], source: 'shared' };
  if (reader.direct_dial && base.length <= 9) {
    return { entry: { [reader.direct_dial]: Number(base) }, source: 'direct' };
  }
  return null;
}

export class PhoneResolver {
  static resolve({ location, value, registry, contentIdResolver, ctx = {} }) {
    if (!Object.hasOwn(registry?.locations || {}, location)) return null;
    const reader = registry.locations[location];
    const dial = parsePhoneDial(value);
    if (!dial) return null;
    const { base, parameters } = dial;
    if (base === reader.command_base) return resolveCommand(reader, location, value);

    const values = reader.parameters?.[0]?.values || {};
    const [selector] = parameters;
    if (parameters.length > 1 || (selector && !Object.hasOwn(values, selector))) return null;

    const binding = chooseContentBinding(reader, registry.codes, base);
    if (!binding) return null;
    const { entry, source } = binding;
    const { when, variants, ...fields } = entry;
    const bindingContext = {
      userId: ctx.userId,
      minuteOfDay: ctx.minuteOfDay,
      weekday: ctx.weekday,
      targetState: () => ctx.targetStateOf?.(values[selector] ?? fields.target ?? reader.target),
    };
    if (!matches(when, bindingContext)) return { refused: 'CONDITION_NOT_MET', location };
    const variant = variants?.find((candidate) => matches(candidate.when, bindingContext));

    const merged = { ...reader.defaults, ...fields, ...variant?.fields };
    // Default playback options still apply to a direct dial. Its content comes
    // from the keypad even when a reader default supplies a named item.
    const shorthand = source === 'direct'
      ? expandShorthand(fields, contentIdResolver)
      : !merged.content && expandShorthand(merged, contentIdResolver);
    const content = source === 'direct' ? shorthand?.compound : merged.content || shorthand?.compound;
    if (!content) return null;

    const params = {};
    for (const [key, option] of Object.entries(merged)) {
      if (!FIELDS.has(key) && key !== shorthand?.key) params[key] = option;
    }
    return {
      action: merged.action ?? reader.action,
      target: values[selector] ?? merged.target ?? reader.target,
      location,
      content,
      params,
      phoneContentSource: source,
    };
  }
}

export default PhoneResolver;
