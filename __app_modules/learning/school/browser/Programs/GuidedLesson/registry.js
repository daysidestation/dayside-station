import { korean } from './korean.jsx';
import { Typed, Choices, Construct, Picture, Listen, Paper } from './modules.jsx';
const options = ({ options }) =>
  Array.isArray(options) && options.length && options.every((o) => typeof o === 'string');
const any = () => true;
export const registry = {
  topics: { 'korean@1': korean },
  modules: {
    'typed@1': [Typed, any],
    'choice@1': [Choices, options],
    'pick@1': [Choices, options],
    'construct@1': [Construct, options],
    'image@1': [
      Picture,
      ({ src, alt }) =>
        typeof src === 'string' && /^\/(?![\/\\])/.test(src) && typeof alt === 'string' && !!alt,
    ],
    'audio@1': [Listen, any],
    'paper@1': [Paper, any],
  },
};
export function resolve(registry, { use, with: inputs = {} }) {
  const entry = registry.modules[use];
  if (!Array.isArray(entry) || !entry[1](inputs)) return null;
  return entry[0];
}
