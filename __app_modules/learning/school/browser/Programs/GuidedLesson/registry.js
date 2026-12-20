import { modules } from '../../../../../../__capabilities/learning/portable/registry.mjs';
import { korean } from './korean.jsx';
import { Typed, Choices, Construct, Picture, Listen, Paper } from './modules.jsx';
const options = modules['choice@1'].validate;
const any = () => true;
export const registry = {
  topics: { 'korean@1': korean },
  modules: {
    'typed@1': [Typed, any],
    'choice@1': [Choices, options],
    'pick@1': [Choices, options],
    'construct@1': [Construct, options],
    'image@1': [Picture, modules['image@1'].validate],
    'audio@1': [Listen, any],
    'paper@1': [Paper, any],
  },
};
export function resolve(registry, { use, with: inputs = {} }) {
  const entry = registry.modules[use];
  if (!Array.isArray(entry) || !entry[1](inputs)) return null;
  return entry[0];
}
