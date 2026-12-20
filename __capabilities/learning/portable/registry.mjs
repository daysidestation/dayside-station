const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const localMedia = src => typeof src === 'string' && /^\/(?![/\\])/.test(src);
const media = ({ src, transcript }) => localMedia(src) && (transcript === undefined || typeof transcript === 'string');
const text = inputs => nonempty(inputs.text);

export const validChoiceOptions = ({ options }) =>
  Array.isArray(options) && options.length > 0 && options.every(option => typeof option === 'string');

export const modules = Object.freeze({
  'image@1': { fields: ['src', 'alt'], validate: ({ src, alt }) => localMedia(src) && typeof alt === 'string' && !!alt },
  'text@1': { fields: ['text'], validate: text },
  'choice@1': {
    fields: ['prompt', 'options'], input: 'select',
    validate: inputs => validChoiceOptions(inputs) && inputs.options.every(nonempty) && (inputs.prompt === undefined || nonempty(inputs.prompt)),
    validKey: (key, inputs) => Number.isInteger(key) && key >= 0 && key < (inputs?.options?.length ?? 0),
  },
  'reveal@1': { fields: ['text'], validate: text },
  'video@1': { fields: ['src', 'transcript'], validate: media, audio: true, fallbackField: 'transcript' },
  'audio@1': { fields: ['src', 'transcript'], validate: media, audio: true, fallbackField: 'transcript' },
  'paper@1': { fields: [], validate: () => true },
});

export function resolveModule(use, inputs = {}, registry = modules) {
  if (typeof use !== "string" || !Object.hasOwn(registry, use) || !inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return null;
  const descriptor = registry[use];
  return descriptor.validate(inputs) ? descriptor : null;
}
